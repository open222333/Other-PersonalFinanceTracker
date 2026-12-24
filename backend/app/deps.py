"""共用的 FastAPI 相依函式：登入者、帳本成員與角色檢查、JSON body。

帳本隔離（CLAUDE.md §10）：帳本內的端點一律透過 ledger_scope() 取得帳本；
不是成員 → 404（不透露帳本是否存在），角色不足 → 403。查詢只用這裡取得的 ledger.id，
不信任請求內容中的 ledger_id。
"""

import json
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import http
from app.core.security import decode_token
from app.models import Ledger, LedgerMember, User
from app.services.ledgers import ROLE_RANK
from app.services.validation import parse_uuid

_bearer = HTTPBearer(auto_error=False)

DB = Annotated[Session, Depends(get_db)]


def current_user(db: DB, cred: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]) -> User:
    unauthorized = http(401, "未登入或登入已過期")
    if cred is None:
        raise unauthorized
    decoded = decode_token(cred.credentials)
    if decoded is None:
        raise unauthorized
    user_id, version = decoded
    user = db.get(User, user_id)
    # 停用的會員、改過密碼（token_version 不同）都視同未登入
    if user is None or not user.is_active or user.token_version != version:
        raise unauthorized
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def admin_user(user: CurrentUser) -> User:
    if user.role != "admin":
        raise http(403, "需要管理員權限")
    return user


AdminUser = Annotated[User, Depends(admin_user)]


@dataclass
class LedgerCtx:
    db: Session
    user: User
    ledger: Ledger
    member: LedgerMember


def ledger_scope(min_role: str):
    def dep(lid: str, db: DB, user: CurrentUser) -> LedgerCtx:
        ledger_id = parse_uuid(lid)
        member = None
        ledger = None
        if ledger_id is not None:
            row = db.execute(
                select(Ledger, LedgerMember)
                .join(LedgerMember, LedgerMember.ledger_id == Ledger.id)
                .where(Ledger.id == ledger_id, LedgerMember.user_id == user.id)
            ).first()
            if row is not None:
                ledger, member = row
        if ledger is None or member is None:
            raise http(404, "找不到帳本")
        if ROLE_RANK[member.role] < ROLE_RANK[min_role]:
            raise http(403, "只有帳本擁有者可以執行這個操作" if min_role == "owner" else "檢視者無法修改資料")
        return LedgerCtx(db=db, user=user, ledger=ledger, member=member)

    return dep


Viewer = Annotated[LedgerCtx, Depends(ledger_scope("viewer"))]
Editor = Annotated[LedgerCtx, Depends(ledger_scope("editor"))]
Owner = Annotated[LedgerCtx, Depends(ledger_scope("owner"))]


async def json_body(request: Request) -> dict[str, Any]:
    """讀取 JSON 物件；空的 body 視為 {}。放在權限檢查之後，非成員不會先看到 422。"""
    raw = await request.body()
    if not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as e:
        raise http(422, "請求內容不是有效的 JSON") from e
    if not isinstance(data, dict):
        raise http(422, "請求內容需為 JSON 物件")
    return data


JsonBody = Annotated[dict[str, Any], Depends(json_body)]
