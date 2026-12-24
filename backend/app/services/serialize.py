"""ORM → API 回應（欄位與 mock 相同；id 為 UUID 字串、金額為字串、時間為 UTC ISO 8601）。"""

import uuid
from datetime import UTC, datetime

from app.models import Account, Category, Ledger, Transaction, User
from app.services.money import fmt


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def sid(v: uuid.UUID | None) -> str | None:
    return str(v) if v is not None else None


def user_out(u: User) -> dict:
    return {
        "id": str(u.id),
        "username": u.username,
        "name": u.name,
        "email": u.email,
        "role": u.role,
        "is_active": u.is_active,
        "last_login_at": iso(u.last_login_at),
        "created_at": iso(u.created_at),
    }


def ledger_out(ledger: Ledger, role: str, member_count: int) -> dict:
    return {
        "id": str(ledger.id),
        "name": ledger.name,
        "base_currency": ledger.base_currency,
        "created_by": sid(ledger.created_by),
        "created_at": iso(ledger.created_at),
        "updated_at": iso(ledger.updated_at),
        "role": role,
        "member_count": member_count,
    }


def account_out(a: Account, balance=None, transaction_count: int | None = None) -> dict:
    out = {
        "id": str(a.id),
        "name": a.name,
        "type": a.type,
        "currency": a.currency,
        "opening_balance": fmt(a.opening_balance),
        "note": a.note,
        "is_archived": a.is_archived,
        "created_at": iso(a.created_at),
        "updated_at": iso(a.updated_at),
    }
    if balance is not None:
        out["balance"] = fmt(balance)
    if transaction_count is not None:
        out["transaction_count"] = transaction_count
    return out


def category_out(c: Category, transaction_count: int | None = None) -> dict:
    out = {
        "id": str(c.id),
        "name": c.name,
        "kind": c.kind,
        "parent_id": sid(c.parent_id),
        "sort_order": c.sort_order,
        "created_at": iso(c.created_at),
        "updated_at": iso(c.updated_at),
    }
    if transaction_count is not None:
        out["transaction_count"] = transaction_count
    return out


def transaction_out(t: Transaction) -> dict:
    return {
        "id": str(t.id),
        "date": t.date.isoformat(),
        "type": t.type,
        "account_id": str(t.account_id),
        "amount": fmt(t.amount),
        "category_id": sid(t.category_id),
        "to_account_id": sid(t.to_account_id),
        "to_amount": fmt(t.to_amount),
        "payee": t.payee,
        "note": t.note,
        "tags": list(t.tags or []),
        "created_by": sid(t.created_by),
        "updated_by": sid(t.updated_by),
        "created_at": iso(t.created_at),
        "updated_at": iso(t.updated_at),
    }
