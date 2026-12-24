"""金額：一律 Decimal，API 以字串傳遞（CLAUDE.md §6）。"""

import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENT = Decimal("0.01")
ZERO = Decimal(0)
# 最多 14 位整數（與前端 AMOUNT_RE 一致）、最多 4 位小數（存 NUMERIC(20,4)，回應四捨五入到 2 位）
_DECIMAL_RE = re.compile(r"^(-)?(\d{1,14})(?:\.(\d{1,4}))?$")


def to_decimal(value: object) -> Decimal | None:
    """字串或數字 → Decimal；格式不合回傳 None。bool 不算數字。"""
    if isinstance(value, bool) or not isinstance(value, (str, int, float, Decimal)):
        return None
    s = (format(value, "f") if isinstance(value, Decimal) else str(value)).strip()
    if not _DECIMAL_RE.match(s):
        return None
    try:
        return Decimal(s)
    except InvalidOperation:  # pragma: no cover - 正則已排除
        return None


def normalize(value: object, *, allow_negative: bool = False, allow_zero: bool = False) -> Decimal | None:
    """驗證並補齊到 2 位小數（"120" → 120.00）；超過 2 位小數或不合規則回傳 None。"""
    d = to_decimal(value)
    if d is None or d.as_tuple().exponent < -2:  # 最多兩位小數（與前端 AMOUNT_RE 一致）
        return None
    d = d.quantize(CENT)
    if not allow_negative and d < 0:
        return None
    if not allow_zero and d == 0:
        return None
    return d


def fmt(value: Decimal | None) -> str | None:
    """Decimal → "1234.50"；-0 輸出為 "0.00"。"""
    if value is None:
        return None
    q = value.quantize(CENT, ROUND_HALF_UP)
    if q == 0:
        q = ZERO.quantize(CENT)
    return format(q, "f")


def fmt_rate(value: Decimal) -> str:
    """匯率：最多 6 位小數，去掉多餘的 0（32.000000 → "32"）。"""
    q = value.quantize(Decimal("0.000001"), ROUND_HALF_UP).normalize()
    return format(q, "f")
