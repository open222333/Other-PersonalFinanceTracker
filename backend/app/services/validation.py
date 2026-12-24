"""輸入驗證（與 src/api/mock/validate.ts 相同的規則與訊息；mock 是規格）。

驗證在「帳本快照」（Book：該帳本的帳戶與分類）上進行，API 與 CSV 匯入、備份還原共用同一套規則。
帳戶、分類數量少，整份載入記憶體比較簡單；收支只在需要時查詢。
"""

import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from app.core.errors import FieldErrors
from app.models import Account, Category
from app.services.money import normalize

ACCOUNT_TYPES = ("cash", "bank", "credit_card", "e_wallet", "brokerage", "loan")
CURRENCIES = ("TWD", "USD", "JPY", "EUR", "HKD", "CNY")
TX_TYPES = ("expense", "income", "transfer")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# 欄位長度上限（與前端表單、mock 的 MAX_LEN 一致）；以字元（code point）計算
MAX_LEN = {
    "account_name": 50,
    "account_note": 200,
    "category_name": 30,
    "payee": 100,
    "note": 500,
    "tags": 200,
    "ledger_name": 50,
    "display_name": 50,
}

Body = dict[str, Any]


def s(v: object) -> str:
    return v.strip() if isinstance(v, str) else ""


def too_long(text: str, limit: int) -> bool:
    return len(text) > limit


def max_msg(limit: int) -> str:
    return f"最多 {limit} 字"


def parse_uuid(v: object) -> uuid.UUID | None:
    if isinstance(v, uuid.UUID):
        return v
    if not isinstance(v, str):
        return None
    try:
        return uuid.UUID(v)
    except ValueError:
        return None


def parse_ymd(v: object) -> date | None:
    text = s(v)
    if not DATE_RE.match(text):
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


@dataclass
class Book:
    """一個帳本的帳戶與分類快照。"""

    ledger_id: uuid.UUID
    base_currency: str
    accounts: list[Account] = field(default_factory=list)
    categories: list[Category] = field(default_factory=list)
    # 帳戶 id → 收支筆數（含轉入）；只在需要時（改幣別）查詢
    account_tx_count: Callable[[uuid.UUID], int] = lambda _id: 0

    def account(self, id_: object) -> Account | None:
        u = parse_uuid(id_)
        return next((a for a in self.accounts if a.id == u), None) if u else None

    def category(self, id_: object) -> Category | None:
        u = parse_uuid(id_)
        return next((c for c in self.categories if c.id == u), None) if u else None


# ── 帳戶 ──


def validate_account(book: Book, b: Body, current: Account | None = None) -> tuple[FieldErrors, dict]:
    errors = FieldErrors()
    name = s(b.get("name"))
    if not name:
        errors.add("name", "請輸入名稱")
    elif too_long(name, MAX_LEN["account_name"]):
        errors.add("name", max_msg(MAX_LEN["account_name"]))
    elif any(a.name == name and (current is None or a.id != current.id) for a in book.accounts):
        errors.add("name", "名稱已存在")
    note = s(b.get("note"))
    if too_long(note, MAX_LEN["account_note"]):
        errors.add("note", max_msg(MAX_LEN["account_note"]))
    if b.get("type") not in ACCOUNT_TYPES:
        errors.add("type", "類型不正確")
    currency = b.get("currency")
    if currency not in CURRENCIES:
        errors.add("currency", "不支援的幣別")
    elif current is not None and currency != current.currency and book.account_tx_count(current.id):
        errors.add("currency", "已有收支的帳戶不可變更幣別")
    opening = normalize(b.get("opening_balance"), allow_negative=True, allow_zero=True)
    if opening is None:
        errors.add("opening_balance", "請輸入金額，最多兩位小數")
    if errors:
        return errors, {}
    return errors, {
        "name": name,
        "type": b["type"],
        "currency": currency,
        "opening_balance": opening,
        "note": note,
        "is_archived": bool(b.get("is_archived")),
    }


# ── 分類 ──


def validate_category(book: Book, b: Body, current: Category | None = None) -> tuple[FieldErrors, dict]:
    errors = FieldErrors()
    name = s(b.get("name"))
    kind = current.kind if current is not None else b.get("kind")
    raw_parent = b.get("parent_id")
    parent_id: uuid.UUID | None = None
    if kind not in ("income", "expense"):
        errors.add("kind", "類型不正確")
    if raw_parent:
        parent = book.category(raw_parent)
        if parent is None or parent.kind != kind:
            errors.add("parent_id", "上層分類不正確")
        elif parent.parent_id is not None:
            errors.add("parent_id", "分類最多兩層")
        elif current is not None and (parent.id == current.id or any(c.parent_id == current.id for c in book.categories)):
            errors.add("parent_id", "有子分類的分類不可再移到其他分類底下")
        else:
            parent_id = parent.id
    if not name:
        errors.add("name", "請輸入名稱")
    elif too_long(name, MAX_LEN["category_name"]):
        errors.add("name", max_msg(MAX_LEN["category_name"]))
    elif any(
        c.name == name and c.kind == kind and c.parent_id == parent_id and (current is None or c.id != current.id) for c in book.categories
    ):
        errors.add("name", "同一層已有相同名稱")
    if errors:
        return errors, {}
    return errors, {"name": name, "kind": kind, "parent_id": parent_id}


# ── 收支 ──


def validate_transaction(book: Book, b: Body, current: Any = None) -> tuple[FieldErrors, dict]:
    """current：修改時的原資料（可為 ORM 物件），用來允許保留已封存的帳戶。"""
    errors = FieldErrors()
    tx_type = b.get("type")
    account = book.account(b.get("account_id"))
    tx_date = parse_ymd(b.get("date"))
    if tx_date is None:
        errors.add("date", "日期格式需為 YYYY-MM-DD")
    if tx_type not in TX_TYPES:
        errors.add("type", "類型不正確")
    if account is None:
        errors.add("account_id", "請選擇帳戶")
    elif account.is_archived and (current is None or account.id != current.account_id):
        errors.add("account_id", "帳戶已封存")
    amount = normalize(b.get("amount"))
    if amount is None:
        errors.add("amount", "金額需大於 0，最多兩位小數")

    category_id = None
    to_account_id = None
    to_amount: Decimal | None = None
    if tx_type == "transfer":
        to = book.account(b.get("to_account_id"))
        if to is None:
            errors.add("to_account_id", "請選擇轉入帳戶")
        elif account is not None and to.id == account.id:
            errors.add("to_account_id", "轉出與轉入帳戶不可相同")
        elif to.is_archived and (current is None or to.id != current.to_account_id):
            errors.add("to_account_id", "帳戶已封存")
        else:
            to_account_id = to.id
            if account is not None and account.currency != to.currency:
                to_amount = normalize(b.get("to_amount"))
                if to_amount is None:
                    errors.add("to_amount", f"跨幣別轉帳請輸入轉入金額（{to.currency}）")
    elif tx_type in TX_TYPES:
        category = book.category(b.get("category_id"))
        if category is None:
            errors.add("category_id", "請選擇分類")
        elif category.kind != tx_type:
            errors.add("category_id", f"請選擇{'收入' if tx_type == 'income' else '支出'}分類")
        else:
            category_id = category.id

    raw_tags = b.get("tags")
    tags: list[str] = []
    if isinstance(raw_tags, list):
        for t in raw_tags:
            t = s(t)
            if t and t not in tags:
                tags.append(t)
    payee = s(b.get("payee"))
    note = s(b.get("note"))
    if too_long(payee, MAX_LEN["payee"]):
        errors.add("payee", max_msg(MAX_LEN["payee"]))
    if too_long(note, MAX_LEN["note"]):
        errors.add("note", max_msg(MAX_LEN["note"]))
    if too_long(",".join(tags), MAX_LEN["tags"]):
        errors.add("tags", f"標籤合計{max_msg(MAX_LEN['tags'])}")
    if errors:
        return errors, {}
    assert account is not None and amount is not None and tx_date is not None
    return errors, {
        "date": tx_date,
        "type": tx_type,
        "account_id": account.id,
        "amount": amount,
        "category_id": category_id,
        "to_account_id": to_account_id,
        "to_amount": to_amount,
        "payee": payee,
        "note": note,
        "tags": tags,
    }
