"""驗證：登入、註冊（預設關閉）、目前會員、修改密碼。"""

from functools import lru_cache

from fastapi import APIRouter, Request

from app.core.config import get_settings
from app.core.errors import FieldErrors, http, invalid
from app.core.security import create_token, hash_password, verify_password
from app.deps import DB, CurrentUser, JsonBody
from app.models import utcnow
from app.services.rate_limit import LoginLimiter
from app.services.serialize import user_out
from app.services.users import create_user, find_by_login, password_error, validate_new_user
from app.services.validation import s

router = APIRouter(prefix="/auth", tags=["auth"])


@lru_cache
def limiter() -> LoginLimiter:
    st = get_settings()
    return LoginLimiter(st.login_max_failures, st.login_failure_window_seconds)


def client_ip(request: Request) -> str:
    # nginx 設定 X-Real-IP（Cloudflare 後的真實 IP 見 doc/todo 分支的 TODO.md）
    return request.headers.get("x-real-ip") or (request.client.host if request.client else "")


@router.post("/login")
def login(request: Request, db: DB, body: JsonBody):
    username = s(body.get("username"))
    password = body.get("password") if isinstance(body.get("password"), str) else ""
    key = f"{username.lower()}|{client_ip(request)}"
    if (wait := limiter().retry_after(key)) > 0:
        raise http(429, f"登入失敗次數過多，請 {max(1, wait // 60)} 分鐘後再試")
    user = find_by_login(db, username)
    ok = verify_password(password, user.password_hash if user else None)
    if user is None or not ok or not user.is_active:
        limiter().fail(key)
        raise http(401, "帳號或密碼錯誤")
    limiter().reset(key)
    user.last_login_at = utcnow()
    db.commit()
    return {"access_token": create_token(user.id, user.token_version), "token_type": "bearer", "user": user_out(user)}


@router.post("/register", status_code=201)
def register(db: DB, body: JsonBody):
    if not get_settings().allow_registration:
        raise http(403, "目前未開放註冊，請聯絡管理員建立帳號")
    errors, username, email = validate_new_user(db, body)
    if errors:
        raise invalid(errors)
    user = create_user(db, username=username, password=body["password"], name=s(body.get("name")), email=email)
    db.commit()
    return {"access_token": create_token(user.id, user.token_version), "token_type": "bearer", "user": user_out(user)}


@router.get("/me")
def me(user: CurrentUser):
    return user_out(user)


@router.post("/change-password")
def change_password(user: CurrentUser, db: DB, body: JsonBody):
    errors = FieldErrors()
    current = body.get("current_password")
    new = body.get("new_password")
    if not isinstance(current, str) or not verify_password(current, user.password_hash):
        errors.add("current_password", "目前的密碼不正確")
    if (msg := password_error(new)) is not None:
        errors.add("new_password", "新" + msg)
    elif new == current:
        errors.add("new_password", "新密碼不可與目前的密碼相同")
    if errors:
        raise invalid(errors)
    user.password_hash = hash_password(new)
    # 其他裝置的登入一併失效；回傳新的 token 給目前這個裝置繼續使用
    user.token_version += 1
    db.commit()
    return {"access_token": create_token(user.id, user.token_version), "token_type": "bearer"}
