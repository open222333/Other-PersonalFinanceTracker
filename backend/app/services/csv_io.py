"""CSV 讀寫（與前端 src/lib/csv.ts 相同的規則）：引號、跳脫的雙引號、欄位內換行、CRLF、BOM、自動判斷分隔符號。"""

import re

BOM = "\ufeff"
DELIMITERS = (",", "\t", ";")
DETECT_LINES = 30


def strip_bom(s: str) -> str:
    return s[1:] if s.startswith(BOM) else s


def detect_delimiter(text: str) -> str:
    """在前幾十列中，選「相同欄數（≥ 2）的列最多」的分隔符號；只看第一列會被銀行檔開頭的說明列誤導。"""
    lines = [ln for ln in re.split(r"\r?\n", text)[: DETECT_LINES * 2] if ln.strip()][:DETECT_LINES]
    best = (",", 0, 0)  # (分隔符號, 列數, 欄數)
    for d in DELIMITERS:
        freq: dict[int, int] = {}
        for ln in lines:
            n = len(ln.split(d))
            if n > 1:
                freq[n] = freq.get(n, 0) + 1
        for fields, rows in freq.items():
            if rows > best[1] or (rows == best[1] and fields > best[2]):
                best = (d, rows, fields)
    return best[0]


def parse_csv(raw: str, delimiter: str | None = None) -> list[list[str]]:
    text = strip_bom(raw)
    d = delimiter or detect_delimiter(text)
    rows: list[list[str]] = []
    row: list[str] = []
    field: list[str] = []
    quoted = False
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if quoted:
            if ch == '"':
                if i + 1 < n and text[i + 1] == '"':
                    field.append('"')
                    i += 1
                else:
                    quoted = False
            else:
                field.append(ch)
        elif ch == '"' and not field:
            quoted = True
        elif ch == d:
            row.append("".join(field))
            field = []
        elif ch in "\r\n":
            if ch == "\r" and i + 1 < n and text[i + 1] == "\n":
                i += 1
            row.append("".join(field))
            rows.append(row)
            row, field = [], []
        else:
            field.append(ch)
        i += 1
    if field or row:
        row.append("".join(field))
        rows.append(row)
    return rows


_NEEDS_QUOTE = re.compile(r'[",\r\n]|^\s|\s$')


def to_csv(rows: list[list[object]], bom: bool = False) -> str:
    def cell(v: object) -> str:
        text = "" if v is None else str(v)
        return '"' + text.replace('"', '""') + '"' if _NEEDS_QUOTE.search(text) else text

    body = "\r\n".join(",".join(cell(v) for v in r) for r in rows)
    return (BOM if bom else "") + body + "\r\n"


# 防止 CSV 公式注入：以 = + - @ 開頭的文字欄位前加單引號；匯入時去掉
_FORMULA = re.compile(r"^[=+\-@\t\r]")
_GUARDED = re.compile(r"^'[=+\-@\t\r]")


def guard_formula(s: str) -> str:
    return "'" + s if _FORMULA.match(s) else s


def unguard_formula(s: str) -> str:
    return s[1:] if _GUARDED.match(s) else s
