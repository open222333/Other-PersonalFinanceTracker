"""匯入匯出（格式見 docs/data-format.md；規則與 src/api/mock/data-io.ts 相同）。

- 匯入先在記憶體的帳本快照上逐列驗證；dry_run 只回傳預覽，正式匯入在同一個資料庫交易內一次寫入
- 還原備份：先完整驗證，再於同一個交易內刪除帳本內的帳戶 / 分類 / 收支並寫入；
  主鍵為全域 UUID，還原時一律重新產生 id 並依對照表改寫參照（可還原到別的帳本）
"""

import re
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import Account, Category, Ledger, Transaction, utcnow
from app.services import data_format as F
from app.services.csv_io import guard_formula, parse_csv, to_csv, unguard_formula
from app.services.money import fmt
from app.services.serialize import account_out, category_out, iso, transaction_out
from app.services.validation import Book, s, validate_account, validate_category, validate_transaction

TYPE_LABEL = {"expense": "支出", "income": "收入", "transfer": "轉帳"}
TYPE_ALIASES = {"支出": "expense", "expense": "expense", "收入": "income", "income": "income", "轉帳": "transfer", "transfer": "transfer"}
HEADER_SCAN_ROWS = 30


class ImportError_(Exception):
    """檔案層級的錯誤（422 { detail }）。"""


# ── 共用 ──


def norm_header(h: str) -> str:
    return re.sub(r"\s+", " ", h.lstrip("\ufeff").strip().lower())


def category_path(categories: dict[uuid.UUID, Category], cid: uuid.UUID | None) -> str:
    if cid is None or cid not in categories:
        return ""
    c = categories[cid]
    parent = categories.get(c.parent_id) if c.parent_id else None
    return f"{parent.name}/{c.name}" if parent else c.name


def parse_date(raw: str) -> str | None:
    """YYYY-MM-DD、YYYY/M/D、YYYY.M.D、YYYYMMDD、民國年 115/11/19 → YYYY-MM-DD。"""
    text = raw.strip()
    m = re.fullmatch(r"(\d{3,4})[-/.](\d{1,2})[-/.](\d{1,2})", text) or re.fullmatch(r"(\d{4})(\d{2})(\d{2})", text)
    if not m:
        return None
    y = int(m[1]) + (1911 if len(m[1]) == 3 else 0)
    try:
        return date(y, int(m[2]), int(m[3])).isoformat()
    except ValueError:
        return None


_CURRENCY_PREFIX = re.compile(r"^(NT\$|NTD|TWD|US\$|\$)", re.IGNORECASE)


def parse_amount(raw: str) -> str | None:
    """去掉千分位、貨幣符號、空白；(120) 視為 -120。回傳字串（可能為負）或 None。"""
    text = re.sub(r"[,\s]", "", raw.strip())
    text = _CURRENCY_PREFIX.sub("", text)
    text = re.sub(r"元$", "", text)
    negative = False
    if re.fullmatch(r"\(.*\)", text):
        negative = True
        text = text[1:-1]
    if text.startswith("-"):
        negative = not negative
        text = text[1:]
    elif text.startswith("+"):
        text = text[1:]
    text = _CURRENCY_PREFIX.sub("", text)
    if not re.fullmatch(r"\d+(\.\d{1,2})?", text):
        return None
    return ("-" if negative else "") + text


# ── 匯出 ──


def export_transactions_csv(db: Session, ledger: Ledger, rows: list[Transaction]) -> str:
    accounts = {a.id: a.name for a in db.scalars(select(Account).where(Account.ledger_id == ledger.id))}
    cats = {c.id: c for c in db.scalars(select(Category).where(Category.ledger_id == ledger.id))}
    ordered = sorted(rows, key=lambda t: (t.date, t.created_at, str(t.id)))
    g = guard_formula
    body = [
        [
            t.date.isoformat(),
            TYPE_LABEL[t.type],
            fmt(t.amount),
            g(accounts.get(t.account_id, "")),
            g(category_path(cats, t.category_id)),
            g(accounts.get(t.to_account_id, "") if t.to_account_id else ""),
            fmt(t.to_amount) or "",
            g(t.payee),
            g(t.note),
            g("、".join(t.tags or [])),
        ]
        for t in ordered
    ]
    return to_csv([[h for _, h, _ in F.TX_CSV_COLUMNS], *body], bom=True)


def export_backup(db: Session, ledger: Ledger) -> dict:
    lid = ledger.id
    accounts = list(db.scalars(select(Account).where(Account.ledger_id == lid).order_by(Account.created_at, Account.name)))
    categories = list(
        db.scalars(select(Category).where(Category.ledger_id == lid).order_by(Category.parent_id.is_not(None), Category.sort_order))
    )
    txs = list(
        db.scalars(
            select(Transaction).where(Transaction.ledger_id == lid).order_by(Transaction.date, Transaction.created_at, Transaction.id)
        )
    )
    return {
        "format": F.BACKUP_FORMAT,
        "version": F.BACKUP_VERSION,
        "exported_at": iso(utcnow()),
        "ledger_name": ledger.name,
        "base_currency": ledger.base_currency,
        "counts": {"accounts": len(accounts), "categories": len(categories), "transactions": len(txs)},
        "accounts": [account_out(a) for a in accounts],
        "categories": [category_out(c) for c in categories],
        "transactions": [transaction_out(t) for t in txs],
    }


# ── 匯入收支 CSV（含銀行明細）──

_ALL_COLUMNS = F.TX_CSV_COLUMNS + F.BANK_AMOUNT_COLUMNS
_IGNORED = {norm_header(h) for h in F.IGNORED_HEADERS}


def map_headers(cells: list[str]):
    index: dict[str, list[int]] = {}
    unknown: list[str] = []
    duplicated: list[str] = []
    for i, cell in enumerate(cells):
        h = norm_header(cell)
        if not h:
            continue
        col = next((c for c in _ALL_COLUMNS if norm_header(c[1]) == h or any(norm_header(a) == h for a in c[2])), None)
        if col is None:
            if h not in _IGNORED:
                unknown.append(cell.strip())
            continue
        key, header, _ = col
        existing = index.get(key, [])
        if existing and key != "note":
            duplicated.append(header)
        else:
            index[key] = [*existing, i]
    usable = "date" in index and ("amount" in index or "withdrawal" in index or "deposit" in index)
    return index, unknown, duplicated, usable


def detect_bank_format(header_cells: list[str]) -> F.BankFormat | None:
    headers = {norm_header(h) for h in header_cells}
    for f in F.BANK_FORMATS:
        if all(any(norm_header(alt) in headers for alt in item.split("|")) for item in f.signature):
            return f
    return None


def _dup_key(d: str, tx_type: str, account_id, amount: Decimal, to_account_id, payee: str) -> tuple:
    return (d, tx_type, account_id, amount, to_account_id, payee)


def import_transactions_csv(db: Session, ledger: Ledger, book: Book, content: str, opts: dict, user_id: uuid.UUID) -> dict:
    if len(content.encode("utf-8")) > F.IMPORT_MAX_BYTES:
        raise ImportError_(f"檔案超過 {F.IMPORT_MAX_BYTES // 1024 // 1024} MB")
    table = parse_csv(content)

    def is_blank(r: list[str]) -> bool:
        return all(not c.strip() for c in r)

    # 標題列：第一個含「日期」與「金額」（或「支出 / 存入」）的列
    header_at = -1
    mapped = None
    for i in range(min(len(table), HEADER_SCAN_ROWS)):
        m = map_headers(table[i])
        if m[3]:
            header_at, mapped = i, m
            break
    if mapped is None:
        if all(is_blank(r) for r in table):
            raise ImportError_("檔案是空的")
        raise ImportError_("找不到標題列：需要「日期」與「金額」（或「支出金額 / 存入金額」）欄位，可下載範本對照")
    index, unknown, duplicated, _ = mapped
    data_rows = [(cells, header_at + i + 2) for i, cells in enumerate(table[header_at + 1 :]) if not is_blank(cells)]
    if not data_rows:
        raise ImportError_("檔案沒有資料列")
    if len(data_rows) > F.IMPORT_MAX_ROWS:
        raise ImportError_(f"一次最多匯入 {F.IMPORT_MAX_ROWS:,} 筆")

    default_account = book.account(opts.get("default_account_id")) if opts.get("default_account_id") else None
    if opts.get("default_account_id") and default_account is None:
        raise ImportError_("選擇的帳戶不存在")
    if "account" not in index and default_account is None:
        raise ImportError_("檔案沒有「帳戶」欄位：請在匯入選項選擇要匯入到哪個帳戶")

    warnings: list[str] = []
    if header_at > 0:
        warnings.append(f"略過檔案開頭 {header_at} 列說明文字，第 {header_at + 1} 列為標題")
    warnings += [f"忽略未知欄位「{h}」" for h in unknown]
    warnings += [f"欄位「{h}」重複，只使用第一個" for h in duplicated]
    bank = detect_bank_format(table[header_at])

    # 工作副本：新建立的分類只加在這裡，正式匯入時才寫入資料庫
    work = Book(ledger_id=book.ledger_id, base_currency=book.base_currency, accounts=book.accounts, categories=list(book.categories))
    existing = {
        _dup_key(d.isoformat(), tp, a, amt, to, p)
        for d, tp, a, amt, to, p in db.execute(
            select(
                Transaction.date, Transaction.type, Transaction.account_id, Transaction.amount, Transaction.to_account_id, Transaction.payee
            ).where(Transaction.ledger_id == ledger.id)
        )
    }
    new_categories: list[Category] = []
    new_txs: list[dict] = []
    created_names: list[str] = []
    rows: list[dict] = []
    imported = 0

    def default_category(tx_type: str) -> Category | None:
        key = {"expense": "default_expense_category_id", "income": "default_income_category_id"}.get(tx_type)
        c = work.category(opts.get(key)) if key and opts.get(key) else None
        return c if c is not None and c.kind == tx_type else None

    for cells, row_no in data_rows:

        def cell(i: int, cells=cells) -> str:
            return unguard_formula((cells[i] if i < len(cells) else "").strip())

        def get(key: str) -> str:
            return cell(index[key][0]) if key in index else ""

        messages: list[str] = []
        tx_date = parse_date(get("date"))
        if tx_date is None:
            messages.append(f"日期「{get('date')}」無法辨識" if get("date") else "缺少日期")

        # 金額：單一「金額」欄（可帶正負號），或銀行明細的「支出 / 存入」兩欄
        signed: str | None = None
        amount_shown = ""
        if "amount" in index:
            raw = get("amount")
            amount_shown = raw
            signed = parse_amount(raw) if raw else None
            if signed is None:
                messages.append(f"金額「{raw}」格式不正確" if raw else "缺少金額")
        else:
            parts = [(get(k), parse_amount(get(k)) if get(k) else None, k) for k in ("withdrawal", "deposit")]
            bad = [p for p in parts if p[0] and p[1] is None]
            filled = [p for p in parts if p[1] is not None and Decimal(p[1]) != 0]
            if bad:
                messages += [f"金額「{p[0]}」格式不正確" for p in bad]
            elif len(filled) > 1:
                messages.append("支出與存入同時有金額")
            elif not filled:
                messages.append("沒有金額（支出與存入都是空白）")
            else:
                raw, v, k = filled[0]
                amount_shown = raw
                signed = ("-" if k == "withdrawal" else "") + v.lstrip("-")
        negative = bool(signed and signed.startswith("-"))
        amount = signed.lstrip("-") if signed is not None else ""
        if signed is not None and Decimal(amount) == 0:
            messages.append("金額不可為 0")

        type_raw = get("type")
        tx_type = TYPE_ALIASES.get(type_raw.lower())
        if type_raw and tx_type is None:
            messages.append(f"類型「{type_raw}」需為 支出、收入 或 轉帳")
        if not type_raw and signed is not None:
            tx_type = "expense" if negative else "income"

        account_name = get("account") or (default_account.name if default_account else "")
        account = next((a for a in work.accounts if a.name == account_name), None)
        if not account_name:
            messages.append("缺少帳戶（請在匯入選項選擇帳戶）")
        elif account is None:
            messages.append(f"找不到帳戶「{account_name}」，請先在「帳戶」頁建立")

        to_account = None
        to_amount: str | None = None
        if tx_type == "transfer":
            name = get("to_account")
            to_account = next((a for a in work.accounts if a.name == name), None)
            if not name:
                messages.append("轉帳需填轉入帳戶")
            elif to_account is None:
                messages.append(f"找不到轉入帳戶「{name}」")
            raw = get("to_amount")
            if raw:
                parsed = parse_amount(raw)
                to_amount = parsed.lstrip("-") if parsed is not None else None
                if to_amount is None:
                    messages.append(f"轉入金額「{raw}」格式不正確")

        # 分類：「餐飲/午餐」或「餐飲 › 午餐」；空白時用匯入選項的預設分類
        path_raw = get("category")
        parts_ = [p.strip() for p in re.split(r"\s*[/›>]\s*", path_raw) if p.strip()]
        category: Category | None = None
        to_create: list[tuple[str, str | None]] = []
        if tx_type and tx_type != "transfer":
            if not parts_:
                category = default_category(tx_type)
                if category is None:
                    messages.append("收入、支出需填分類（或在匯入選項設定預設分類）")
            elif len(parts_) > 2:
                messages.append(f"分類「{path_raw}」最多兩層")
            else:
                top = next((c for c in work.categories if c.kind == tx_type and c.parent_id is None and c.name == parts_[0]), None)
                child = (
                    next((c for c in work.categories if c.parent_id == top.id and c.name == parts_[1]), None)
                    if len(parts_) > 1 and top
                    else None
                )
                category = child if len(parts_) > 1 else top
                if category is None:
                    if not opts.get("create_categories", True):
                        messages.append(f"找不到{TYPE_LABEL[tx_type]}分類「{'/'.join(parts_)}」")
                    else:
                        if top is None:
                            to_create.append((parts_[0], None))
                        if len(parts_) > 1:
                            to_create.append((parts_[1], parts_[0]))

        cat_map = {c.id: c for c in work.categories}
        preview = {
            "date": tx_date or get("date"),
            "type": tx_type or "expense",
            "amount": amount_shown if signed is None else amount,  # 格式錯誤時顯示原始輸入
            "currency": account.currency if account else work.base_currency,  # 金額以帳戶幣別顯示
            "account": account_name,
            "category": category_path(cat_map, category.id) if category else "/".join(parts_),
            "to_account": get("to_account"),
            "payee": get("payee"),
        }
        if messages:
            rows.append({"row": row_no, "status": "error", "messages": messages, "data": preview})
            continue

        # 需要時自動建立分類
        for name, parent_name in to_create:
            parent = (
                next((x for x in work.categories if x.kind == tx_type and x.parent_id is None and x.name == parent_name), None)
                if parent_name
                else None
            )
            errs, value = validate_category(work, {"name": name, "kind": tx_type, "parent_id": str(parent.id) if parent else None})
            if errs:
                messages += [f"分類：{e.msg}" for e in errs]
                break
            siblings = [x.sort_order for x in work.categories if x.kind == value["kind"] and x.parent_id == value["parent_id"]]
            created = Category(id=uuid.uuid4(), ledger_id=ledger.id, sort_order=max(siblings, default=-1) + 1, **value)
            work.categories.append(created)
            new_categories.append(created)
            created_names.append(f"{parent_name}/{name}" if parent_name else name)
            category = created

        # 多個備註欄（例如存摺備註、轉帳留言）合併
        note = " / ".join(x for x in (cell(i) for i in index.get("note", [])) if x)
        body = {
            "date": tx_date,
            "type": tx_type,
            "account_id": str(account.id) if account else None,
            "amount": amount,
            "category_id": str(category.id) if category else None,
            "to_account_id": str(to_account.id) if to_account else None,
            "to_amount": to_amount,
            "payee": get("payee"),
            "note": note,
            "tags": re.split(r"[,，、;；]", get("tags")),
        }
        errs, value = validate_transaction(work, body)
        if errs or messages:
            rows.append({"row": row_no, "status": "error", "messages": messages + [e.msg for e in errs], "data": preview})
            continue
        key = _dup_key(
            value["date"].isoformat(), value["type"], value["account_id"], value["amount"], value["to_account_id"], value["payee"]
        )
        duplicate = key in existing
        if not (duplicate and opts.get("skip_duplicates", True)):
            new_txs.append(value)
            imported += 1
        cat_map = {c.id: c for c in work.categories}
        rows.append(
            {
                "row": row_no,
                "status": "duplicate" if duplicate else "ok",
                "messages": (
                    ["與現有收支重複，已略過" if opts.get("skip_duplicates", True) else "與現有收支重複，仍會匯入"] if duplicate else []
                ),
                "data": {**preview, "amount": fmt(value["amount"]), "category": category_path(cat_map, value["category_id"])},
            }
        )

    dry_run = opts.get("dry_run", True)
    if not dry_run:
        at = utcnow()
        # 先寫上層分類，子分類的外鍵才找得到
        for c in sorted(new_categories, key=lambda x: x.parent_id is not None):
            c.created_at = c.updated_at = at
            db.add(c)
            db.flush()
        # 每列的建立時間依檔案順序遞增 1 毫秒（API 時間精度），同一天的收支排序才穩定（匯出、列表都以 date + created_at 排序）
        db.add_all(
            Transaction(
                ledger_id=ledger.id, created_by=user_id, updated_by=user_id, created_at=at + timedelta(milliseconds=i), updated_at=at, **v
            )
            for i, v in enumerate(new_txs)
        )
        db.commit()
    return {
        "dry_run": dry_run,
        "total": len(rows),
        "imported": imported,
        "duplicates": sum(1 for r in rows if r["status"] == "duplicate"),
        "errors": sum(1 for r in rows if r["status"] == "error"),
        "created_categories": list(dict.fromkeys(created_names)),
        "warnings": warnings,
        "header_row": header_at + 1,
        "detected_format": {"id": bank.id, "name": bank.name, "verified": bank.verified, "note": bank.note} if bank else None,
        "rows": rows,
    }


# ── 還原備份 ──


def _counts(accounts: int, categories: int, transactions: int) -> dict:
    return {"accounts": accounts, "categories": categories, "transactions": transactions}


def restore_backup(db: Session, ledger: Ledger, raw: object, *, dry_run: bool, member_ids: set[uuid.UUID]) -> dict:
    if not isinstance(raw, dict) or raw.get("format") != F.BACKUP_FORMAT:
        raise ImportError_("不是本系統的備份檔（format 需為 pft-backup）")
    version = raw.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version > F.BACKUP_VERSION:
        raise ImportError_(f"不支援的備份版本：{version}")
    for key in ("accounts", "categories", "transactions"):
        if not isinstance(raw.get(key), list):
            raise ImportError_(f"備份檔缺少 {key}")

    errors: list[str] = []

    def fail(where: str, msgs: list[str]) -> None:
        if len(errors) < 20:
            errors.append(f"{where}：{'；'.join(msgs)}")

    fresh = Book(ledger_id=ledger.id, base_currency=ledger.base_currency)
    # 備份內的 id（舊）→ 新產生的 UUID
    id_map: dict[str, uuid.UUID] = {}
    seen: set[str] = set()

    def take_id(r: dict, where: str) -> uuid.UUID | None:
        old = s(r.get("id"))
        if not old:
            fail(where, ["缺少 id"])
        elif old in seen:
            fail(where, [f"id「{old}」重複"])
        else:
            seen.add(old)
            new = uuid.uuid4()
            id_map[old] = new
            return new
        return None

    def mapped(v: object) -> str | None:
        """把參照改寫成新 id；找不到時保留原值（交給驗證報錯）。"""
        if v is None or v == "":
            return None
        return str(id_map[v]) if isinstance(v, str) and v in id_map else str(v)

    def stamps(r: dict):
        def parse(v):
            try:
                return datetime.fromisoformat(str(v).replace("Z", "+00:00")) if v else None
            except ValueError:
                return None

        now = utcnow()
        return {"created_at": parse(r.get("created_at")) or now, "updated_at": parse(r.get("updated_at")) or now}

    archived: set[uuid.UUID] = set()
    for i, a in enumerate(raw["accounts"]):
        where = f"accounts[{i}]"
        if not isinstance(a, dict):
            fail(where, ["格式錯誤"])
            continue
        new_id = take_id(a, where)
        errs, value = validate_account(fresh, {**a, "is_archived": False})
        if errs:
            fail(f"帳戶「{s(a.get('name')) or i}」", [e.msg for e in errs])
            continue
        if new_id is None:
            continue
        if a.get("is_archived"):
            archived.add(new_id)
        fresh.accounts.append(Account(id=new_id, ledger_id=ledger.id, **value, **stamps(a)))

    # 先放第一層分類，子分類才找得到上層；先登記所有分類的新 id，子分類才能改寫 parent_id
    cats = sorted(enumerate(raw["categories"]), key=lambda x: isinstance(x[1], dict) and bool(x[1].get("parent_id")))
    cat_ids: dict[int, uuid.UUID | None] = {}
    for i, c in cats:
        if not isinstance(c, dict):
            fail(f"categories[{i}]", ["格式錯誤"])
            continue
        cat_ids[i] = take_id(c, f"categories[{i}]")
    for i, c in cats:
        if not isinstance(c, dict):
            continue
        errs, value = validate_category(fresh, {**c, "parent_id": mapped(c.get("parent_id"))})
        if errs:
            fail(f"分類「{s(c.get('name')) or i}」", [e.msg for e in errs])
            continue
        if cat_ids.get(i) is not None:
            order = c.get("sort_order")
            sort_order = order if isinstance(order, int) and not isinstance(order, bool) else i
            fresh.categories.append(Category(id=cat_ids[i], ledger_id=ledger.id, sort_order=sort_order, **value, **stamps(c)))

    new_txs: list[Transaction] = []
    for i, t in enumerate(raw["transactions"]):
        where = f"transactions[{i}]"
        if not isinstance(t, dict):
            fail(where, ["格式錯誤"])
            continue
        new_id = take_id(t, where)
        body = {
            **t,
            "account_id": mapped(t.get("account_id")),
            "to_account_id": mapped(t.get("to_account_id")),
            "category_id": mapped(t.get("category_id")),
        }
        errs, value = validate_transaction(fresh, body)
        if errs:
            fail(f"收支 {s(t.get('date')) or where}（{s(t.get('id')) or i}）", [e.msg for e in errs])
            continue

        # 記帳人只保留本帳本成員；其他（例如從別的系統來的備份）清為 None
        def by(v: object) -> uuid.UUID | None:
            try:
                u = uuid.UUID(v) if isinstance(v, str) else None
            except ValueError:
                return None
            return u if u in member_ids else None

        if new_id is not None:
            new_txs.append(
                Transaction(
                    id=new_id,
                    ledger_id=ledger.id,
                    created_by=by(t.get("created_by")),
                    updated_by=by(t.get("updated_by")),
                    **value,
                    **stamps(t),
                )
            )

    if errors:
        raise ImportError_(f"備份檔有 {'20 個以上' if len(errors) >= 20 else len(errors)} 個錯誤：" + "\n".join(errors))
    for a in fresh.accounts:
        a.is_archived = a.id in archived

    current = _counts(
        *(db.scalar(select(func.count()).select_from(m).where(m.ledger_id == ledger.id)) or 0 for m in (Account, Category, Transaction))
    )
    result = {
        "dry_run": dry_run,
        "exported_at": s(raw.get("exported_at")) or None,
        "backup": _counts(len(fresh.accounts), len(fresh.categories), len(new_txs)),
        "current": current,
    }
    if not dry_run:
        # 同一個交易內：先刪收支（參照帳戶與分類），再刪分類與帳戶，然後寫入
        db.execute(delete(Transaction).where(Transaction.ledger_id == ledger.id))
        db.execute(delete(Category).where(Category.ledger_id == ledger.id, Category.parent_id.is_not(None)))
        db.execute(delete(Category).where(Category.ledger_id == ledger.id))
        db.execute(delete(Account).where(Account.ledger_id == ledger.id))
        db.add_all(fresh.accounts)
        db.flush()
        for c in sorted(fresh.categories, key=lambda x: x.parent_id is not None):
            db.add(c)
        db.flush()
        db.add_all(new_txs)
        db.commit()
    return result
