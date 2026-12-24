"""健康檢查與匯率（全域）。"""

from datetime import date

from fastapi import APIRouter
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import distinct_on

from app.core.errors import FieldErrors, http, invalid
from app.deps import DB, AdminUser, CurrentUser, JsonBody
from app.models import FxRate, utcnow
from app.services.finance import PIVOT
from app.services.money import fmt_rate, to_decimal
from app.services.serialize import iso
from app.services.validation import CURRENCIES, parse_ymd

router = APIRouter(tags=["system"])


@router.get("/health")
def health(db: DB):
    try:
        db.execute(text("SELECT 1"))
    except Exception as e:  # pragma: no cover - 資料庫中斷時
        raise http(503, "資料庫無法連線") from e
    return {"status": "ok"}


def rate_out(r: FxRate) -> dict:
    return {
        "date": r.date.isoformat(),
        "base": r.base,
        "quote": r.quote,
        "rate": fmt_rate(r.rate),
        "source": r.source,
        "updated_at": iso(r.updated_at),
    }


@router.get("/fx-rates")
def list_rates(db: DB, _user: CurrentUser):
    """各幣別對 TWD 的最新匯率（M4 改為每日自動抓取；目前由管理員手動維護）。"""
    rows = db.scalars(select(FxRate).where(FxRate.quote == PIVOT).ext(distinct_on(FxRate.base)).order_by(FxRate.base, FxRate.date.desc()))
    items = [rate_out(r) for r in rows]
    return {"items": items, "total": len(items)}


@router.put("/fx-rates")
def put_rates(db: DB, _admin: AdminUser, body: JsonBody):
    """手動輸入匯率：{ date?, rates: { USD: "32.1", ... } }，表示 1 單位外幣 = ? TWD。同日同幣別覆寫。"""
    errors = FieldErrors()
    on = parse_ymd(body["date"]) if body.get("date") else date.today()
    if on is None:
        errors.add("date", "日期格式需為 YYYY-MM-DD")
    rates = body.get("rates")
    parsed: dict[str, object] = {}
    if not isinstance(rates, dict) or not rates:
        errors.add("rates", "請提供匯率")
    else:
        for cur, v in rates.items():
            d = to_decimal(v)
            if cur not in CURRENCIES or cur == PIVOT:
                errors.add("rates", f"不支援的幣別：{cur}")
            elif d is None or d <= 0:
                errors.add("rates", f"{cur} 的匯率需為正數")
            else:
                parsed[cur] = d
    if errors:
        raise invalid(errors)
    for cur, d in parsed.items():
        row = db.scalar(select(FxRate).where(FxRate.date == on, FxRate.base == cur, FxRate.quote == PIVOT))
        if row is None:
            db.add(FxRate(date=on, base=cur, quote=PIVOT, rate=d, source="manual"))
        else:
            row.rate, row.source, row.updated_at = d, "manual", utcnow()
    db.commit()
    return list_rates(db, _admin)
