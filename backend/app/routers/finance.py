"""帳本內的財務資料：帳戶、分類、收支、總覽（端點與 src/api/mock/index.ts 相同）。"""

import re
import uuid
from datetime import date

from fastapi import APIRouter, Request, Response
from sqlalchemy import delete, func, select

from app.core.errors import http, invalid, not_found
from app.deps import Editor, JsonBody, Viewer
from app.models import Account, Category, Transaction, utcnow
from app.services.finance import account_stats, category_counts, dashboard_summary, flow_summary, transaction_filters, transaction_query
from app.services.ledgers import account_tx_count, load_book
from app.services.money import fmt
from app.services.serialize import account_out, category_out, transaction_out
from app.services.validation import parse_uuid, validate_account, validate_category, validate_transaction

router = APIRouter(prefix="/ledgers/{lid}", tags=["finance"])


def _get(db, model, ledger_id: uuid.UUID, raw_id: str, what: str):
    oid = parse_uuid(raw_id)
    obj = db.get(model, oid) if oid else None
    if obj is None or obj.ledger_id != ledger_id:
        raise not_found(what)
    return obj


def _page(params) -> tuple[int, int]:
    def num(key: str, default: int) -> int:
        try:
            return int(float(params.get(key) or default))
        except ValueError:
            return default

    return max(1, num("page", 1)), min(100, max(1, num("page_size", 20)))


# ── 帳戶 ──


def _account(ctx, a: Account) -> dict:
    delta, count = account_stats(ctx.db, ctx.ledger.id, [a.id])
    return account_out(a, a.opening_balance + delta[a.id], count[a.id])


@router.get("/accounts")
def list_accounts(ctx: Viewer, request: Request):
    q = select(Account).where(Account.ledger_id == ctx.ledger.id).order_by(Account.created_at, Account.name)
    if request.query_params.get("include_archived") != "true":
        q = q.where(Account.is_archived.is_(False))
    rows = list(ctx.db.scalars(q))
    delta, count = account_stats(ctx.db, ctx.ledger.id)
    items = [account_out(a, a.opening_balance + delta[a.id], count[a.id]) for a in rows]
    return {"items": items, "total": len(items)}


@router.get("/accounts/{account_id}")
def get_account(ctx: Viewer, account_id: str):
    return _account(ctx, _get(ctx.db, Account, ctx.ledger.id, account_id, "帳戶"))


@router.post("/accounts", status_code=201)
def create_account(ctx: Editor, body: JsonBody):
    errors, value = validate_account(load_book(ctx.db, ctx.ledger), body)
    if errors:
        raise invalid(errors)
    a = Account(ledger_id=ctx.ledger.id, **value)
    ctx.db.add(a)
    ctx.db.commit()
    return account_out(a, a.opening_balance, 0)


@router.patch("/accounts/{account_id}")
def update_account(ctx: Editor, account_id: str, body: JsonBody):
    a = _get(ctx.db, Account, ctx.ledger.id, account_id, "帳戶")
    current = {k: getattr(a, k) for k in ("name", "type", "currency", "note", "is_archived")} | {"opening_balance": fmt(a.opening_balance)}
    errors, value = validate_account(load_book(ctx.db, ctx.ledger), {**current, **body}, a)
    if errors:
        raise invalid(errors)
    for k, v in value.items():
        setattr(a, k, v)
    a.updated_at = utcnow()
    ctx.db.commit()
    return _account(ctx, a)


@router.delete("/accounts/{account_id}", status_code=204)
def delete_account(ctx: Editor, account_id: str):
    a = _get(ctx.db, Account, ctx.ledger.id, account_id, "帳戶")
    if used := account_tx_count(ctx.db, ctx.ledger.id, a.id):
        raise http(409, f"此帳戶已有 {used} 筆收支，無法刪除；可改為封存")
    ctx.db.delete(a)
    ctx.db.commit()
    return Response(status_code=204)


# ── 分類 ──


@router.get("/categories")
def list_categories(ctx: Viewer, request: Request):
    q = select(Category).where(Category.ledger_id == ctx.ledger.id)
    if kind := request.query_params.get("kind"):
        q = q.where(Category.kind == kind)
    q = q.order_by(Category.sort_order, Category.parent_id.is_not(None), Category.created_at, Category.name)
    counts = category_counts(ctx.db, ctx.ledger.id)
    items = [category_out(c, counts.get(c.id, 0)) for c in ctx.db.scalars(q)]
    return {"items": items, "total": len(items)}


def next_sort_order(db, ledger_id: uuid.UUID, kind: str, parent_id: uuid.UUID | None) -> int:
    q = select(func.max(Category.sort_order)).where(Category.ledger_id == ledger_id, Category.kind == kind)
    q = q.where(Category.parent_id.is_(None) if parent_id is None else Category.parent_id == parent_id)
    current = db.scalar(q)
    return 0 if current is None else current + 1


@router.post("/categories", status_code=201)
def create_category(ctx: Editor, body: JsonBody):
    errors, value = validate_category(load_book(ctx.db, ctx.ledger), body)
    if errors:
        raise invalid(errors)
    c = Category(ledger_id=ctx.ledger.id, sort_order=next_sort_order(ctx.db, ctx.ledger.id, value["kind"], value["parent_id"]), **value)
    ctx.db.add(c)
    ctx.db.commit()
    return category_out(c, 0)


@router.patch("/categories/{category_id}")
def update_category(ctx: Editor, category_id: str, body: JsonBody):
    c = _get(ctx.db, Category, ctx.ledger.id, category_id, "分類")
    current = {"name": c.name, "kind": c.kind, "parent_id": str(c.parent_id) if c.parent_id else None}
    errors, value = validate_category(load_book(ctx.db, ctx.ledger), {**current, **body}, c)
    if errors:
        raise invalid(errors)
    for k, v in value.items():
        setattr(c, k, v)
    c.updated_at = utcnow()
    ctx.db.commit()
    return category_out(c, category_counts(ctx.db, ctx.ledger.id).get(c.id, 0))


@router.delete("/categories/{category_id}", status_code=204)
def delete_category(ctx: Editor, category_id: str):
    c = _get(ctx.db, Category, ctx.ledger.id, category_id, "分類")
    if ctx.db.scalar(select(func.count()).select_from(Category).where(Category.ledger_id == ctx.ledger.id, Category.parent_id == c.id)):
        raise http(409, "請先刪除或移動子分類")
    if used := category_counts(ctx.db, ctx.ledger.id).get(c.id, 0):
        raise http(409, f"此分類已有 {used} 筆收支，無法刪除")
    ctx.db.delete(c)
    ctx.db.commit()
    return Response(status_code=204)


# ── 收支 ──


@router.get("/transactions")
def list_transactions(ctx: Viewer, request: Request):
    params = request.query_params
    page, page_size = _page(params)
    conds = transaction_filters(ctx.ledger.id, params)
    total = ctx.db.scalar(select(func.count()).select_from(Transaction).where(*conds)) or 0
    rows = ctx.db.scalars(transaction_query(ctx.ledger.id, params).offset((page - 1) * page_size).limit(page_size))
    return {
        "items": [transaction_out(t) for t in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "summary": flow_summary(ctx.db, ctx.ledger, conds),
    }


@router.get("/transactions/{tx_id}")
def get_transaction(ctx: Viewer, tx_id: str):
    return transaction_out(_get(ctx.db, Transaction, ctx.ledger.id, tx_id, "收支紀錄"))


@router.post("/transactions", status_code=201)
def create_transaction(ctx: Editor, body: JsonBody):
    errors, value = validate_transaction(load_book(ctx.db, ctx.ledger), body)
    if errors:
        raise invalid(errors)
    # 記帳人由後端決定，不採用請求中的 created_by / updated_by
    t = Transaction(ledger_id=ctx.ledger.id, created_by=ctx.user.id, updated_by=ctx.user.id, **value)
    ctx.db.add(t)
    ctx.db.commit()
    return transaction_out(t)


@router.patch("/transactions/{tx_id}")
def update_transaction(ctx: Editor, tx_id: str, body: JsonBody):
    t = _get(ctx.db, Transaction, ctx.ledger.id, tx_id, "收支紀錄")
    current = transaction_out(t)
    errors, value = validate_transaction(load_book(ctx.db, ctx.ledger), {**current, **body}, t)
    if errors:
        raise invalid(errors)
    for k, v in value.items():
        setattr(t, k, v)
    t.updated_by = ctx.user.id
    t.updated_at = utcnow()
    ctx.db.commit()
    return transaction_out(t)


@router.delete("/transactions/{tx_id}", status_code=204)
def delete_transaction(ctx: Editor, tx_id: str):
    ctx.db.delete(_get(ctx.db, Transaction, ctx.ledger.id, tx_id, "收支紀錄"))
    ctx.db.commit()
    return Response(status_code=204)


@router.post("/transactions/bulk-delete")
def bulk_delete(ctx: Editor, body: JsonBody):
    raw = body.get("ids")
    ids = [u for u in (parse_uuid(x) for x in raw) if u] if isinstance(raw, list) else []
    if not ids:
        return {"deleted": 0}
    result = ctx.db.execute(delete(Transaction).where(Transaction.ledger_id == ctx.ledger.id, Transaction.id.in_(ids)))
    ctx.db.commit()
    return {"deleted": result.rowcount}


# ── 總覽 ──


@router.get("/dashboard/summary")
def summary(ctx: Viewer, request: Request):
    month = request.query_params.get("month")
    today = date.today()
    if month and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise http(422, "month 格式需為 YYYY-MM")
    return dashboard_summary(ctx.db, ctx.ledger, month or today.strftime("%Y-%m"), today)
