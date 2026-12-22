/**
 * Mock API：VITE_API_MOCK=true 時取代 fetch，不需後端即可開發。
 * 端點與回應格式依 CLAUDE.md §7；真實後端（FastAPI）需維持相同格式。
 *
 * 權限模擬（CLAUDE.md §5.1）：
 * - /auth/login 以外都需要登入；停用的會員視同未登入
 * - 帳本內的資源都在 /ledgers/{ledger_id}/… 底下：不是成員 → 404（不透露帳本是否存在），角色不足 → 403
 * - 帳本角色：owner（全部）> editor（記帳、匯入）> viewer（只能看、匯出）
 * - 全域 admin 只能管理會員帳號（/admin/users），看不到別人的帳本
 */
import type { Transport } from '../client'
import { createDb, type AccountRecord, type CategoryRecord, type LedgerRole, type TransactionRecord } from './db'
import { exportBackup, exportTransactionsCsv, ImportError, importTransactionsCsv, restoreBackup } from './data-io'
import { fromUnits } from './decimal'
import { accountBalances, dashboardSummary, flowSummary, transactionCounts } from './finance'
import { registerLedgerRoutes, ROLE_RANK, type LedgerContext } from './ledgers'
import { queryTransactions } from './query'
import { MockRouter, error, json, text, type MockRequest, type MockResult } from './router'
import { invalid, now, validateAccount, validateCategory, validateTransaction, type Body } from './validate'

const TOKEN_PREFIX = 'mock-token:'

function paginate<T>(rows: T[], query: URLSearchParams, extra: Body = {}) {
  const page = Math.max(1, Math.floor(Number(query.get('page'))) || 1)
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.get('page_size'))) || 20))
  return json({ items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, page_size: pageSize, ...extra })
}

export interface MockOptions {
  latencyMs?: number
  db?: ReturnType<typeof createDb>
  /** 只為相容模板的訪客模式；財務資料一律需要登入 */
  publicRead?: boolean
  /** 是否開放 POST /auth/register（預設關閉，由 admin 建立帳號） */
  allowRegistration?: boolean
}

export function createMockTransport({ latencyMs = 300, db = createDb(), publicRead = false, allowRegistration = false }: MockOptions = {}): Transport {
  const router = new MockRouter()

  const currentUser = (headers: Headers) => {
    const auth = headers.get('Authorization') ?? ''
    const username = auth.startsWith(`Bearer ${TOKEN_PREFIX}`) ? auth.slice(`Bearer ${TOKEN_PREFIX}`.length) : ''
    return db.users.find((u) => u.username === username && u.is_active)
  }
  const tokenFor = (username: string) => TOKEN_PREFIX + username

  /** 帳本內的端點：檢查成員資格與角色後才執行 handler */
  const scoped =
    (min: LedgerRole, handler: (ctx: LedgerContext) => MockResult | Promise<MockResult>) =>
    (req: MockRequest): MockResult | Promise<MockResult> => {
      const user = currentUser(req.headers)
      if (!user) return error(401, '未登入或登入已過期')
      const ledger = db.ledgers.find((l) => l.id === req.params.lid)
      const member = ledger && db.members.find((m) => m.ledger_id === ledger.id && m.user_id === user.id)
      if (!ledger || !member) return error(404, '找不到帳本')
      if (ROLE_RANK[member.role] < ROLE_RANK[min])
        return error(403, min === 'owner' ? '只有帳本擁有者可以執行這個操作' : '檢視者無法修改資料')
      return handler({ ...req, user, ledger, member, book: db.books[ledger.id] })
    }
  const L = (method: string, path: string, min: LedgerRole, handler: (ctx: LedgerContext) => MockResult | Promise<MockResult>) =>
    router.on(method, `/ledgers/:lid${path}`, scoped(min, handler))

  // ── 會員、帳本、成員、邀請、會員管理 ──
  registerLedgerRoutes(router, { db, currentUser, scoped, tokenFor, allowRegistration })

  // ── accounts ──
  const accountOut = (book: LedgerContext['book'], a: AccountRecord, balances = accountBalances(book, a.id), counts = transactionCounts(book, 'account')) => ({
    ...a,
    balance: fromUnits(balances.get(a.id) ?? 0),
    transaction_count: counts.get(a.id) ?? 0,
  })
  L('GET', '/accounts', 'viewer', ({ book, query }) => {
    const balances = accountBalances(book)
    const counts = transactionCounts(book, 'account')
    const rows = book.accounts.filter((a) => query.get('include_archived') === 'true' || !a.is_archived)
    return json({ items: rows.map((a) => accountOut(book, a, balances, counts)), total: rows.length })
  })
  L('GET', '/accounts/:id', 'viewer', ({ book, params }) => {
    const a = book.accounts.find((x) => x.id === params.id)
    return a ? json(accountOut(book, a)) : error(404, '找不到帳戶')
  })
  L('POST', '/accounts', 'editor', ({ book, body }) => {
    const r = validateAccount(book, (body ?? {}) as Body)
    if (r.errors) return invalid(r.errors)
    const a: AccountRecord = { ...r.value, id: `acc_${String(++book.seq.account).padStart(4, '0')}`, created_at: now(), updated_at: now() }
    book.accounts.push(a)
    return json(accountOut(book, a), 201)
  })
  L('PATCH', '/accounts/:id', 'editor', ({ book, params, body }) => {
    const i = book.accounts.findIndex((x) => x.id === params.id)
    if (i < 0) return error(404, '找不到帳戶')
    const r = validateAccount(book, { ...book.accounts[i], ...(body as Body) }, book.accounts[i])
    if (r.errors) return invalid(r.errors)
    book.accounts[i] = { ...book.accounts[i], ...r.value, updated_at: now() }
    return json(accountOut(book, book.accounts[i]))
  })
  L('DELETE', '/accounts/:id', 'editor', ({ book, params }) => {
    if (!book.accounts.some((x) => x.id === params.id)) return error(404, '找不到帳戶')
    const used = transactionCounts(book, 'account').get(params.id) ?? 0
    if (used) return error(409, `此帳戶已有 ${used} 筆收支，無法刪除；可改為封存`)
    book.accounts = book.accounts.filter((x) => x.id !== params.id)
    return undefined
  })

  // ── categories ──
  const categoryOut = (book: LedgerContext['book'], c: CategoryRecord, counts = transactionCounts(book, 'category')) => ({
    ...c,
    transaction_count: counts.get(c.id) ?? 0,
  })
  L('GET', '/categories', 'viewer', ({ book, query }) => {
    const kind = query.get('kind')
    const counts = transactionCounts(book, 'category')
    const rows = book.categories
      .filter((c) => !kind || c.kind === kind)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((c) => categoryOut(book, c, counts))
    return json({ items: rows, total: rows.length })
  })
  L('POST', '/categories', 'editor', ({ book, body }) => {
    const r = validateCategory(book, (body ?? {}) as Body)
    if (r.errors) return invalid(r.errors)
    const siblings = book.categories.filter((c) => c.kind === r.value.kind && c.parent_id === r.value.parent_id)
    const c: CategoryRecord = {
      ...r.value,
      id: `cat_${String(++book.seq.category).padStart(4, '0')}`,
      sort_order: Math.max(-1, ...siblings.map((s) => s.sort_order)) + 1,
      created_at: now(),
      updated_at: now(),
    }
    book.categories.push(c)
    return json(categoryOut(book, c), 201)
  })
  L('PATCH', '/categories/:id', 'editor', ({ book, params, body }) => {
    const i = book.categories.findIndex((x) => x.id === params.id)
    if (i < 0) return error(404, '找不到分類')
    const r = validateCategory(book, { ...book.categories[i], ...(body as Body) }, book.categories[i])
    if (r.errors) return invalid(r.errors)
    book.categories[i] = { ...book.categories[i], ...r.value, updated_at: now() }
    return json(categoryOut(book, book.categories[i]))
  })
  L('DELETE', '/categories/:id', 'editor', ({ book, params }) => {
    if (!book.categories.some((x) => x.id === params.id)) return error(404, '找不到分類')
    if (book.categories.some((c) => c.parent_id === params.id)) return error(409, '請先刪除或移動子分類')
    const used = transactionCounts(book, 'category').get(params.id) ?? 0
    if (used) return error(409, `此分類已有 ${used} 筆收支，無法刪除`)
    book.categories = book.categories.filter((x) => x.id !== params.id)
    return undefined
  })

  // ── transactions（q / type / account_id / category_id / date_from / date_to / sort / order / page / page_size）──
  L('GET', '/transactions', 'viewer', ({ book, query }) => {
    const rows = queryTransactions(book, query)
    return paginate(rows, query, { summary: flowSummary(book, rows) })
  })
  L('GET', '/transactions/:id', 'viewer', ({ book, params }) => {
    const t = book.transactions.find((x) => x.id === params.id)
    return t ? json(t) : error(404, '找不到收支紀錄')
  })
  L('POST', '/transactions', 'editor', ({ book, body, user }) => {
    const r = validateTransaction(book, (body ?? {}) as Body)
    if (r.errors) return invalid(r.errors)
    const t: TransactionRecord = {
      ...r.value,
      id: `tx_${String(++book.seq.transaction).padStart(6, '0')}`,
      created_by: user.id,
      updated_by: user.id,
      created_at: now(),
      updated_at: now(),
    }
    book.transactions.push(t)
    return json(t, 201)
  })
  L('PATCH', '/transactions/:id', 'editor', ({ book, params, body, user }) => {
    const i = book.transactions.findIndex((x) => x.id === params.id)
    if (i < 0) return error(404, '找不到收支紀錄')
    const r = validateTransaction(book, { ...book.transactions[i], ...(body as Body) }, book.transactions[i])
    if (r.errors) return invalid(r.errors)
    book.transactions[i] = { ...book.transactions[i], ...r.value, updated_by: user.id, updated_at: now() }
    return json(book.transactions[i])
  })
  L('DELETE', '/transactions/:id', 'editor', ({ book, params }) => {
    if (!book.transactions.some((x) => x.id === params.id)) return error(404, '找不到收支紀錄')
    book.transactions = book.transactions.filter((x) => x.id !== params.id)
    return undefined
  })
  L('POST', '/transactions/bulk-delete', 'editor', ({ book, body }) => {
    const ids = new Set(((body ?? {}) as { ids?: string[] }).ids ?? [])
    const before = book.transactions.length
    book.transactions = book.transactions.filter((x) => !ids.has(x.id))
    return json({ deleted: before - book.transactions.length })
  })

  // ── 匯入匯出（格式見 docs/data-format.md）：以帳本為單位 ──
  L('GET', '/export/transactions', 'viewer', ({ book, query }) =>
    text(exportTransactionsCsv(book, queryTransactions(book, query)), 'text/csv; charset=utf-8'),
  )
  L('GET', '/export/backup', 'viewer', ({ book, ledger }) => json({ ...exportBackup(book), ledger_name: ledger.name }))
  L('POST', '/import/transactions', 'editor', ({ book, body, user }) => {
    const b = (body ?? {}) as Body
    if (typeof b.content !== 'string') return error(422, '請提供 CSV 內容（content）')
    try {
      return json(
        importTransactionsCsv(book, b.content, {
          dryRun: b.dry_run !== false,
          skipDuplicates: b.skip_duplicates !== false,
          createCategories: b.create_categories !== false,
          defaultAccountId: (b.default_account_id as string) || null,
          defaultExpenseCategoryId: (b.default_expense_category_id as string) || null,
          defaultIncomeCategoryId: (b.default_income_category_id as string) || null,
          userId: user.id,
        }),
      )
    } catch (e) {
      if (e instanceof ImportError) return error(422, e.message)
      throw e
    }
  })
  // 還原會取代整個帳本，限擁有者
  L('POST', '/import/backup', 'owner', ({ book, body, ledger }) => {
    const b = (body ?? {}) as Body
    const memberIds = new Set(db.members.filter((m) => m.ledger_id === ledger.id).map((m) => m.user_id))
    try {
      return json(restoreBackup(book, b.backup, { dryRun: b.dry_run !== false, memberIds }))
    } catch (e) {
      if (e instanceof ImportError) return error(422, e.message)
      throw e
    }
  })

  // ── dashboard ──
  L('GET', '/dashboard/summary', 'viewer', ({ book, query }) => {
    const month = query.get('month') ?? undefined
    if (month && !/^\d{4}-\d{2}$/.test(month)) return error(422, 'month 格式需為 YYYY-MM')
    return json(dashboardSummary(book, month))
  })

  return async (input, init) => {
    const url = new URL(input, 'http://mock.local')
    const path = url.pathname.replace(/^.*?\/api\/v\d+/, '') || '/'
    const headers = new Headers(init.headers)
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined

    await new Promise<void>((resolve, reject) => {
      const signal = init.signal
      if (signal?.aborted) return reject(signal.reason)
      const onAbort = () => (clearTimeout(t), reject(signal!.reason))
      const t = setTimeout(() => (signal?.removeEventListener('abort', onAbort), resolve()), latencyMs)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    // 登入、註冊以外都需登入
    const method = (init.method ?? 'GET').toUpperCase()
    const isPublic = path === '/auth/login' || path === '/auth/register' || (publicRead && method === 'GET')
    if (!isPublic && !currentUser(headers)) {
      return new Response(JSON.stringify({ detail: '未登入或登入已過期' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }
    const res = await router.handle(method, path, url.searchParams, body, headers)
    const status = res?.status ?? 200
    if (res?.contentType) return new Response(String(res.body ?? ''), { status, headers: { 'content-type': res.contentType } })
    return new Response(status === 204 || res?.body === undefined ? null : JSON.stringify(res.body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
}

export { ROLE_RANK }
