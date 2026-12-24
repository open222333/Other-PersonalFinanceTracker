"""計算：帳戶餘額、筆數、匯率換算、收支彙總、總覽（CLAUDE.md §5、§6；對應 mock 的 finance.ts）。

- 餘額不存欄位：期初餘額 + 收支，以 SQL 彙總
- 外幣以帳本本位幣換算：1 單位 c = r(c) / r(base)，r 是對 TWD 的最新匯率（fx_rates）
- 加總與換算都用 Decimal；換算結果不回寫原始資料
"""

import uuid
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import Select, func, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.models import Account, Category, FxRate, Ledger, Transaction
from app.services.money import ZERO, fmt, fmt_rate

PIVOT = "TWD"
UNIT = Decimal("0.0001")


# ── 匯率 ──


def latest_rates(db: Session, currencies: set[str], on: date | None = None) -> dict[str, Decimal]:
    """各幣別對 TWD 的最新匯率（TWD = 1）；查不到的幣別不在結果中。"""
    rates = {PIVOT: Decimal(1)}
    wanted = sorted(currencies - {PIVOT})
    if not wanted:
        return rates
    q = (
        select(FxRate.base, FxRate.rate)
        .where(FxRate.quote == PIVOT, FxRate.base.in_(wanted))
        .ext(distinct_on(FxRate.base))
        .order_by(FxRate.base, FxRate.date.desc())
    )
    if on is not None:
        q = q.where(FxRate.date <= on)
    for base, rate in db.execute(q):
        rates[base] = rate
    return rates


class Converter:
    """把各幣別金額換算成帳本本位幣。"""

    def __init__(self, db: Session, base: str, currencies: set[str]):
        self.base = base
        self.rates = latest_rates(db, currencies | {base})
        self.missing: set[str] = set()

    def rate(self, currency: str) -> Decimal | None:
        if currency == self.base:
            return Decimal(1)
        r, b = self.rates.get(currency), self.rates.get(self.base)
        if r is None or b is None:
            self.missing.add(currency if r is None else self.base)
            return None
        return r / b

    def __call__(self, amount: Decimal, currency: str) -> Decimal:
        r = self.rate(currency)
        if r is None:
            return ZERO  # 沒有匯率：不計入，於回應中以 missing_fx_rates 提示
        return (amount * r).quantize(UNIT, ROUND_HALF_UP)


# ── 帳戶 ──


def account_stats(db: Session, ledger_id: uuid.UUID, account_ids: list[uuid.UUID] | None = None):
    """回傳 (餘額差額, 筆數)：帳戶 id → 收支造成的變動、帳戶 id → 收支筆數（含轉入）。"""
    delta: dict[uuid.UUID, Decimal] = defaultdict(lambda: ZERO)
    count: dict[uuid.UUID, int] = defaultdict(int)
    t = Transaction
    out_q = (
        select(
            t.account_id,
            func.coalesce(func.sum(t.amount).filter(t.type == "income"), 0),
            func.coalesce(func.sum(t.amount).filter(t.type != "income"), 0),
            func.count(),
        )
        .where(t.ledger_id == ledger_id)
        .group_by(t.account_id)
    )
    in_q = (
        select(t.to_account_id, func.coalesce(func.sum(func.coalesce(t.to_amount, t.amount)), 0), func.count())
        .where(t.ledger_id == ledger_id, t.to_account_id.is_not(None))
        .group_by(t.to_account_id)
    )
    if account_ids is not None:
        out_q = out_q.where(t.account_id.in_(account_ids))
        in_q = in_q.where(t.to_account_id.in_(account_ids))
    for aid, inc, out, n in db.execute(out_q):
        delta[aid] += inc - out
        count[aid] += n
    for aid, inc, n in db.execute(in_q):
        delta[aid] += inc
        count[aid] += n
    return delta, count


def category_counts(db: Session, ledger_id: uuid.UUID) -> dict[uuid.UUID, int]:
    q = (
        select(Transaction.category_id, func.count())
        .where(Transaction.ledger_id == ledger_id, Transaction.category_id.is_not(None))
        .group_by(Transaction.category_id)
    )
    return dict(db.execute(q).all())


# ── 收支查詢（GET /transactions 與 GET /export/transactions 共用）──


def _list(params, key: str) -> list[str]:
    raw = params.get(key) or ""
    return [x for x in raw.split(",") if x]


def _uuids(values: list[str]) -> list[uuid.UUID]:
    out = []
    for v in values:
        try:
            out.append(uuid.UUID(v))
        except ValueError:
            continue  # 不存在的 id 視同查無資料
    return out


def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def transaction_filters(ledger_id: uuid.UUID, params) -> list:
    t = Transaction
    conds = [t.ledger_id == ledger_id]
    if types := _list(params, "type"):
        conds.append(t.type.in_(types))
    if (raw := _list(params, "account_id")) or params.get("account_id"):
        ids = _uuids(raw)
        conds.append(t.account_id.in_(ids) | t.to_account_id.in_(ids))
    if (raw := _list(params, "category_id")) or params.get("category_id"):
        ids = _uuids(raw)
        # 選上層分類時包含子分類
        children = select(Category.id).where(Category.ledger_id == ledger_id, Category.parent_id.in_(ids))
        conds.append(t.category_id.in_(ids) | t.category_id.in_(children))
    if d := _date(params.get("date_from")):
        conds.append(t.date >= d)
    if d := _date(params.get("date_to")):
        conds.append(t.date <= d)
    q = (params.get("q") or "").strip()
    if q:
        pattern = _like(q)
        cat_match = select(Category.id).where(Category.ledger_id == ledger_id, Category.name.ilike(pattern))
        conds.append(
            t.payee.ilike(pattern)
            | t.note.ilike(pattern)
            | func.array_to_string(t.tags, "\x1f").ilike(pattern)
            | t.category_id.in_(cat_match)
        )
    return conds


def _date(v) -> date | None:
    try:
        return date.fromisoformat(v) if v else None
    except ValueError:
        return None


def transaction_query(ledger_id: uuid.UUID, params) -> Select:
    t = Transaction
    desc = params.get("order") != "asc"
    primary = t.amount if params.get("sort") == "amount" else t.date
    cols = [primary, t.created_at, t.id]
    return select(t).where(*transaction_filters(ledger_id, params)).order_by(*[c.desc() if desc else c.asc() for c in cols])


def flow_totals(db: Session, ledger: Ledger, conds: list) -> tuple[Decimal, Decimal, Converter]:
    """篩選結果的收入 / 支出合計（本位幣，不含轉帳）。"""
    t = Transaction
    rows = db.execute(
        select(Account.currency, t.type, func.sum(t.amount))
        .join(Account, Account.id == t.account_id)
        .where(*conds, t.type != "transfer")
        .group_by(Account.currency, t.type)
    ).all()
    conv = Converter(db, ledger.base_currency, {c for c, _, _ in rows})
    income = expense = ZERO
    for currency, tx_type, total in rows:
        v = conv(total, currency)
        if tx_type == "income":
            income += v
        else:
            expense += v
    return income, expense, conv


def flow_summary(db: Session, ledger: Ledger, conds: list) -> dict:
    income, expense, _ = flow_totals(db, ledger, conds)
    return {"base_currency": ledger.base_currency, "income": fmt(income), "expense": fmt(expense), "net": fmt(income - expense)}


# ── 總覽 ──

TYPE_ORDER = ["bank", "cash", "e_wallet", "brokerage", "credit_card", "loan"]


def shift_month(month: str, delta: int) -> str:
    y, m = int(month[:4]), int(month[5:7])
    n = y * 12 + (m - 1) + delta
    return f"{n // 12:04d}-{n % 12 + 1:02d}"


def month_range(month: str) -> tuple[date, date]:
    start = date.fromisoformat(f"{month}-01")
    end = date.fromisoformat(f"{shift_month(month, 1)}-01")
    return start, end


def dashboard_summary(db: Session, ledger: Ledger, month: str, today: date) -> dict:
    accounts = list(db.scalars(select(Account).where(Account.ledger_id == ledger.id)))
    currency_of = {a.id: a.currency for a in accounts}
    conv = Converter(db, ledger.base_currency, {a.currency for a in accounts})

    # 淨資產：負債類帳戶有正餘額（例如信用卡溢繳）仍視為資產；一般帳戶透支視為負債
    delta, _ = account_stats(db, ledger.id)
    assets = liabilities = ZERO
    by_type: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for a in accounts:
        value = conv(a.opening_balance + delta[a.id], a.currency)
        if value >= 0:
            assets += value
            by_type[a.type] += value
        else:
            liabilities -= value

    # 近 6 個月與上月收支：先依「月份 × 幣別 × 類型」彙總（SQL GROUP BY）
    first = shift_month(month, -6)
    start, _ = month_range(first)
    _, end = month_range(month)
    t = Transaction
    ym = func.to_char(t.date, "YYYY-MM")
    flows: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"income": ZERO, "expense": ZERO})
    for m, tx_type, aid, total in db.execute(
        select(ym, t.type, t.account_id, func.sum(t.amount))
        .where(t.ledger_id == ledger.id, t.type != "transfer", t.date >= start, t.date < end)
        .group_by(ym, t.type, t.account_id)
    ):
        flows[m][tx_type] += conv(total, currency_of[aid])

    monthly = []
    for i in range(6):
        m = shift_month(month, i - 5)
        f = flows[m]
        monthly.append({"month": m, "income": fmt(f["income"]), "expense": fmt(f["expense"]), "net": fmt(f["income"] - f["expense"])})
    current, previous = flows[month], flows[shift_month(month, -1)]

    # 本月支出依「第一層分類」彙總，前 6 名以外併入「其他」
    m_start, m_end = month_range(month)
    top_id = func.coalesce(Category.parent_id, Category.id)
    by_cat: dict[uuid.UUID, Decimal] = defaultdict(lambda: ZERO)
    for cid, aid, total in db.execute(
        select(top_id, t.account_id, func.sum(t.amount))
        .join(Category, Category.id == t.category_id)
        .where(t.ledger_id == ledger.id, t.type == "expense", t.date >= m_start, t.date < m_end)
        .group_by(top_id, t.account_id)
    ):
        by_cat[cid] += conv(total, currency_of[aid])
    names = dict(db.execute(select(Category.id, Category.name).where(Category.ledger_id == ledger.id)).all())
    ranked = sorted(by_cat.items(), key=lambda kv: kv[1], reverse=True)
    expense_by_category = [{"category_id": str(cid), "name": names.get(cid, "未分類"), "amount": fmt(v)} for cid, v in ranked[:6]]
    rest = sum((v for _, v in ranked[6:]), ZERO)
    if rest > 0:
        expense_by_category.append({"category_id": "other", "name": "其他", "amount": fmt(rest)})

    fx_rates = []
    for c in sorted({a.currency for a in accounts} - {ledger.base_currency}):
        r = conv.rate(c)
        if r is not None:
            fx_rates.append({"currency": c, "rate": fmt_rate(r)})

    return {
        "base_currency": ledger.base_currency,
        "as_of": today.isoformat(),
        "month": month,
        "net_worth": fmt(assets - liabilities),
        "assets": fmt(assets),
        "liabilities": fmt(liabilities),
        "month_income": fmt(current["income"]),
        "month_expense": fmt(current["expense"]),
        "month_net": fmt(current["income"] - current["expense"]),
        "prev_month_income": fmt(previous["income"]),
        "prev_month_expense": fmt(previous["expense"]),
        "monthly": monthly,
        "expense_by_category": expense_by_category,
        "assets_by_type": [{"type": k, "amount": fmt(by_type[k])} for k in TYPE_ORDER if by_type[k] > 0],
        "fx_rates": fx_rates,
        "missing_fx_rates": sorted(conv.missing),
    }
