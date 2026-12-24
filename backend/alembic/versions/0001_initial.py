"""初始資料表：會員、帳本、帳戶、分類、收支、匯率

Revision ID: 0001
Revises:
Create Date: 2026-12-23
"""

import uuid
from collections.abc import Sequence
from datetime import date
from decimal import Decimal

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fx_rates",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("base", sa.String(length=3), nullable=False),
        sa.Column("quote", sa.String(length=3), nullable=False),
        sa.Column("rate", sa.Numeric(precision=20, scale=8), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("rate > 0", name=op.f("ck_fx_rates_rate_positive")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fx_rates")),
        sa.UniqueConstraint("date", "base", "quote", name="uq_fx_rates_date_pair"),
    )
    op.create_table(
        "users",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("username", sa.String(length=32), nullable=False),
        sa.Column("email", sa.String(length=254), nullable=True),
        sa.Column("name", sa.String(length=50), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("token_version", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("role IN ('admin', 'member')", name=op.f("ck_users_role")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_users")),
    )
    op.create_index(
        "uq_users_email_lower", "users", [sa.literal_column("lower(email)")], unique=True, postgresql_where=sa.text("email IS NOT NULL")
    )
    op.create_index("uq_users_username_lower", "users", [sa.literal_column("lower(username)")], unique=True)
    op.create_table(
        "ledgers",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=50), nullable=False),
        sa.Column("base_currency", sa.String(length=3), nullable=False),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], name=op.f("fk_ledgers_created_by_users"), ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ledgers")),
    )
    op.create_table(
        "accounts",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("ledger_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=50), nullable=False),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("opening_balance", sa.Numeric(precision=20, scale=4), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("is_archived", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("type IN ('cash', 'bank', 'credit_card', 'e_wallet', 'brokerage', 'loan')", name=op.f("ck_accounts_type")),
        sa.ForeignKeyConstraint(["ledger_id"], ["ledgers.id"], name=op.f("fk_accounts_ledger_id_ledgers"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_accounts")),
        sa.UniqueConstraint("ledger_id", "id", name="uq_accounts_ledger_id"),
        sa.UniqueConstraint("ledger_id", "name", name="uq_accounts_ledger_name"),
    )
    op.create_table(
        "categories",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("ledger_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=30), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("parent_id", sa.UUID(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("kind IN ('income', 'expense')", name=op.f("ck_categories_kind")),
        sa.ForeignKeyConstraint(["ledger_id", "parent_id"], ["categories.ledger_id", "categories.id"], name="fk_categories_parent"),
        sa.ForeignKeyConstraint(["ledger_id"], ["ledgers.id"], name=op.f("fk_categories_ledger_id_ledgers"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_categories")),
        sa.UniqueConstraint("ledger_id", "id", name="uq_categories_ledger_id"),
        sa.UniqueConstraint(
            "ledger_id", "kind", "parent_id", "name", name="uq_categories_sibling_name", postgresql_nulls_not_distinct=True
        ),
    )
    op.create_table(
        "ledger_invitations",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("ledger_id", sa.UUID(), nullable=False),
        sa.Column("invitee_user_id", sa.UUID(), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("invited_by", sa.UUID(), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("role IN ('editor', 'viewer')", name=op.f("ck_ledger_invitations_role")),
        sa.CheckConstraint("status IN ('pending', 'accepted', 'declined', 'revoked')", name=op.f("ck_ledger_invitations_status")),
        sa.ForeignKeyConstraint(["invited_by"], ["users.id"], name=op.f("fk_ledger_invitations_invited_by_users"), ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["invitee_user_id"], ["users.id"], name=op.f("fk_ledger_invitations_invitee_user_id_users"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["ledger_id"], ["ledgers.id"], name=op.f("fk_ledger_invitations_ledger_id_ledgers"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ledger_invitations")),
    )
    op.create_index("ix_ledger_invitations_invitee", "ledger_invitations", ["invitee_user_id", "status"], unique=False)
    op.create_index("ix_ledger_invitations_ledger", "ledger_invitations", ["ledger_id", "status"], unique=False)
    op.create_table(
        "ledger_members",
        sa.Column("ledger_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("joined_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("role IN ('owner', 'editor', 'viewer')", name=op.f("ck_ledger_members_role")),
        sa.ForeignKeyConstraint(["ledger_id"], ["ledgers.id"], name=op.f("fk_ledger_members_ledger_id_ledgers"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_ledger_members_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("ledger_id", "user_id", name=op.f("pk_ledger_members")),
    )
    op.create_index("ix_ledger_members_user_id", "ledger_members", ["user_id"], unique=False)
    op.create_table(
        "transactions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("ledger_id", sa.UUID(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("type", sa.String(length=10), nullable=False),
        sa.Column("account_id", sa.UUID(), nullable=False),
        sa.Column("amount", sa.Numeric(precision=20, scale=4), nullable=False),
        sa.Column("category_id", sa.UUID(), nullable=True),
        sa.Column("to_account_id", sa.UUID(), nullable=True),
        sa.Column("to_amount", sa.Numeric(precision=20, scale=4), nullable=True),
        sa.Column("payee", sa.String(length=100), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=False),
        sa.Column("tags", postgresql.ARRAY(sa.Text()), server_default="{}", nullable=False),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column("updated_by", sa.UUID(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "(type = 'transfer' AND to_account_id IS NOT NULL AND category_id IS NULL) OR (type <> 'transfer' AND to_account_id IS NULL AND to_amount IS NULL AND category_id IS NOT NULL)",
            name=op.f("ck_transactions_shape"),
        ),
        sa.CheckConstraint("type IN ('income', 'expense', 'transfer')", name=op.f("ck_transactions_type")),
        sa.CheckConstraint("amount > 0", name=op.f("ck_transactions_amount_positive")),
        sa.CheckConstraint("to_amount IS NULL OR to_amount > 0", name=op.f("ck_transactions_to_amount_positive")),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], name=op.f("fk_transactions_created_by_users"), ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["ledger_id", "account_id"], ["accounts.ledger_id", "accounts.id"], name="fk_transactions_account"),
        sa.ForeignKeyConstraint(["ledger_id", "category_id"], ["categories.ledger_id", "categories.id"], name="fk_transactions_category"),
        sa.ForeignKeyConstraint(["ledger_id", "to_account_id"], ["accounts.ledger_id", "accounts.id"], name="fk_transactions_to_account"),
        sa.ForeignKeyConstraint(["ledger_id"], ["ledgers.id"], name=op.f("fk_transactions_ledger_id_ledgers"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["updated_by"], ["users.id"], name=op.f("fk_transactions_updated_by_users"), ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_transactions")),
    )
    op.create_index("ix_transactions_ledger_account", "transactions", ["ledger_id", "account_id"], unique=False)
    op.create_index("ix_transactions_ledger_category", "transactions", ["ledger_id", "category_id"], unique=False)
    op.create_index("ix_transactions_ledger_date", "transactions", ["ledger_id", "date"], unique=False)
    op.create_index("ix_transactions_ledger_to_account", "transactions", ["ledger_id", "to_account_id"], unique=False)

    # 預設參考匯率（1 單位外幣 = ? TWD），日期設得很早：管理員以 PUT /fx-rates 輸入的匯率一律優先。
    # 只為了讓外幣帳戶在沒有輸入匯率前也能換算；M4 改為每日自動抓取。
    fx = sa.table(
        "fx_rates",
        sa.column("id", sa.UUID()),
        sa.column("date", sa.Date()),
        sa.column("base", sa.String()),
        sa.column("quote", sa.String()),
        sa.column("rate", sa.Numeric()),
        sa.column("source", sa.String()),
    )
    op.bulk_insert(
        fx,
        [
            {"id": uuid.uuid4(), "date": date(2000, 1, 1), "base": cur, "quote": "TWD", "rate": Decimal(rate), "source": "default"}
            for cur, rate in [("USD", "32"), ("JPY", "0.21"), ("EUR", "34.5"), ("HKD", "4.1"), ("CNY", "4.4")]
        ],
    )


def downgrade() -> None:
    op.drop_index("ix_transactions_ledger_to_account", table_name="transactions")
    op.drop_index("ix_transactions_ledger_date", table_name="transactions")
    op.drop_index("ix_transactions_ledger_category", table_name="transactions")
    op.drop_index("ix_transactions_ledger_account", table_name="transactions")
    op.drop_table("transactions")
    op.drop_index("ix_ledger_members_user_id", table_name="ledger_members")
    op.drop_table("ledger_members")
    op.drop_index("ix_ledger_invitations_ledger", table_name="ledger_invitations")
    op.drop_index("ix_ledger_invitations_invitee", table_name="ledger_invitations")
    op.drop_table("ledger_invitations")
    op.drop_table("categories")
    op.drop_table("accounts")
    op.drop_table("ledgers")
    op.drop_index("uq_users_username_lower", table_name="users")
    op.drop_index("uq_users_email_lower", table_name="users", postgresql_where=sa.text("email IS NOT NULL"))
    op.drop_table("users")
    op.drop_table("fx_rates")
