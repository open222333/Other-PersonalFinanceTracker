"""帳本：建立（含預設分類）、成員查詢、載入帳本快照。"""

import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Account, Category, Ledger, LedgerMember, Transaction, utcnow
from app.services.validation import Book

ROLE_RANK = {"viewer": 0, "editor": 1, "owner": 2}

# 新帳本的預設分類（與 mock 的 CATEGORY_TREE 相同）
DEFAULT_CATEGORIES: list[tuple[str, str, list[str]]] = [
    ("expense", "餐飲", ["早餐", "午餐", "晚餐", "飲料點心"]),
    ("expense", "交通", ["大眾運輸", "加油", "停車"]),
    ("expense", "居住", ["房租", "水電瓦斯", "網路電話"]),
    ("expense", "購物", ["日用品", "服飾", "3C"]),
    ("expense", "娛樂", ["訂閱", "電影", "旅遊"]),
    ("expense", "醫療", []),
    ("expense", "保險", []),
    ("expense", "其他支出", []),
    ("income", "薪資", []),
    ("income", "獎金", []),
    ("income", "利息", []),
    ("income", "其他收入", []),
]


def add_default_categories(db: Session, ledger_id: uuid.UUID, at: datetime | None = None) -> None:
    at = at or utcnow()
    for i, (kind, name, children) in enumerate(DEFAULT_CATEGORIES):
        parent = Category(
            id=uuid.uuid4(), ledger_id=ledger_id, name=name, kind=kind, parent_id=None, sort_order=i, created_at=at, updated_at=at
        )
        db.add(parent)
        for j, child in enumerate(children):
            db.add(Category(ledger_id=ledger_id, name=child, kind=kind, parent_id=parent.id, sort_order=j, created_at=at, updated_at=at))
    db.flush()


def create_ledger(db: Session, name: str, base_currency: str, owner_id: uuid.UUID) -> Ledger:
    at = utcnow()
    ledger = Ledger(id=uuid.uuid4(), name=name, base_currency=base_currency, created_by=owner_id, created_at=at, updated_at=at)
    db.add(ledger)
    db.flush()
    db.add(LedgerMember(ledger_id=ledger.id, user_id=owner_id, role="owner", joined_at=at))
    add_default_categories(db, ledger.id, at)
    return ledger


def member_count(db: Session, ledger_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).select_from(LedgerMember).where(LedgerMember.ledger_id == ledger_id)) or 0


def owner_count(db: Session, ledger_id: uuid.UUID) -> int:
    q = select(func.count()).select_from(LedgerMember).where(LedgerMember.ledger_id == ledger_id, LedgerMember.role == "owner")
    return db.scalar(q) or 0


def account_tx_count(db: Session, ledger_id: uuid.UUID, account_id: uuid.UUID) -> int:
    q = (
        select(func.count())
        .select_from(Transaction)
        .where(Transaction.ledger_id == ledger_id, (Transaction.account_id == account_id) | (Transaction.to_account_id == account_id))
    )
    return db.scalar(q) or 0


def load_book(db: Session, ledger: Ledger) -> Book:
    accounts = list(db.scalars(select(Account).where(Account.ledger_id == ledger.id).order_by(Account.created_at, Account.name)))
    categories = list(
        db.scalars(select(Category).where(Category.ledger_id == ledger.id).order_by(Category.sort_order, Category.created_at))
    )
    return Book(
        ledger_id=ledger.id,
        base_currency=ledger.base_currency,
        accounts=accounts,
        categories=categories,
        account_tx_count=lambda aid: account_tx_count(db, ledger.id, aid),
    )
