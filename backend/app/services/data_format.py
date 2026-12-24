"""匯入匯出的欄位規格（與 src/features/data/format.ts 相同；修改時兩邊一起改，說明見 docs/data-format.md）。"""

from dataclasses import dataclass

TX_CSV_COLUMNS: list[tuple[str, str, list[str]]] = [
    ("date", "日期", ["date", "交易日期", "交易日", "消費日期", "記帳日期"]),
    ("type", "類型", ["type", "收支", "收支類型"]),
    ("amount", "金額", ["amount", "交易金額", "金額(元)", "金額（元）"]),
    ("account", "帳戶", ["account", "帳戶名稱", "轉出帳戶"]),
    ("category", "分類", ["category", "類別", "收支分類"]),
    ("to_account", "轉入帳戶", ["to_account", "to account"]),
    ("to_amount", "轉入金額", ["to_amount", "to amount"]),
    ("payee", "對象", ["payee", "商家", "店家", "摘要", "交易對象", "交易摘要", "交易說明"]),
    ("note", "備註", ["note", "memo", "說明", "附註", "存摺備註", "轉帳留言", "交易備註", "註記"]),
    ("tags", "標籤", ["tags", "tag"]),
]

BANK_AMOUNT_COLUMNS: list[tuple[str, str, list[str]]] = [
    (
        "withdrawal",
        "支出金額",
        ["支出", "提款", "提款金額", "提出", "提", "扣款金額", "轉出金額", "支出(元)", "支出（元）", "withdrawal", "debit"],
    ),
    (
        "deposit",
        "存入金額",
        ["存入", "存款", "存款金額", "存", "轉入金額", "轉入／匯款金額", "轉入/匯款金額", "存入(元)", "存入（元）", "deposit", "credit"],
    ),
]

IGNORED_HEADERS = [
    "餘額", "帳戶餘額", "交易後餘額", "結餘", "交易時間", "時間", "支票號碼", "票據號碼",
    "交易序號", "序號", "交易機台", "交易通路", "通路", "交易行", "幣別",
]  # fmt: skip


@dataclass(frozen=True)
class BankFormat:
    id: str
    name: str
    signature: tuple[str, ...]
    verified: bool
    note: str


BANK_FORMATS = [
    BankFormat(
        "ctbc",
        "中國信託",
        ("扣款金額", "轉入／匯款金額|轉入/匯款金額"),
        False,
        "欄名取自公開資料（企業網銀），尚未以個人網銀的實際匯出檔驗證",
    ),
    BankFormat("esun", "玉山銀行", ("提", "存"), False, "欄名取自第三方軟體的欄位對照，尚未以實際匯出檔驗證；玉山的 XML 格式尚未支援"),
]

IMPORT_MAX_BYTES = 5 * 1024 * 1024
IMPORT_MAX_ROWS = 10_000
BACKUP_MAX_BYTES = 20 * 1024 * 1024

BACKUP_FORMAT = "pft-backup"
BACKUP_VERSION = 1
