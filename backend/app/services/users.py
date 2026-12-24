"""會員：建立（含個人帳本）與帳號資料驗證。"""

import re

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import FieldErrors
from app.core.security import MIN_PASSWORD, hash_password
from app.models import User
from app.services.ledgers import create_ledger
from app.services.validation import MAX_LEN, Body, max_msg, s, too_long

USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,32}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PERSONAL_LEDGER_NAME = "我的帳本"


def find_by_login(db: Session, key: str) -> User | None:
    """帳號或 Email（不分大小寫）。"""
    k = key.strip().lower()
    if not k:
        return None
    return db.scalar(select(User).where((func.lower(User.username) == k) | (func.lower(User.email) == k)))


def username_taken(db: Session, username: str) -> bool:
    return db.scalar(select(func.count()).select_from(User).where(func.lower(User.username) == username.lower())) > 0


def email_taken(db: Session, email: str, exclude: User | None = None) -> bool:
    q = select(func.count()).select_from(User).where(func.lower(User.email) == email.lower())
    if exclude is not None:
        q = q.where(User.id != exclude.id)
    return db.scalar(q) > 0


def password_error(v: object) -> str | None:
    if not isinstance(v, str) or len(v) < MIN_PASSWORD:
        return f"密碼至少 {MIN_PASSWORD} 個字元"
    if len(v) > 256:
        return "密碼最多 256 個字元"
    return None


def validate_new_user(db: Session, b: Body) -> tuple[FieldErrors, str, str]:
    errors = FieldErrors()
    username = s(b.get("username"))
    email = s(b.get("email")).lower()
    if not USERNAME_RE.match(username):
        errors.add("username", "帳號需為 3–32 個英數字、底線、點或減號")
    elif username_taken(db, username):
        errors.add("username", "帳號已被使用")
    if email and (not EMAIL_RE.match(email) or len(email) > 254):
        errors.add("email", "Email 格式不正確")
    elif email and email_taken(db, email):
        errors.add("email", "Email 已被使用")
    if (msg := password_error(b.get("password"))) is not None:
        errors.add("password", msg)
    if too_long(s(b.get("name")), MAX_LEN["display_name"]):
        errors.add("name", max_msg(MAX_LEN["display_name"]))
    return errors, username, email


def create_user(db: Session, *, username: str, password: str, name: str = "", email: str = "", role: str = "member") -> User:
    """建立會員與其個人帳本（自己是 owner，含預設分類）。呼叫端負責驗證與 commit。"""
    user = User(username=username, name=name.strip() or username, email=email or None, role=role, password_hash=hash_password(password))
    db.add(user)
    db.flush()
    create_ledger(db, PERSONAL_LEDGER_NAME, "TWD", user.id)
    return user
