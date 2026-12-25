/**
 * 匯入匯出格式規格（單一來源）：匯入匯出頁的說明表格、範本檔、mock 後端的欄位對應都由此產生。
 * 完整說明見 docs/data-format.md。
 */
import { toCsv } from '@/lib/csv'

export type TxCsvKey = 'date' | 'type' | 'amount' | 'account' | 'category' | 'to_account' | 'to_amount' | 'payee' | 'note' | 'tags'
/** 只在匯入時使用：銀行明細的支出 / 存入分兩欄 */
export type BankCsvKey = 'withdrawal' | 'deposit'

export interface CsvColumn {
  key: TxCsvKey
  /** 匯出與範本使用的標題 */
  header: string
  /** 匯入時也接受的標題（不分大小寫、忽略空白） */
  aliases: string[]
  required: boolean
  description: string
  example: string
}

export const TX_CSV_COLUMNS: CsvColumn[] = [
  {
    key: 'date',
    header: '日期',
    aliases: ['date', '交易日期', '交易日', '消費日期', '記帳日期'],
    required: true,
    description: 'YYYY-MM-DD、YYYY/M/D、YYYYMMDD，或民國年 115/11/19',
    example: '2026-11-19',
  },
  {
    key: 'type',
    header: '類型',
    aliases: ['type', '收支', '收支類型'],
    required: false,
    description: '支出、收入、轉帳（或 expense / income / transfer）。留空時依金額正負判斷：負數為支出、正數為收入',
    example: '支出',
  },
  {
    key: 'amount',
    header: '金額',
    aliases: ['amount', '交易金額', '金額(元)', '金額（元）'],
    required: true,
    description: '最多兩位小數；可含千分位逗號、$ 或 NT$。有填類型時取絕對值。銀行明細可改用「支出金額」「存入金額」兩欄',
    example: '120',
  },
  {
    key: 'account',
    header: '帳戶',
    aliases: ['account', '帳戶名稱', '轉出帳戶'],
    required: true,
    description: '需與系統中的帳戶名稱完全相同（不會自動建立帳戶）。轉帳時為轉出帳戶。銀行明細沒有此欄時，在匯入選項選擇帳戶',
    example: '現金錢包',
  },
  {
    key: 'category',
    header: '分類',
    aliases: ['category', '類別', '收支分類'],
    required: false,
    description: '收入、支出必填，轉帳留空。子分類以「/」分隔，例如 餐飲/午餐；找不到時可選擇自動建立',
    example: '餐飲/午餐',
  },
  {
    key: 'to_account',
    header: '轉入帳戶',
    aliases: ['to_account', 'to account'],
    required: false,
    description: '轉帳必填',
    example: '',
  },
  {
    key: 'to_amount',
    header: '轉入金額',
    aliases: ['to_amount', 'to amount'],
    required: false,
    description: '跨幣別轉帳必填：轉入帳戶幣別的實際入帳金額；同幣別留空',
    example: '',
  },
  {
    key: 'payee',
    header: '對象',
    aliases: ['payee', '商家', '店家', '摘要', '交易對象', '交易摘要', '交易說明'],
    required: false,
    description: '商家、付款人或收款人',
    example: '便當店',
  },
  {
    key: 'note',
    header: '備註',
    aliases: ['note', 'memo', '說明', '附註', '存摺備註', '轉帳留言', '交易備註', '註記'],
    required: false,
    description: '任意文字。銀行明細有多個備註欄（例如存摺備註、轉帳留言）時會合併',
    example: '',
  },
  {
    key: 'tags',
    header: '標籤',
    aliases: ['tags', 'tag'],
    required: false,
    description: '多個標籤以逗號或「、」分隔（含逗號時整格需加雙引號，Excel 會自動處理）',
    example: '',
  },
]

/** 銀行明細常見的「支出 / 存入」分欄（只用於匯入；匯出與範本仍用單一「金額」欄） */
export const BANK_AMOUNT_COLUMNS: { key: BankCsvKey; header: string; aliases: string[]; description: string }[] = [
  {
    key: 'withdrawal',
    header: '支出金額',
    aliases: ['支出', '提款', '提款金額', '提出', '提', '扣款金額', '轉出金額', '支出(元)', '支出（元）', 'withdrawal', 'debit'],
    description: '提款、扣款、轉出的金額（正數），該列視為支出',
  },
  {
    key: 'deposit',
    header: '存入金額',
    aliases: ['存入', '存款', '存款金額', '存', '轉入金額', '轉入／匯款金額', '轉入/匯款金額', '存入(元)', '存入（元）', 'deposit', 'credit'],
    description: '存入、轉入、匯入的金額（正數），該列視為收入',
  },
]

/** 銀行明細中匯入時忽略、不提示的欄位 */
export const IGNORED_HEADERS = ['餘額', '帳戶餘額', '交易後餘額', '結餘', '交易時間', '時間', '支票號碼', '票據號碼', '交易序號', '序號', '交易機台', '交易通路', '通路', '交易行', '幣別']

/**
 * 銀行匯出檔辨識（依標題列的欄名）。只影響畫面上顯示的「已辨識」；實際解析一律依欄名對應。
 * verified=false：欄名來自公開資料，尚未以該銀行個人網銀的實際匯出檔驗證（見 doc/todo 分支的 TODO.md）。
 */
export interface BankFormat {
  id: string
  name: string
  /** 每一項都要出現在標題列；「|」分隔的是可互換的寫法 */
  signature: string[]
  verified: boolean
  note: string
}

export const BANK_FORMATS: BankFormat[] = [
  {
    id: 'ctbc',
    name: '中國信託',
    signature: ['扣款金額', '轉入／匯款金額|轉入/匯款金額'],
    verified: false,
    note: '欄名取自公開資料（企業網銀），尚未以個人網銀的實際匯出檔驗證',
  },
  {
    id: 'esun',
    name: '玉山銀行',
    signature: ['提', '存'],
    verified: false,
    note: '欄名取自第三方軟體的欄位對照，尚未以實際匯出檔驗證；玉山的 XML 格式尚未支援',
  },
]

/** 範本檔的示範資料（帳戶、分類名稱對應 mock 範例資料） */
export const TX_CSV_TEMPLATE_ROWS: string[][] = [
  ['2026-11-19', '支出', '120', '現金錢包', '餐飲/午餐', '', '', '便當店', '', ''],
  ['2026-11-05', '收入', '68000', '台新 薪轉戶', '薪資', '', '', '公司', '11 月薪資', ''],
  ['2026-11-15', '轉帳', '21373', '台新 薪轉戶', '', '國泰 CUBE 卡', '', '', '繳信用卡費', ''],
  ['2026-11-20', '轉帳', '32150', '台新 薪轉戶', '', '台新 美元帳戶', '1000', '', '換匯', ''],
  ['2026/11/18', '', '-390', '國泰 CUBE 卡', '娛樂/訂閱', '', '', 'Netflix', '類型留空，依負數判斷為支出', '訂閱、影音'],
]

/** 收支 CSV 範本（UTF-8 含 BOM，Excel 可直接開啟） */
export const buildTransactionTemplate = () => toCsv([TX_CSV_COLUMNS.map((c) => c.header), ...TX_CSV_TEMPLATE_ROWS], { bom: true })

/** 匯入限制 */
export const IMPORT_LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 10_000 }
/** 還原備份的檔案大小上限（前端先擋，避免大檔 JSON.parse 卡住頁面；M2 後端與 nginx 的 client_max_body_size 要一致） */
export const BACKUP_MAX_BYTES = 20 * 1024 * 1024

export const BACKUP_FORMAT = 'pft-backup'
export const BACKUP_VERSION = 1
