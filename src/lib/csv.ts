/**
 * CSV 讀寫（RFC 4180）：支援引號、跳脫的雙引號、欄位內換行、CRLF。
 * 前端（範本產生）與 mock 後端（匯入匯出）共用；真實後端用 Python csv 模組。
 */
export const BOM = '\uFEFF'

export const stripBom = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s)

const DELIMITERS = [',', '\t', ';'] as const
/** 判斷分隔符號時最多看幾列（銀行檔開頭常有帳號、查詢期間等說明列） */
const DETECT_LINES = 30

/**
 * 判斷分隔符號（逗號 / Tab / 分號）：在前幾十列中，選「相同欄數（≥ 2）的列最多」的分隔符號。
 * 只看第一列會被銀行檔開頭的說明列誤導；只數出現次數會被 Tab 檔裡的千分位逗號誤導。
 */
export function detectDelimiter(text: string): string {
  const lines = text
    .split(/\r?\n/, DETECT_LINES * 2)
    .filter((l) => l.trim())
    .slice(0, DETECT_LINES)
  let best: { d: string; rows: number; fields: number } = { d: ',', rows: 0, fields: 0 }
  for (const d of DELIMITERS) {
    const freq = new Map<number, number>()
    for (const l of lines) {
      const n = l.split(d).length
      if (n > 1) freq.set(n, (freq.get(n) ?? 0) + 1)
    }
    for (const [fields, rows] of freq) {
      if (rows > best.rows || (rows === best.rows && fields > best.fields)) best = { d, rows, fields }
    }
  }
  return best.d
}

export function parseCsv(input: string, delimiter = detectDelimiter(stripBom(input))): string[][] {
  const text = stripBom(input)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

const needsQuote = /[",\r\n]|^\s|\s$/

export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[], { bom = false } = {}): string {
  const body = rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null || v === undefined ? '' : String(v)
          return needsQuote.test(s) ? `"${s.replace(/"/g, '""')}"` : s
        })
        .join(','),
    )
    .join('\r\n')
  return (bom ? BOM : '') + body + '\r\n'
}

/**
 * 防止 CSV 公式注入：以 = + - @ 開頭的文字欄位在 Excel 會被當成公式執行，前面加上單引號。
 * 匯入時以 unguardFormula() 去掉。只用於文字欄位（金額欄位不要套用）。
 */
export const guardFormula = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s)
export const unguardFormula = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s)
