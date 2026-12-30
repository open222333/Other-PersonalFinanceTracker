"""會員管理（全域 admin）：只能管理帳號，看不到任何帳本內容。"""

from fastapi import APIRouter
from sqlalchemy import func, select

from app.core.errors import FieldErrors, invalid, not_found
from app.core.security import hash_password
from app.deps import DB, AdminUser, JsonBody
from app.models import LedgerMember, User
from app.services.serialize import user_out
from app.services.users import EMAIL_RE, create_user, email_taken, password_error, validate_new_user
from app.services.validation import MAX_LEN, max_msg, parse_uuid, s, too_long

router = APIRouter(prefix="/admin", tags=["admin"])


def admin_user_out(db, u: User) -> dict:
    n = db.scalar(select(func.count()).select_from(LedgerMember).where(LedgerMember.user_id == u.id)) or 0
    return {**user_out(u), "ledger_count": n}


@router.get("/users")
def list_users(db: DB, _admin: AdminUser):
    users = db.scalars(select(User).order_by(User.created_at, User.id))
    # 一次查出各會員參與的帳本數，避免每位會員各查一次
    counts = dict(db.execute(select(LedgerMember.user_id, func.count()).group_by(LedgerMember.user_id)).all())
    items = [{**user_out(u), "ledger_count": counts.get(u.id, 0)} for u in users]
    return {"items": items, "total": len(items)}


@router.post("/users", status_code=201)
def create(db: DB, _admin: AdminUser, body: JsonBody):
    errors, username, email = validate_new_user(db, body)
    role = body.get("role") or "member"
    if role not in ("admin", "member"):
        errors.add("role", "角色不正確")
    if errors:
        raise invalid(errors)
    user = create_user(db, username=username, password=body["password"], name=s(body.get("name")), email=email, role=role)
    db.commit()
    return admin_user_out(db, user)


@router.patch("/users/{user_id}")
def update(db: DB, admin: AdminUser, user_id: str, body: JsonBody):
    uid = parse_uuid(user_id)
    target = db.get(User, uid) if uid else None
    if target is None:
        raise not_found("會員")
    errors = FieldErrors()
    if "role" in body and body["role"] not in ("admin", "member"):
        errors.add("role", "角色不正確")
    if target.id == admin.id and "role" in body and body["role"] != "admin":
        errors.add("role", "不能移除自己的管理員權限")
    if target.id == admin.id and body.get("is_active") is False:
        errors.add("is_active", "不能停用自己")
    if "password" in body and (msg := password_error(body["password"])) is not None:
        errors.add("password", msg)
    email = s(body.get("email")).lower() if "email" in body else None
    if email and not EMAIL_RE.match(email):
        errors.add("email", "Email 格式不正確")
    elif email and email_taken(db, email, exclude=target):
        errors.add("email", "Email 已被使用")
    if "name" in body and too_long(s(body["name"]), MAX_LEN["display_name"]):
        errors.add("name", max_msg(MAX_LEN["display_name"]))
    if errors:
        raise invalid(errors)
    if "name" in body:
        target.name = s(body["name"]) or target.username
    if email is not None:
        target.email = email or None
    if "role" in body:
        target.role = body["role"]
    if "is_active" in body:
        target.is_active = bool(body["is_active"])
    if "password" in body:
        target.password_hash = hash_password(body["password"])
        target.token_version += 1  # 重設密碼後，該會員既有的登入失效
    db.commit()
    return admin_user_out(db, target)
