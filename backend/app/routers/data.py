"""匯入匯出（以帳本為單位；格式見 docs/data-format.md）。"""

from fastapi import APIRouter, Request, Response
from sqlalchemy import select

from app.core.errors import http
from app.deps import Editor, JsonBody, Owner, Viewer
from app.models import LedgerMember
from app.services.data_io import ImportError_, export_backup, export_transactions_csv, import_transactions_csv, restore_backup
from app.services.finance import transaction_query
from app.services.ledgers import load_book

router = APIRouter(prefix="/ledgers/{lid}", tags=["data"])


@router.get("/export/transactions")
def export_transactions(ctx: Viewer, request: Request):
    rows = list(ctx.db.scalars(transaction_query(ctx.ledger.id, request.query_params)))
    text = export_transactions_csv(ctx.db, ctx.ledger, rows)
    return Response(text.encode("utf-8"), media_type="text/csv; charset=utf-8")


@router.get("/export/backup")
def backup(ctx: Viewer):
    return export_backup(ctx.db, ctx.ledger)


@router.post("/import/transactions")
def import_transactions(ctx: Editor, body: JsonBody):
    content = body.get("content")
    if not isinstance(content, str):
        raise http(422, "請提供 CSV 內容（content）")
    opts = {
        "dry_run": body.get("dry_run") is not False,
        "skip_duplicates": body.get("skip_duplicates") is not False,
        "create_categories": body.get("create_categories") is not False,
        "default_account_id": body.get("default_account_id") or None,
        "default_expense_category_id": body.get("default_expense_category_id") or None,
        "default_income_category_id": body.get("default_income_category_id") or None,
    }
    try:
        return import_transactions_csv(ctx.db, ctx.ledger, load_book(ctx.db, ctx.ledger), content, opts, ctx.user.id)
    except ImportError_ as e:
        raise http(422, str(e)) from e


# 還原會取代整個帳本，限擁有者
@router.post("/import/backup")
def import_backup(ctx: Owner, body: JsonBody):
    member_ids = set(ctx.db.scalars(select(LedgerMember.user_id).where(LedgerMember.ledger_id == ctx.ledger.id)))
    try:
        return restore_backup(ctx.db, ctx.ledger, body.get("backup"), dry_run=body.get("dry_run") is not False, member_ids=member_ids)
    except ImportError_ as e:
        raise http(422, str(e)) from e
