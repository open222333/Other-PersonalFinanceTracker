/**
 * Mock 後端的匯入匯出（格式見 docs/data-format.md 與 features/data/format.ts）。
 * 真實後端（M2）需實作相同的端點、驗證規則與回應格式。
 *
 * 匯入一律先在資料副本上執行：dry_run 只回傳預覽；正式匯入成功後才一次替換，不會留下一半的資料。
 */
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BANK_AMOUNT_COLUMNS,
  BANK_FORMATS,
  IGNORED_HEADERS,
  IMPORT_LIMITS,
  TX_CSV_COLUMNS,
  type BankCsvKey,
  type BankFormat,
  type TxCsvKey,
} from '@/features/data/format'
import { guardFormula, parseCsv, toCsv, unguardFormula } from '@/lib/csv'

import { type AccountRecord, type CategoryRecord, type LedgerData, type TransactionRecord, type TxType } from './db'
import { now, str, validateAccount, validateCategory, validateTransaction, type Body } from './validate'

const TYPE_LABEL: Record<TxType, string> = { expense: '支出', income: '收入', transfer: '轉帳' }
const TYPE_ALIASES: Record<string, TxType> = {
  支出: 'expense',
  expense: 'expense',
  收入: 'income',
  income: 'income',
  轉帳: 'transfer',
  transfer: 'transfer',
}

export class ImportError extends Error {}

// ── 共用 ──

export function categoryPathName(db: LedgerData, id: string | null): string {
  if (!id) return ''
  const c = db.categories.find((x) => x.id === id)
  if (!c) return ''
  const parent = c.parent_id ? db.categories.find((x) => x.id === c.parent_id) : undefined
  return parent ? `${parent.name}/${c.name}` : c.name
}

/** 日期：YYYY-MM-DD、YYYY/M/D、YYYY.M.D、YYYYMMDD、民國年 115/11/19 → YYYY-MM-DD */
export function parseDate(raw: string): string | null {
  const s = raw.trim()
  const m = /^(\d{3,4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (!m) return null
  const y = Number(m[1]) + (m[1].length === 3 ? 1911 : 0)
  const mo = Number(m[2])
  const d = Number(m[3])
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** 金額：去掉千分位、貨幣符號、空白；(120) 視為 -120。回傳字串（可能為負）或 null */
export function parseAmount(raw: string): string | null {
  let s = raw.trim().replace(/[,\s]/g, '').replace(/^(NT\$|NTD|TWD|US\$|\$)/i, '').replace(/元$/, '')
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  if (s.startsWith('-')) {
    negative = !negative
    s = s.slice(1)
  } else if (s.startsWith('+')) s = s.slice(1)
  s = s.replace(/^(NT\$|NTD|TWD|US\$|\$)/i, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  return `${negative ? '-' : ''}${s}`
}

const normHeader = (s: string) => s.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, ' ')

// ── 匯出 ──

export function exportTransactionsCsv(db: LedgerData, rows: TransactionRecord[]): string {
  const accName = new Map(db.accounts.map((a) => [a.id, a.name]))
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at))
  const text = (s: string) => guardFormula(s)
  return toCsv(
    [
      TX_CSV_COLUMNS.map((c) => c.header),
      ...sorted.map((t) => [
        t.date,
        TYPE_LABEL[t.type],
        t.amount,
        text(accName.get(t.account_id) ?? ''),
        text(categoryPathName(db, t.category_id)),
        text(t.to_account_id ? (accName.get(t.to_account_id) ?? '') : ''),
        t.to_amount ?? '',
        text(t.payee),
        text(t.note),
        text(t.tags.join('、')),
      ]),
    ],
    { bom: true },
  )
}

export function exportBackup(db: LedgerData) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: now(),
    base_currency: db.base_currency,
    counts: { accounts: db.accounts.length, categories: db.categories.length, transactions: db.transactions.length },
    accounts: db.accounts,
    categories: db.categories,
    transactions: db.transactions,
  }
}

// ── 匯入收支 CSV（含銀行明細）──

export interface ImportOptions {
  dryRun: boolean
  skipDuplicates: boolean
  createCategories: boolean
  /** 檔案沒有「帳戶」欄（或該列空白）時使用的帳戶 */
  defaultAccountId?: string | null
  /** 收入 / 支出列沒有分類時使用的分類 */
  defaultExpenseCategoryId?: string | null
  defaultIncomeCategoryId?: string | null
  /** 匯入者（記帳人） */
  userId?: string | null
}

export interface ImportRowResult {
  /** 檔案中的列號（第 1 列起算） */
  row: number
  status: 'ok' | 'duplicate' | 'error'
  messages: string[]
  data?: { date: string; type: TxType; amount: string; currency: string; account: string; category: string; to_account: string; payee: string }
}

const dupKey = (t: Pick<TransactionRecord, 'date' | 'type' | 'account_id' | 'amount' | 'to_account_id' | 'payee'>) =>
  [t.date, t.type, t.account_id, t.amount, t.to_account_id ?? '', t.payee].join('|')

const nextId = (prefix: string, n: number, len: number) => `${prefix}_${String(n).padStart(len, '0')}`

type ImportKey = TxCsvKey | BankCsvKey
const ALL_COLUMNS: { key: ImportKey; header: string; aliases: string[] }[] = [...TX_CSV_COLUMNS, ...BANK_AMOUNT_COLUMNS]
const IGNORED = new Set(IGNORED_HEADERS.map(normHeader))
/** 找標題列時最多往下看幾列（銀行檔開頭常有帳號、查詢期間等說明） */
const HEADER_SCAN_ROWS = 30

function mapHeaders(cells: string[]) {
  const index = new Map<ImportKey, number[]>()
  const unknown: string[] = []
  const duplicated: string[] = []
  cells.forEach((cell, i) => {
    const h = normHeader(cell)
    if (!h) return
    const col = ALL_COLUMNS.find((c) => normHeader(c.header) === h || c.aliases.some((a) => normHeader(a) === h))
    if (!col) {
      if (!IGNORED.has(h)) unknown.push(cell.trim())
      return
    }
    const list = index.get(col.key) ?? []
    if (list.length && col.key !== 'note') duplicated.push(col.header)
    else index.set(col.key, [...list, i])
  })
  const usable = index.has('date') && (index.has('amount') || index.has('withdrawal') || index.has('deposit'))
  return { index, unknown, duplicated, usable }
}

export function detectBankFormat(headerCells: string[]): BankFormat | null {
  const headers = new Set(headerCells.map(normHeader))
  return BANK_FORMATS.find((f) => f.signature.every((alt) => alt.split('|').some((h) => headers.has(normHeader(h))))) ?? null
}

export function importTransactionsCsv(db: LedgerData, content: string, opts: ImportOptions) {
  if (new Blob([content]).size > IMPORT_LIMITS.maxBytes) throw new ImportError(`檔案超過 ${IMPORT_LIMITS.maxBytes / 1024 / 1024} MB`)
  const table = parseCsv(content)
  const isBlank = (r: string[]) => r.every((c) => c.trim() === '')

  // 標題列：第一個含「日期」與「金額」（或「支出 / 存入」）的列
  let headerAt = -1
  let mapped: ReturnType<typeof mapHeaders> | undefined
  for (let i = 0; i < Math.min(table.length, HEADER_SCAN_ROWS); i++) {
    const m = mapHeaders(table[i])
    if (m.usable) {
      headerAt = i
      mapped = m
      break
    }
  }
  if (!mapped) {
    if (table.every(isBlank)) throw new ImportError('檔案是空的')
    throw new ImportError('找不到標題列：需要「日期」與「金額」（或「支出金額 / 存入金額」）欄位，可下載範本對照')
  }
  const { index } = mapped
  const dataRows = table.slice(headerAt + 1).map((cells, i) => ({ cells, row: headerAt + i + 2 })).filter((r) => !isBlank(r.cells))
  if (!dataRows.length) throw new ImportError('檔案沒有資料列')
  if (dataRows.length > IMPORT_LIMITS.maxRows) throw new ImportError(`一次最多匯入 ${IMPORT_LIMITS.maxRows.toLocaleString('zh-TW')} 筆`)

  const defaultAccount = opts.defaultAccountId ? db.accounts.find((a) => a.id === opts.defaultAccountId) : undefined
  if (opts.defaultAccountId && !defaultAccount) throw new ImportError('選擇的帳戶不存在')
  if (!index.has('account') && !defaultAccount) throw new ImportError('檔案沒有「帳戶」欄位：請在匯入選項選擇要匯入到哪個帳戶')

  const warnings: string[] = []
  if (headerAt > 0) warnings.push(`略過檔案開頭 ${headerAt} 列說明文字，第 ${headerAt + 1} 列為標題`)
  warnings.push(...mapped.unknown.map((h) => `忽略未知欄位「${h}」`))
  warnings.push(...mapped.duplicated.map((h) => `欄位「${h}」重複，只使用第一個`))
  const bank = detectBankFormat(table[headerAt])

  const work: LedgerData = structuredClone(db)
  const existing = new Set(db.transactions.map(dupKey))
  const createdCategories: string[] = []
  const rows: ImportRowResult[] = []
  let imported = 0
  const defaultCategory = (type: TxType) => {
    const id = type === 'expense' ? opts.defaultExpenseCategoryId : type === 'income' ? opts.defaultIncomeCategoryId : null
    return id ? work.categories.find((c) => c.id === id && c.kind === type) : undefined
  }

  for (const { cells, row } of dataRows) {
    const cell = (i: number) => unguardFormula((cells[i] ?? '').trim())
    const get = (k: ImportKey) => (index.has(k) ? cell(index.get(k)![0]) : '')
    const messages: string[] = []

    const date = parseDate(get('date'))
    if (!date) messages.push(get('date') ? `日期「${get('date')}」無法辨識` : '缺少日期')

    // 金額：單一「金額」欄（可帶正負號），或銀行明細的「支出 / 存入」兩欄
    let signed: string | null = null
    let amountShown = ''
    if (index.has('amount')) {
      const raw = get('amount')
      amountShown = raw
      signed = raw ? parseAmount(raw) : null
      if (signed === null) messages.push(raw ? `金額「${raw}」格式不正確` : '缺少金額')
    } else {
      const parts: [string, string | null, string][] = (['withdrawal', 'deposit'] as const).map((k) => {
        const raw = get(k)
        return [raw, raw ? parseAmount(raw) : null, k]
      })
      const bad = parts.filter(([raw, v]) => raw && v === null)
      const filled = parts.filter(([, v]) => v !== null && Number(v) !== 0)
      if (bad.length) messages.push(...bad.map(([raw]) => `金額「${raw}」格式不正確`))
      else if (filled.length > 1) messages.push('支出與存入同時有金額')
      else if (!filled.length) messages.push('沒有金額（支出與存入都是空白）')
      else {
        const [raw, v, k] = filled[0]
        amountShown = raw
        signed = `${k === 'withdrawal' ? '-' : ''}${v!.replace(/^-/, '')}`
      }
    }
    const negative = !!signed?.startsWith('-')
    const amount = signed?.replace(/^-/, '') ?? ''
    if (signed !== null && Number(amount) === 0) messages.push('金額不可為 0')

    const typeRaw = get('type')
    let type: TxType | undefined = TYPE_ALIASES[typeRaw.toLowerCase()]
    if (typeRaw && !type) messages.push(`類型「${typeRaw}」需為 支出、收入 或 轉帳`)
    if (!typeRaw && signed !== null) type = negative ? 'expense' : 'income'

    const accountName = get('account') || defaultAccount?.name || ''
    const account = work.accounts.find((a) => a.name === accountName)
    if (!accountName) messages.push('缺少帳戶（請在匯入選項選擇帳戶）')
    else if (!account) messages.push(`找不到帳戶「${accountName}」，請先在「帳戶」頁建立`)

    let toAccount: AccountRecord | undefined
    let toAmount: string | null = null
    if (type === 'transfer') {
      const name = get('to_account')
      toAccount = work.accounts.find((a) => a.name === name)
      if (!name) messages.push('轉帳需填轉入帳戶')
      else if (!toAccount) messages.push(`找不到轉入帳戶「${name}」`)
      const raw = get('to_amount')
      if (raw) {
        toAmount = parseAmount(raw)?.replace(/^-/, '') ?? null
        if (toAmount === null) messages.push(`轉入金額「${raw}」格式不正確`)
      }
    }

    // 分類：「餐飲/午餐」或「餐飲 › 午餐」；空白時用匯入選項的預設分類
    const categoryPath = get('category')
    const parts = categoryPath
      .split(/\s*[/›>]\s*/)
      .map((p) => p.trim())
      .filter(Boolean)
    let category: CategoryRecord | undefined
    const toCreate: { name: string; parent: string | null }[] = []
    if (type && type !== 'transfer') {
      if (!parts.length) {
        category = defaultCategory(type)
        if (!category) messages.push('收入、支出需填分類（或在匯入選項設定預設分類）')
      } else if (parts.length > 2) messages.push(`分類「${categoryPath}」最多兩層`)
      else {
        const top = work.categories.find((c) => c.kind === type && !c.parent_id && c.name === parts[0])
        const child = parts[1] && top ? work.categories.find((c) => c.parent_id === top.id && c.name === parts[1]) : undefined
        category = parts[1] ? child : top
        if (!category) {
          if (!opts.createCategories) messages.push(`找不到${TYPE_LABEL[type]}分類「${parts.join('/')}」`)
          else {
            if (!top) toCreate.push({ name: parts[0], parent: null })
            if (parts[1]) toCreate.push({ name: parts[1], parent: parts[0] })
          }
        }
      }
    }

    const preview = {
      date: date ?? get('date'),
      type: type ?? 'expense',
      amount: signed === null ? amountShown : amount, // 格式錯誤時顯示原始輸入
      currency: account?.currency ?? work.base_currency, // 金額以帳戶幣別顯示
      account: accountName,
      category: category ? categoryPathName(work, category.id) : parts.join('/'),
      to_account: get('to_account'),
      payee: get('payee'),
    }
    if (messages.length) {
      rows.push({ row, status: 'error', messages, data: preview })
      continue
    }

    // 需要時自動建立分類
    for (const c of toCreate) {
      const parent = c.parent ? work.categories.find((x) => x.kind === type && !x.parent_id && x.name === c.parent) : undefined
      const r = validateCategory(work, { name: c.name, kind: type, parent_id: parent?.id ?? null })
      if (r.errors) {
        messages.push(...r.errors.map((e) => `分類：${e.msg}`))
        break
      }
      const siblings = work.categories.filter((x) => x.kind === r.value.kind && x.parent_id === r.value.parent_id)
      const created: CategoryRecord = {
        ...r.value,
        id: nextId('cat', ++work.seq.category, 4),
        sort_order: Math.max(-1, ...siblings.map((x) => x.sort_order)) + 1,
        created_at: now(),
        updated_at: now(),
      }
      work.categories.push(created)
      createdCategories.push(c.parent ? `${c.parent}/${c.name}` : c.name)
      category = created
    }

    // 多個備註欄（例如存摺備註、轉帳留言）合併
    const note = (index.get('note') ?? [])
      .map(cell)
      .filter(Boolean)
      .join(' / ')
    const body: Body = {
      date,
      type,
      account_id: account!.id,
      amount,
      category_id: category?.id ?? null,
      to_account_id: toAccount?.id ?? null,
      to_amount: toAmount,
      payee: get('payee'),
      note,
      tags: get('tags').split(/[,，、;；]/),
    }
    const v = validateTransaction(work, body)
    if (v.errors || messages.length) {
      rows.push({ row, status: 'error', messages: [...messages, ...(v.errors?.map((e) => e.msg) ?? [])], data: preview })
      continue
    }
    const duplicate = existing.has(dupKey(v.value))
    if (!(duplicate && opts.skipDuplicates)) {
      const at = now()
      const by = opts.userId ?? null
      work.transactions.push({ ...v.value, id: nextId('tx', ++work.seq.transaction, 6), created_by: by, updated_by: by, created_at: at, updated_at: at })
      imported++
    }
    rows.push({
      row,
      status: duplicate ? 'duplicate' : 'ok',
      messages: duplicate ? [opts.skipDuplicates ? '與現有收支重複，已略過' : '與現有收支重複，仍會匯入'] : [],
      data: { ...preview, amount: v.value.amount, category: categoryPathName(work, v.value.category_id) },
    })
  }

  if (!opts.dryRun) {
    db.categories = work.categories
    db.transactions = work.transactions
    db.seq = work.seq
  }
  return {
    dry_run: opts.dryRun,
    total: rows.length,
    imported,
    duplicates: rows.filter((r) => r.status === 'duplicate').length,
    errors: rows.filter((r) => r.status === 'error').length,
    created_categories: [...new Set(createdCategories)],
    warnings,
    header_row: headerAt + 1,
    detected_format: bank && { id: bank.id, name: bank.name, verified: bank.verified, note: bank.note },
    rows,
  }
}

// ── 還原備份 ──

const isObj = (v: unknown): v is Body => !!v && typeof v === 'object' && !Array.isArray(v)
const seqOf = (ids: string[]) => Math.max(0, ...ids.map((id) => Number(/(\d+)$/.exec(id)?.[1] ?? 0)))

export function restoreBackup(db: LedgerData, raw: unknown, { dryRun, memberIds }: { dryRun: boolean; memberIds?: Set<string> }) {
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new ImportError('不是本系統的備份檔（format 需為 pft-backup）')
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) throw new ImportError(`不支援的備份版本：${String(raw.version)}`)
  for (const key of ['accounts', 'categories', 'transactions'] as const) {
    if (!Array.isArray(raw[key])) throw new ImportError(`備份檔缺少 ${key}`)
  }
  const errors: string[] = []
  const fail = (where: string, msgs: string[]) => errors.length < 20 && errors.push(`${where}：${msgs.join('；')}`)
  const fresh: LedgerData = {
    ledger_id: db.ledger_id,
    base_currency: db.base_currency,
    accounts: [],
    categories: [],
    transactions: [],
    seq: { account: 0, category: 0, transaction: 0 },
  }
  const seen = new Set<string>()
  const idOf = (r: Body, where: string) => {
    const id = str(r.id)
    if (!id) fail(where, ['缺少 id'])
    else if (seen.has(id)) fail(where, [`id「${id}」重複`])
    else {
      seen.add(id)
      return id
    }
    return null
  }
  const stamp = (r: Body) => ({ created_at: str(r.created_at) || now(), updated_at: str(r.updated_at) || now() })

  const archived = new Set<string>()
  ;(raw.accounts as unknown[]).forEach((a, i) => {
    const where = `accounts[${i}]`
    if (!isObj(a)) return fail(where, ['格式錯誤'])
    const id = idOf(a, where)
    const v = validateAccount(fresh, { ...a, is_archived: false })
    if (v.errors) return fail(`帳戶「${str(a.name) || i}」`, v.errors.map((e) => e.msg))
    if (!id) return
    if (a.is_archived) archived.add(id)
    fresh.accounts.push({ ...v.value, id, ...stamp(a) })
  })

  // 先放第一層分類，子分類才找得到上層
  const cats = (raw.categories as unknown[]).map((c, i) => ({ c, i })).sort((x, y) => Number(isObj(x.c) && !!x.c.parent_id) - Number(isObj(y.c) && !!y.c.parent_id))
  for (const { c, i } of cats) {
    const where = `categories[${i}]`
    if (!isObj(c)) {
      fail(where, ['格式錯誤'])
      continue
    }
    const id = idOf(c, where)
    const v = validateCategory(fresh, c)
    if (v.errors) {
      fail(`分類「${str(c.name) || i}」`, v.errors.map((e) => e.msg))
      continue
    }
    if (id) fresh.categories.push({ ...v.value, id, sort_order: typeof c.sort_order === 'number' ? c.sort_order : i, ...stamp(c) })
  }

  ;(raw.transactions as unknown[]).forEach((t, i) => {
    const where = `transactions[${i}]`
    if (!isObj(t)) return fail(where, ['格式錯誤'])
    const id = idOf(t, where)
    const v = validateTransaction(fresh, t)
    if (v.errors) return fail(`收支 ${str(t.date) || where}（${str(t.id) || i}）`, v.errors.map((e) => e.msg))
    // 記帳人只保留本帳本成員；其他（例如從別的系統來的備份）清為 null
    const by = (v: unknown) => (typeof v === 'string' && (memberIds?.has(v) ?? true) ? v : null)
    if (id) fresh.transactions.push({ ...v.value, id, created_by: by(t.created_by), updated_by: by(t.updated_by), ...stamp(t) })
  })

  if (errors.length) throw new ImportError(`備份檔有 ${errors.length >= 20 ? '20 個以上' : errors.length} 個錯誤：${errors.join('\n')}`)
  for (const a of fresh.accounts) a.is_archived = archived.has(a.id)
  fresh.seq = {
    account: seqOf(fresh.accounts.map((a) => a.id)),
    category: seqOf(fresh.categories.map((c) => c.id)),
    transaction: seqOf(fresh.transactions.map((t) => t.id)),
  }
  const counts = (d: LedgerData) => ({ accounts: d.accounts.length, categories: d.categories.length, transactions: d.transactions.length })
  const result = { dry_run: dryRun, exported_at: str(raw.exported_at) || null, backup: counts(fresh), current: counts(db) }
  if (!dryRun) {
    db.accounts = fresh.accounts
    db.categories = fresh.categories
    db.transactions = fresh.transactions
    db.seq = fresh.seq
  }
  return result
}

