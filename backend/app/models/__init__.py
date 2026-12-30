"""SQLAlchemy models（CLAUDE.md §5、§5.1）。

- 會員、帳本、成員、邀請是全域資料；帳戶、分類、收支都有 ledger_id
- 收支以複合外鍵 (ledger_id, account_id) 參照帳戶，資料庫層也保證不會參照到別的帳本
- 金額 NUMERIC(20,4)、匯率 NUMERIC(20,8)，不用 float
"""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# 固定的約束命名，Alembic 遷移才穩定
NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

MONEY = Numeric(20, 4)
RATE = Numeric(20, 8)


def utcnow() -> datetime:
    """目前時間（UTC），截到毫秒：與 API、備份的時間精度相同，還原備份後時間與排序完全一致。"""
    now = datetime.now(UTC)
    return now.replace(microsecond=now.microsecond // 1000 * 1000)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


def _id() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), default=utcnow, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=func.now())


# ── 會員與帳本（全域）──


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        # 帳號、Email 不分大小寫唯一
        Index("uq_users_username_lower", func.lower(text("username")), unique=True),
        Index("uq_users_email_lower", func.lower(text("email")), unique=True, postgresql_where=text("email IS NOT NULL")),
        CheckConstraint("role IN ('admin', 'member')", name="role"),
    )

    id: Mapped[uuid.UUID] = _id()
    username: Mapped[str] = mapped_column(String(32))
    email: Mapped[str | None] = mapped_column(String(254))
    name: Mapped[str] = mapped_column(String(50))
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(String(10), default="member")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # 修改 / 重設密碼時遞增，讓既有 token 失效
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Ledger(Base):
    __tablename__ = "ledgers"

    id: Mapped[uuid.UUID] = _id()
    name: Mapped[str] = mapped_column(String(50))
    base_currency: Mapped[str] = mapped_column(String(3), default="TWD")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class LedgerMember(Base):
    __tablename__ = "ledger_members"
    __table_args__ = (
        CheckConstraint("role IN ('owner', 'editor', 'viewer')", name="role"),
        Index("ix_ledger_members_user_id", "user_id"),
    )

    ledger_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(10))
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=func.now())


class LedgerInvitation(Base):
    __tablename__ = "ledger_invitations"
    __table_args__ = (
        CheckConstraint("role IN ('editor', 'viewer')", name="role"),
        CheckConstraint("status IN ('pending', 'accepted', 'declined', 'revoked')", name="status"),
        Index("ix_ledger_invitations_invitee", "invitee_user_id", "status"),
        Index("ix_ledger_invitations_ledger", "ledger_id", "status"),
    )

    id: Mapped[uuid.UUID] = _id()
    ledger_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"))
    invitee_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(10))
    invited_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(10), default="pending")
    created_at: Mapped[datetime] = _created()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ── 帳本內的資料 ──


class Account(Base):
    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint("ledger_id", "name", name="uq_accounts_ledger_name"),
        # 給收支的複合外鍵使用
        UniqueConstraint("ledger_id", "id", name="uq_accounts_ledger_id"),
        CheckConstraint("type IN ('cash', 'bank', 'credit_card', 'e_wallet', 'brokerage', 'loan')", name="type"),
    )

    id: Mapped[uuid.UUID] = _id()
    ledger_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(50))
    type: Mapped[str] = mapped_column(String(20))
    currency: Mapped[str] = mapped_column(String(3))
    opening_balance: Mapped[Decimal] = mapped_column(MONEY, default=Decimal(0))
    note: Mapped[str] = mapped_column(String(200), default="")
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (
        # 同一層名稱唯一（NULLS NOT DISTINCT：第一層 parent_id 為 NULL 也要擋重複，需 PostgreSQL 15+）
        UniqueConstraint("ledger_id", "kind", "parent_id", "name", name="uq_categories_sibling_name", postgresql_nulls_not_distinct=True),
        UniqueConstraint("ledger_id", "id", name="uq_categories_ledger_id"),
        CheckConstraint("kind IN ('income', 'expense')", name="kind"),
        ForeignKeyConstraint(["ledger_id", "parent_id"], ["categories.ledger_id", "categories.id"], name="fk_categories_parent"),
    )

    id: Mapped[uuid.UUID] = _id()
    ledger_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(30))
    kind: Mapped[str] = mapped_column(String(10))
    parent_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("type IN ('income', 'expense', 'transfer')", name="type"),
        CheckConstraint("amount > 0", name="amount_positive"),
        CheckConstraint("to_amount IS NULL OR to_amount > 0", name="to_amount_positive"),
        CheckConstraint(
            "(type = 'transfer' AND to_account_id IS NOT NULL AND category_id IS NULL)"
            " OR (type <> 'transfer' AND to_account_id IS NULL AND to_amount IS NULL AND category_id IS NOT NULL)",
            name="shape",
        ),
        ForeignKeyConstraint(["ledger_id", "account_id"], ["accounts.ledger_id", "accounts.id"], name="fk_transactions_account"),
        ForeignKeyConstraint(["ledger_id", "to_account_id"], ["accounts.ledger_id", "accounts.id"], name="fk_transactions_to_account"),
        ForeignKeyConstraint(["ledger_id", "category_id"], ["categories.ledger_id", "categories.id"], name="fk_transactions_category"),
        Index("ix_transactions_ledger_date", "ledger_id", "date"),
        Index("ix_transactions_ledger_account", "ledger_id", "account_id"),
        Index("ix_transactions_ledger_to_account", "ledger_id", "to_account_id"),
        Index("ix_transactions_ledger_category", "ledger_id", "category_id"),
    )

    id: Mapped[uuid.UUID] = _id()
    ledger_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"))
    date: Mapped[date] = mapped_column(Date)
    type: Mapped[str] = mapped_column(String(10))
    account_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    amount: Mapped[Decimal] = mapped_column(MONEY)
    category_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    to_account_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    to_amount: Mapped[Decimal | None] = mapped_column(MONEY)
    payee: Mapped[str] = mapped_column(String(100), default="")
    note: Mapped[str] = mapped_column(String(500), default="")
    tags: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, server_default="{}")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


# ── 市場資料（全域）──


class FxRate(Base):
    """1 單位 base = rate 單位 quote（目前一律以 TWD 為 quote 交叉換算）。M4 改為每日自動抓取。"""

    __tablename__ = "fx_rates"
    __table_args__ = (
        UniqueConstraint("date", "base", "quote", name="uq_fx_rates_date_pair"),
        CheckConstraint("rate > 0", name="rate_positive"),
    )

    id: Mapped[uuid.UUID] = _id()
    date: Mapped[date] = mapped_column(Date)
    base: Mapped[str] = mapped_column(String(3))
    quote: Mapped[str] = mapped_column(String(3))
    rate: Mapped[Decimal] = mapped_column(RATE)
    source: Mapped[str] = mapped_column(String(20), default="manual")
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()
