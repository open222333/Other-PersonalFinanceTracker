/**
 * Mock 資料（記憶體內，重新整理即重置）。
 * 欄位對應 features/{accounts,categories,transactions,ledgers}/schema.ts 與 CLAUDE.md §5、§5.1。
 *
 * 結構：會員、帳本、成員、邀請是全域資料；每個帳本的帳戶 / 分類 / 收支放在自己的 book（books[帳本 id]），
 * 對應資料庫中帶 ledger_id 的資料表。範例收支以「今天」為基準產生，金額以固定亂數種子產生（每次相同）。
 */

export type AccountType = 'cash' | 'bank' | 'credit_card' | 'e_wallet' | 'brokerage' | 'loan'
export type CategoryKind = 'income' | 'expense'
export type TxType = 'income' | 'expense' | 'transfer'

export interface AccountRecord {
  id: string
  name: string
  type: AccountType
  currency: string
  opening_balance: string
  note: string
  is_archived: boolean
  created_at: string
  updated_at: string
}

export interface CategoryRecord {
  id: string
  name: string
  kind: CategoryKind
  parent_id: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

export interface TransactionRecord {
  id: string
  date: string
  type: TxType
  account_id: string
  amount: string
  category_id: string | null
  to_account_id: string | null
  to_amount: string | null
  payee: string
  note: string
  tags: string[]
  /** 記帳人（會員 id） */
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

export type GlobalRole = 'admin' | 'member'
export type LedgerRole = 'owner' | 'editor' | 'viewer'

export interface UserRecord {
  id: string
  username: string
  name: string
  email?: string
  role: GlobalRole
  password: string
  is_active: boolean
  created_at: string
}

export interface LedgerRecord {
  id: string
  name: string
  base_currency: string
  created_by: string
  created_at: string
  updated_at: string
}

export interface MemberRecord {
  ledger_id: string
  user_id: string
  role: LedgerRole
  joined_at: string
}

export interface InvitationRecord {
  id: string
  ledger_id: string
  invitee_user_id: string
  role: Exclude<LedgerRole, 'owner'>
  invited_by: string
  status: 'pending' | 'accepted' | 'declined' | 'revoked'
  created_at: string
  expires_at: string
}

/** 單一帳本的資料（帳戶、分類、收支）與各自的流水號 */
export interface LedgerData {
  ledger_id: string
  base_currency: string
  accounts: AccountRecord[]
  categories: CategoryRecord[]
  transactions: TransactionRecord[]
  seq: { account: number; category: number; transaction: number }
}

export const BASE_CURRENCY = 'TWD'

/** 固定匯率（1 單位外幣 = ? 新台幣）；其他本位幣以交叉匯率換算；M4 改為每日抓取的 fx_rates */
export const FX_TO_BASE: Record<string, number> = { TWD: 1, USD: 32, JPY: 0.21, EUR: 34.5, HKD: 4.1, CNY: 4.4 }

export const SEED_USERS: Omit<UserRecord, 'created_at'>[] = [
  { id: 'usr_0001', username: 'admin', name: '管理員', email: 'admin@example.com', role: 'admin', password: 'admin', is_active: true },
  { id: 'usr_0002', username: 'amy', name: 'Amy', email: 'amy@example.com', role: 'member', password: 'amy', is_active: true },
  { id: 'usr_0003', username: 'viewer', name: '檢視者', email: 'viewer@example.com', role: 'member', password: 'viewer', is_active: true },
]

const CATEGORY_TREE: [CategoryKind, string, string[]][] = [
  ['expense', '餐飲', ['早餐', '午餐', '晚餐', '飲料點心']],
  ['expense', '交通', ['大眾運輸', '加油', '停車']],
  ['expense', '居住', ['房租', '水電瓦斯', '網路電話']],
  ['expense', '購物', ['日用品', '服飾', '3C']],
  ['expense', '娛樂', ['訂閱', '電影', '旅遊']],
  ['expense', '醫療', []],
  ['expense', '保險', []],
  ['expense', '其他支出', []],
  ['income', '薪資', []],
  ['income', '獎金', []],
  ['income', '利息', []],
  ['income', '其他收入', []],
]

const ACCOUNTS: Pick<AccountRecord, 'name' | 'type' | 'currency' | 'opening_balance' | 'note'>[] = [
  { name: '台新 薪轉戶', type: 'bank', currency: 'TWD', opening_balance: '150000.00', note: '薪資入帳、房租扣款' },
  { name: '現金錢包', type: 'cash', currency: 'TWD', opening_balance: '3000.00', note: '' },
  { name: 'LINE Pay', type: 'e_wallet', currency: 'TWD', opening_balance: '800.00', note: '' },
  { name: '國泰 CUBE 卡', type: 'credit_card', currency: 'TWD', opening_balance: '0.00', note: '每月 15 日自動扣繳' },
  { name: '永豐 證券交割戶', type: 'brokerage', currency: 'TWD', opening_balance: '50000.00', note: '台股交割' },
  { name: '台新 美元帳戶', type: 'bank', currency: 'USD', opening_balance: '1500.00', note: '' },
  { name: '車貸', type: 'loan', currency: 'TWD', opening_balance: '-320000.00', note: '60 期，每月 20 日繳款' },
]

export const pad = (n: number, len = 2) => String(n).padStart(len, '0')
/** 本地日期 → YYYY-MM-DD */
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function seededRandom(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

/** 新帳本的預設分類 */
export function defaultCategories(createdAt: string) {
  const categories: CategoryRecord[] = []
  const catId = new Map<string, string>()
  let seq = 0
  CATEGORY_TREE.forEach(([kind, name, children], i) => {
    const id = `cat_${pad(++seq, 4)}`
    catId.set(name, id)
    categories.push({ id, name, kind, parent_id: null, sort_order: i, created_at: createdAt, updated_at: createdAt })
    children.forEach((child, j) => {
      const cid = `cat_${pad(++seq, 4)}`
      catId.set(child, cid)
      categories.push({ id: cid, name: child, kind, parent_id: id, sort_order: j, created_at: createdAt, updated_at: createdAt })
    })
  })
  return { categories, catId, seq }
}

/** 只有預設分類的新帳本 */
export function emptyBook(ledgerId: string, baseCurrency = BASE_CURRENCY, createdAt = new Date().toISOString()): LedgerData {
  const { categories, seq } = defaultCategories(createdAt)
  return {
    ledger_id: ledgerId,
    base_currency: baseCurrency,
    accounts: [],
    categories,
    transactions: [],
    seq: { account: 0, category: seq, transaction: 0 },
  }
}

/** 個人帳本範例：近 N 個月的日常收支 */
function seedPersonalBook({ ledgerId, userId, today, months }: { ledgerId: string; userId: string; today: Date; months: number }): LedgerData {
  const rand = seededRandom(42)
  const between = (min: number, max: number) => Math.round(min + rand() * (max - min))
  const start = new Date(today.getFullYear(), today.getMonth() - (months - 1), 1)
  const createdAt = `${ymd(start)}T00:00:00.000Z`

  // ── 分類 ──
  const { categories, catId, seq: catSeq } = defaultCategories(createdAt)

  // ── 帳戶 ──
  const accounts: AccountRecord[] = ACCOUNTS.map((a, i) => ({
    ...a,
    id: `acc_${pad(i + 1, 4)}`,
    is_archived: false,
    created_at: createdAt,
    updated_at: createdAt,
  }))
  const acc = (name: string) => accounts.find((a) => a.name === name)!.id
  const BANK = acc('台新 薪轉戶')
  const CASH = acc('現金錢包')
  const WALLET = acc('LINE Pay')
  const CARD = acc('國泰 CUBE 卡')
  const USD = acc('台新 美元帳戶')
  const LOAN = acc('車貸')

  // ── 收支 ──
  const transactions: TransactionRecord[] = []
  let txSeq = 0
  const money = (n: number) => n.toFixed(2)
  const add = (date: string, t: Partial<TransactionRecord> & Pick<TransactionRecord, 'type' | 'account_id' | 'amount'>) => {
    const at = `${date}T${pad(4 + (txSeq % 14))}:${pad(txSeq % 60)}:00.000Z`
    transactions.push({
      id: `tx_${pad(++txSeq, 6)}`,
      date,
      category_id: null,
      to_account_id: null,
      to_amount: null,
      payee: '',
      note: '',
      tags: [],
      created_by: userId,
      updated_by: userId,
      created_at: at,
      updated_at: at,
      ...t,
    })
  }
  const expense = (date: string, account_id: string, category: string, amount: number, payee = '', extra: Partial<TransactionRecord> = {}) =>
    add(date, { type: 'expense', account_id, category_id: catId.get(category)!, amount: money(amount), payee, ...extra })
  const income = (date: string, account_id: string, category: string, amount: number, payee = '', extra: Partial<TransactionRecord> = {}) =>
    add(date, { type: 'income', account_id, category_id: catId.get(category)!, amount: money(amount), payee, ...extra })
  const transfer = (date: string, from: string, to: string, amount: number, note: string, to_amount?: number) =>
    add(date, { type: 'transfer', account_id: from, to_account_id: to, amount: money(amount), to_amount: to_amount ? money(to_amount) : null, note })

  const cardByMonth = new Map<string, number>()
  const todayStr = ymd(today)
  for (let d = new Date(start); ymd(d) <= todayStr; d.setDate(d.getDate() + 1)) {
    const date = ymd(d)
    const day = d.getDate()
    const month = date.slice(0, 7)
    const weekday = d.getDay()
    const weekend = weekday === 0 || weekday === 6
    const card = (category: string, amount: number, payee: string, extra: Partial<TransactionRecord> = {}) => {
      cardByMonth.set(month, (cardByMonth.get(month) ?? 0) + amount)
      expense(date, CARD, category, amount, payee, extra)
    }

    // 固定收支
    if (day === 1) expense(date, BANK, '房租', 18000, '房東', { note: '月租' })
    if (day === 2) transfer(date, BANK, WALLET, 4000, 'LINE Pay 儲值')
    if (day === 3) expense(date, WALLET, '大眾運輸', 1200, 'TPASS 月票')
    if (day === 5) income(date, BANK, '薪資', 68000, '公司')
    if (day === 8) card('網路電話', 999, '中華電信')
    if (day === 10 || day === 24) transfer(date, BANK, CASH, 3000, 'ATM 提款')
    if (day === 12) expense(date, BANK, '水電瓦斯', between(900, 2200), '台電')
    if (day === 15) {
      const prev = ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)).slice(0, 7)
      const due = cardByMonth.get(prev)
      if (due) transfer(date, BANK, CARD, due, '繳信用卡費')
    }
    if (day === 18) {
      card('訂閱', 390, 'Netflix', { tags: ['訂閱'] })
      card('訂閱', 149, 'Spotify', { tags: ['訂閱'] })
    }
    if (day === 20) transfer(date, BANK, LOAN, 8500, '車貸月付')
    if (day === 25) income(date, USD, '利息', 3.75, '台新銀行', { note: '美元活存利息' })
    if (day === 28 && d.getMonth() % 3 === 0) expense(date, BANK, '保險', 3600, '國泰人壽', { note: '季繳保費' })
    if (day === 7 || day === 21) card('加油', between(1100, 1500), '中油')
    if (d.getMonth() === 0 && day === 20) income(date, BANK, '獎金', 136000, '公司', { note: '年終獎金' })
    if (Math.floor((d.getTime() - start.getTime()) / 86400000) === 40) {
      transfer(date, BANK, USD, 32150, '換匯：買入 1,000 美元', 1000)
    }

    // 日常消費
    if (rand() < 0.8) expense(date, CASH, '早餐', between(45, 120), '早餐店')
    if (!weekend && rand() < 0.9) expense(date, rand() < 0.5 ? CASH : WALLET, '午餐', between(90, 220), '便當店')
    if (rand() < 0.7) card('晚餐', between(120, 450), weekend ? '餐廳' : '小吃店')
    if (rand() < 0.35) expense(date, WALLET, '飲料點心', between(50, 90), '手搖飲')
    if (rand() < 0.12) card('日用品', between(150, 900), '全聯')
    if (rand() < 0.04) card('服飾', between(600, 2500), 'UNIQLO')
    if (rand() < 0.015) card('3C', between(1500, 12000), 'PChome')
    if (weekend && rand() < 0.1) card('電影', between(300, 700), '威秀影城', { tags: ['休閒'] })
    if (rand() < 0.02) expense(date, CASH, '醫療', between(150, 600), '診所')
    if (weekend && rand() < 0.05) expense(date, CASH, '停車', between(40, 200), '停車場')
  }

  return {
    ledger_id: ledgerId,
    base_currency: BASE_CURRENCY,
    accounts,
    categories,
    transactions,
    seq: { account: accounts.length, category: catSeq, transaction: txSeq },
  }
}

/** 共用帳本範例：兩位成員輪流記帳的家庭開銷（近 3 個月） */
function seedFamilyBook({ ledgerId, userIds, today }: { ledgerId: string; userIds: string[]; today: Date }): LedgerData {
  const rand = seededRandom(7)
  const between = (min: number, max: number) => Math.round(min + rand() * (max - min))
  const start = new Date(today.getFullYear(), today.getMonth() - 2, 1)
  const createdAt = `${ymd(start)}T00:00:00.000Z`
  const { categories, catId, seq: catSeq } = defaultCategories(createdAt)
  const accounts: AccountRecord[] = [
    { id: 'acc_0001', name: '家庭共同帳戶', type: 'bank', currency: 'TWD', opening_balance: '80000.00', note: '房租、水電從這裡扣', is_archived: false, created_at: createdAt, updated_at: createdAt },
    { id: 'acc_0002', name: '家用現金', type: 'cash', currency: 'TWD', opening_balance: '5000.00', note: '', is_archived: false, created_at: createdAt, updated_at: createdAt },
  ]
  const [BANK, CASH] = accounts.map((a) => a.id)
  const transactions: TransactionRecord[] = []
  let txSeq = 0
  const add = (date: string, by: string, t: Pick<TransactionRecord, 'type' | 'account_id' | 'amount'> & Partial<TransactionRecord>) => {
    const at = `${date}T${pad(8 + (txSeq % 10))}:${pad(txSeq % 60)}:00.000Z`
    transactions.push({
      id: `tx_${pad(++txSeq, 6)}`,
      date,
      category_id: null,
      to_account_id: null,
      to_amount: null,
      payee: '',
      note: '',
      tags: [],
      created_by: by,
      updated_by: by,
      created_at: at,
      updated_at: at,
      ...t,
    })
  }
  const todayStr = ymd(today)
  for (let d = new Date(start); ymd(d) <= todayStr; d.setDate(d.getDate() + 1)) {
    const date = ymd(d)
    const day = d.getDate()
    const by = userIds[day % userIds.length]
    const cat = (name: string) => catId.get(name)!
    if (day === 1) add(date, userIds[0], { type: 'expense', account_id: BANK, amount: '22000.00', category_id: cat('房租'), payee: '房東' })
    if (day === 5)
      userIds.forEach((u, i) => add(date, u, { type: 'income', account_id: BANK, amount: '30000.00', category_id: cat('其他收入'), payee: i === 0 ? 'Tom 存入' : 'Amy 存入', note: '每月家用' }))
    if (day === 6) add(date, userIds[0], { type: 'transfer', account_id: BANK, to_account_id: CASH, amount: '6000.00', note: '提領家用現金' })
    if (day === 12) add(date, by, { type: 'expense', account_id: BANK, amount: `${between(1200, 2600)}.00`, category_id: cat('水電瓦斯'), payee: '台電' })
    if (day === 3 || day === 17) add(date, by, { type: 'expense', account_id: CASH, amount: `${between(800, 2500)}.00`, category_id: cat('日用品'), payee: '全聯' })
    if ((d.getDay() === 0 || d.getDay() === 6) && rand() < 0.6)
      add(date, by, { type: 'expense', account_id: CASH, amount: `${between(600, 1500)}.00`, category_id: cat('晚餐'), payee: '家庭聚餐', tags: ['外食'] })
  }
  return {
    ledger_id: ledgerId,
    base_currency: BASE_CURRENCY,
    accounts,
    categories,
    transactions,
    seq: { account: accounts.length, category: catSeq, transaction: txSeq },
  }
}

export type MockDb = ReturnType<typeof createDb>

/**
 * 範例資料：
 * - admin：「我的帳本」（個人，近 6 個月收支）、「家庭共用」（擁有者）
 * - amy：「我的帳本」（空白）、「家庭共用」（編輯者）
 * - viewer：「我的帳本」（空白）、「家庭共用」（檢視者）
 */
export function createDb({ today = new Date(), months = 6 } = {}) {
  const createdAt = `${ymd(new Date(today.getFullYear(), today.getMonth() - (months - 1), 1))}T00:00:00.000Z`
  const users: UserRecord[] = SEED_USERS.map((u) => ({ ...u, created_at: createdAt }))
  const [admin, amy, viewer] = users
  const ledger = (id: string, name: string, owner: string): LedgerRecord => ({
    id,
    name,
    base_currency: BASE_CURRENCY,
    created_by: owner,
    created_at: createdAt,
    updated_at: createdAt,
  })
  const ledgers: LedgerRecord[] = [
    ledger('led_0001', '我的帳本', admin.id),
    ledger('led_0002', '家庭共用', admin.id),
    ledger('led_0003', '我的帳本', amy.id),
    ledger('led_0004', '我的帳本', viewer.id),
  ]
  // 被邀請加入「家庭共用」的成員晚一天加入，所以每個人預設進入自己的個人帳本
  const joinedLater = new Date(new Date(createdAt).getTime() + 86400000).toISOString()
  const member = (ledger_id: string, user_id: string, role: LedgerRole, joined_at = createdAt): MemberRecord => ({ ledger_id, user_id, role, joined_at })
  const members: MemberRecord[] = [
    member('led_0001', admin.id, 'owner'),
    member('led_0002', admin.id, 'owner'),
    member('led_0002', amy.id, 'editor', joinedLater),
    member('led_0002', viewer.id, 'viewer', joinedLater),
    member('led_0003', amy.id, 'owner'),
    member('led_0004', viewer.id, 'owner'),
  ]
  const books: Record<string, LedgerData> = {
    led_0001: seedPersonalBook({ ledgerId: 'led_0001', userId: admin.id, today, months }),
    led_0002: seedFamilyBook({ ledgerId: 'led_0002', userIds: [admin.id, amy.id], today }),
    led_0003: emptyBook('led_0003', BASE_CURRENCY, createdAt),
    led_0004: emptyBook('led_0004', BASE_CURRENCY, createdAt),
  }
  return {
    users,
    ledgers,
    members,
    invitations: [] as InvitationRecord[],
    books,
    seq: { user: users.length, ledger: ledgers.length, invitation: 0 },
  }
}
