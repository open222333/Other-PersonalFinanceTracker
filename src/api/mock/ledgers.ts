/**
 * Mock：會員、帳本、成員、邀請、會員管理（規格見 CLAUDE.md §5.1、§7）。
 * 帳本內的財務資料端點在 index.ts，透過 scoped() 檢查成員資格與角色。
 */
import {
  emptyBook,
  pad,
  type createDb,
  type InvitationRecord,
  type LedgerData,
  type LedgerRecord,
  type LedgerRole,
  type MemberRecord,
  type UserRecord,
} from './db'
import { error, json, type MockRequest, type MockResult, type MockRouter } from './router'
import { CURRENCIES, invalid, MAX_LEN, now, str, tooLong, type Body, type FieldErrors } from './validate'

type Db = ReturnType<typeof createDb>
type Handler = (req: MockRequest) => MockResult | Promise<MockResult>

export const ROLE_RANK: Record<LedgerRole, number> = { viewer: 0, editor: 1, owner: 2 }
const LEDGER_ROLES: LedgerRole[] = ['owner', 'editor', 'viewer']
const INVITE_ROLES = ['editor', 'viewer'] as const
const INVITE_DAYS = 7
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const MIN_PASSWORD = 8

export interface LedgerContext extends MockRequest {
  user: UserRecord
  ledger: LedgerRecord
  member: MemberRecord
  book: LedgerData
}

interface Deps {
  db: Db
  currentUser: (headers: Headers) => UserRecord | undefined
  scoped: (min: LedgerRole, handler: (ctx: LedgerContext) => MockResult | Promise<MockResult>) => Handler
  tokenFor: (username: string) => string
  allowRegistration: boolean
}

export const publicUser = ({ password: _password, ...u }: UserRecord) => u

export function registerLedgerRoutes(router: MockRouter, { db, currentUser, scoped, tokenFor, allowRegistration }: Deps) {
  const ledgerMembers = (ledgerId: string) => db.members.filter((m) => m.ledger_id === ledgerId)
  const owners = (ledgerId: string) => ledgerMembers(ledgerId).filter((m) => m.role === 'owner')
  const userById = (id: string) => db.users.find((u) => u.id === id)
  const isExpired = (inv: InvitationRecord) => inv.expires_at < now()
  const ledgerOut = (l: LedgerRecord, role: LedgerRole) => ({ ...l, role, member_count: ledgerMembers(l.id).length })
  const sameName = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

  /** 建立帳本（建立者為擁有者），附預設分類 */
  const createLedger = (name: string, baseCurrency: string, ownerId: string) => {
    const at = now()
    const ledger: LedgerRecord = { id: `led_${pad(++db.seq.ledger, 4)}`, name, base_currency: baseCurrency, created_by: ownerId, created_at: at, updated_at: at }
    db.ledgers.push(ledger)
    db.members.push({ ledger_id: ledger.id, user_id: ownerId, role: 'owner', joined_at: at })
    db.books[ledger.id] = emptyBook(ledger.id, baseCurrency, at)
    return ledger
  }

  const validateLedger = (b: Body, partial = false) => {
    const errors: FieldErrors = []
    const name = str(b.name)
    if (!partial || 'name' in b) {
      if (!name) errors.push({ field: 'name', msg: '請輸入帳本名稱' })
      else if (tooLong(name, MAX_LEN.ledgerName)) errors.push({ field: 'name', msg: `最多 ${MAX_LEN.ledgerName} 字` })
    }
    if ((!partial || 'base_currency' in b) && !CURRENCIES.includes(b.base_currency as string))
      errors.push({ field: 'base_currency', msg: '不支援的幣別' })
    return errors
  }

  /** 新會員：驗證帳號資料，建立會員與個人帳本 */
  const validateNewUser = (b: Body) => {
    const errors: FieldErrors = []
    const username = str(b.username)
    const email = str(b.email).toLowerCase()
    if (!USERNAME_RE.test(username)) errors.push({ field: 'username', msg: '帳號需為 3–32 個英數字、底線、點或減號' })
    else if (db.users.some((u) => sameName(u.username, username))) errors.push({ field: 'username', msg: '帳號已被使用' })
    if (email && !EMAIL_RE.test(email)) errors.push({ field: 'email', msg: 'Email 格式不正確' })
    else if (email && db.users.some((u) => sameName(u.email, email))) errors.push({ field: 'email', msg: 'Email 已被使用' })
    if (typeof b.password !== 'string' || b.password.length < MIN_PASSWORD) errors.push({ field: 'password', msg: `密碼至少 ${MIN_PASSWORD} 個字元` })
    if (tooLong(str(b.name), MAX_LEN.displayName)) errors.push({ field: 'name', msg: `最多 ${MAX_LEN.displayName} 字` })
    return { errors, username, email }
  }
  const createUser = (b: Body, role: UserRecord['role']) => {
    const { username, email } = validateNewUser(b)
    const user: UserRecord = {
      id: `usr_${pad(++db.seq.user, 4)}`,
      username,
      name: str(b.name) || username,
      email: email || undefined,
      role,
      password: b.password as string,
      is_active: true,
      created_at: now(),
    }
    db.users.push(user)
    createLedger('我的帳本', 'TWD', user.id)
    return user
  }

  // ── 驗證 ──
  router.on('POST', '/auth/login', ({ body }) => {
    const { username, password } = (body ?? {}) as Record<string, string>
    const user = db.users.find((u) => (sameName(u.username, username) || sameName(u.email, username)) && u.password === password)
    if (!user || !user.is_active) return error(401, '帳號或密碼錯誤')
    return json({ access_token: tokenFor(user.username), user: publicUser(user) })
  })
  router.on('POST', '/auth/register', ({ body }) => {
    if (!allowRegistration) return error(403, '目前未開放註冊，請聯絡管理員建立帳號')
    const b = (body ?? {}) as Body
    const v = validateNewUser(b)
    if (v.errors.length) return invalid(v.errors)
    const user = createUser(b, 'member')
    return json({ access_token: tokenFor(user.username), user: publicUser(user) }, 201)
  })
  router.on('GET', '/auth/me', ({ headers }) => {
    const user = currentUser(headers)
    return user ? json(publicUser(user)) : error(401, '未登入或登入已過期')
  })
  router.on('POST', '/auth/change-password', ({ headers, body }) => {
    const user = currentUser(headers)!
    const b = (body ?? {}) as Body
    const errors: FieldErrors = []
    if (b.current_password !== user.password) errors.push({ field: 'current_password', msg: '目前的密碼不正確' })
    if (typeof b.new_password !== 'string' || b.new_password.length < MIN_PASSWORD)
      errors.push({ field: 'new_password', msg: `新密碼至少 ${MIN_PASSWORD} 個字元` })
    else if (b.new_password === b.current_password) errors.push({ field: 'new_password', msg: '新密碼不可與目前的密碼相同' })
    if (errors.length) return invalid(errors)
    user.password = b.new_password as string
    // 真實後端會讓舊 token 失效並回傳新的 token（mock 的 token 不變）
    return json({ access_token: tokenFor(user.username), token_type: 'bearer' })
  })

  // ── 帳本 ──
  router.on('GET', '/ledgers', ({ headers }) => {
    const user = currentUser(headers)!
    const mine = db.members
      .filter((m) => m.user_id === user.id)
      .sort((a, b) => a.joined_at.localeCompare(b.joined_at) || a.ledger_id.localeCompare(b.ledger_id))
    const items = mine.map((m) => ledgerOut(db.ledgers.find((l) => l.id === m.ledger_id)!, m.role))
    return json({ items, total: items.length })
  })
  router.on('POST', '/ledgers', ({ headers, body }) => {
    const user = currentUser(headers)!
    const b: Body = { base_currency: 'TWD', ...((body ?? {}) as Body) }
    const errors = validateLedger(b)
    if (errors.length) return invalid(errors)
    return json(ledgerOut(createLedger(str(b.name), b.base_currency as string, user.id), 'owner'), 201)
  })
  router.on('GET', '/ledgers/:lid', scoped('viewer', ({ ledger, member }) => json(ledgerOut(ledger, member.role))))
  router.on(
    'PATCH',
    '/ledgers/:lid',
    scoped('owner', ({ ledger, member, book, body }) => {
      const b = (body ?? {}) as Body
      const errors = validateLedger(b, true)
      if (errors.length) return invalid(errors)
      if ('name' in b) ledger.name = str(b.name)
      if ('base_currency' in b) ledger.base_currency = book.base_currency = b.base_currency as string
      ledger.updated_at = now()
      return json(ledgerOut(ledger, member.role))
    }),
  )
  router.on(
    'DELETE',
    '/ledgers/:lid',
    scoped('owner', ({ ledger, body }) => {
      if (str(((body ?? {}) as Body).confirm_name) !== ledger.name)
        return invalid([{ field: 'confirm_name', msg: '請輸入完整的帳本名稱以確認刪除' }])
      db.ledgers = db.ledgers.filter((l) => l.id !== ledger.id)
      db.members = db.members.filter((m) => m.ledger_id !== ledger.id)
      db.invitations = db.invitations.filter((i) => i.ledger_id !== ledger.id)
      delete db.books[ledger.id]
      return undefined
    }),
  )
  router.on(
    'POST',
    '/ledgers/:lid/leave',
    scoped('viewer', ({ ledger, member }) => {
      if (member.role === 'owner' && owners(ledger.id).length === 1)
        return error(409, '你是唯一的擁有者：請先把擁有者移交給其他成員，或刪除帳本')
      db.members = db.members.filter((m) => m !== member)
      return undefined
    }),
  )
  router.on(
    'POST',
    '/ledgers/:lid/transfer-ownership',
    scoped('owner', ({ ledger, member, body }) => {
      const target = ledgerMembers(ledger.id).find((m) => m.user_id === ((body ?? {}) as Body).user_id && m !== member)
      if (!target) return invalid([{ field: 'user_id', msg: '請選擇其他成員' }])
      target.role = 'owner'
      member.role = 'editor'
      return json(ledgerOut(ledger, member.role))
    }),
  )

  // ── 成員 ──
  const memberOut = (m: MemberRecord, me: UserRecord) => {
    const u = userById(m.user_id)!
    return { user_id: u.id, username: u.username, name: u.name, role: m.role, joined_at: m.joined_at, is_me: u.id === me.id }
  }
  router.on(
    'GET',
    '/ledgers/:lid/members',
    scoped('viewer', ({ ledger, user }) => {
      const items = ledgerMembers(ledger.id)
        .sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.joined_at.localeCompare(b.joined_at))
        .map((m) => memberOut(m, user))
      return json({ items, total: items.length })
    }),
  )
  router.on(
    'PATCH',
    '/ledgers/:lid/members/:uid',
    scoped('owner', ({ ledger, user, params, body }) => {
      const target = ledgerMembers(ledger.id).find((m) => m.user_id === params.uid)
      if (!target) return error(404, '找不到成員')
      const role = ((body ?? {}) as Body).role as LedgerRole
      if (!LEDGER_ROLES.includes(role)) return invalid([{ field: 'role', msg: '角色不正確' }])
      if (target.role === 'owner' && role !== 'owner' && owners(ledger.id).length === 1)
        return error(409, '帳本至少要有一位擁有者')
      target.role = role
      return json(memberOut(target, user))
    }),
  )
  router.on(
    'DELETE',
    '/ledgers/:lid/members/:uid',
    scoped('owner', ({ ledger, user, params }) => {
      if (params.uid === user.id) return error(409, '要離開帳本請使用「退出帳本」')
      const target = ledgerMembers(ledger.id).find((m) => m.user_id === params.uid)
      if (!target) return error(404, '找不到成員')
      db.members = db.members.filter((m) => m !== target)
      return undefined
    }),
  )

  // ── 邀請（擁有者發出，被邀請者接受後才加入）──
  const invitationOut = (inv: InvitationRecord) => {
    const invitee = userById(inv.invitee_user_id)
    const ledger = db.ledgers.find((l) => l.id === inv.ledger_id)
    return {
      id: inv.id,
      ledger: ledger && { id: ledger.id, name: ledger.name },
      invitee: invitee && { user_id: invitee.id, username: invitee.username, name: invitee.name },
      role: inv.role,
      invited_by: userById(inv.invited_by)?.name ?? '',
      status: inv.status,
      created_at: inv.created_at,
      expires_at: inv.expires_at,
    }
  }
  router.on(
    'GET',
    '/ledgers/:lid/invitations',
    scoped('owner', ({ ledger }) => {
      const items = db.invitations.filter((i) => i.ledger_id === ledger.id && i.status === 'pending' && !isExpired(i)).map(invitationOut)
      return json({ items, total: items.length })
    }),
  )
  router.on(
    'POST',
    '/ledgers/:lid/invitations',
    scoped('owner', ({ ledger, user, body }) => {
      const b = (body ?? {}) as Body
      const key = str(b.invitee)
      const errors: FieldErrors = []
      if (!INVITE_ROLES.includes(b.role as (typeof INVITE_ROLES)[number])) errors.push({ field: 'role', msg: '請選擇編輯者或檢視者' })
      const invitee = db.users.find((u) => u.is_active && (sameName(u.username, key) || sameName(u.email, key)))
      if (!key) errors.push({ field: 'invitee', msg: '請輸入對方的帳號或 Email' })
      else if (!invitee) errors.push({ field: 'invitee', msg: '找不到這個帳號或 Email' })
      else if (invitee.id === user.id) errors.push({ field: 'invitee', msg: '不能邀請自己' })
      else if (ledgerMembers(ledger.id).some((m) => m.user_id === invitee.id)) errors.push({ field: 'invitee', msg: '對方已是帳本成員' })
      else if (db.invitations.some((i) => i.ledger_id === ledger.id && i.invitee_user_id === invitee.id && i.status === 'pending' && !isExpired(i)))
        errors.push({ field: 'invitee', msg: '已有待接受的邀請' })
      if (errors.length) return invalid(errors)
      const at = new Date()
      const inv: InvitationRecord = {
        id: `inv_${pad(++db.seq.invitation, 4)}`,
        ledger_id: ledger.id,
        invitee_user_id: invitee!.id,
        role: b.role as InvitationRecord['role'],
        invited_by: user.id,
        status: 'pending',
        created_at: at.toISOString(),
        expires_at: new Date(at.getTime() + INVITE_DAYS * 86400000).toISOString(),
      }
      db.invitations.push(inv)
      return json(invitationOut(inv), 201)
    }),
  )
  router.on(
    'DELETE',
    '/ledgers/:lid/invitations/:inv',
    scoped('owner', ({ ledger, params }) => {
      const inv = db.invitations.find((i) => i.id === params.inv && i.ledger_id === ledger.id && i.status === 'pending')
      if (!inv) return error(404, '找不到邀請')
      inv.status = 'revoked'
      return undefined
    }),
  )

  // 被邀請者
  const myInvitation = (headers: Headers, id: string) => {
    const user = currentUser(headers)!
    const inv = db.invitations.find((i) => i.id === id && i.invitee_user_id === user.id && i.status === 'pending')
    return { user, inv }
  }
  router.on('GET', '/me/invitations', ({ headers }) => {
    const user = currentUser(headers)!
    const items = db.invitations
      .filter((i) => i.invitee_user_id === user.id && i.status === 'pending' && !isExpired(i) && db.ledgers.some((l) => l.id === i.ledger_id))
      .map(invitationOut)
    return json({ items, total: items.length })
  })
  router.on('POST', '/me/invitations/:inv/accept', ({ headers, params }) => {
    const { user, inv } = myInvitation(headers, params.inv)
    const ledger = inv && db.ledgers.find((l) => l.id === inv.ledger_id)
    if (!inv || !ledger) return error(404, '找不到邀請')
    if (isExpired(inv)) return error(409, '邀請已過期，請請對方重新邀請')
    inv.status = 'accepted'
    let member = db.members.find((m) => m.ledger_id === ledger.id && m.user_id === user.id)
    if (!member) {
      member = { ledger_id: ledger.id, user_id: user.id, role: inv.role, joined_at: now() }
      db.members.push(member)
    }
    return json(ledgerOut(ledger, member.role))
  })
  router.on('POST', '/me/invitations/:inv/decline', ({ headers, params }) => {
    const { inv } = myInvitation(headers, params.inv)
    if (!inv) return error(404, '找不到邀請')
    inv.status = 'declined'
    return undefined
  })

  // ── 會員管理（全域 admin；看不到任何帳本內容）──
  const adminOnly =
    (handler: (req: MockRequest, admin: UserRecord) => MockResult): Handler =>
    (req) => {
      const user = currentUser(req.headers)!
      return user.role === 'admin' ? handler(req, user) : error(403, '需要管理員權限')
    }
  const adminUserOut = (u: UserRecord) => ({ ...publicUser(u), ledger_count: db.members.filter((m) => m.user_id === u.id).length })
  router.on(
    'GET',
    '/admin/users',
    adminOnly(() => {
      const items = [...db.users].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map(adminUserOut)
      return json({ items, total: items.length })
    }),
  )
  router.on(
    'POST',
    '/admin/users',
    adminOnly(({ body }) => {
      const b = (body ?? {}) as Body
      const v = validateNewUser(b)
      if (!['admin', 'member'].includes((b.role as string) ?? 'member')) v.errors.push({ field: 'role', msg: '角色不正確' })
      if (v.errors.length) return invalid(v.errors)
      return json(adminUserOut(createUser(b, (b.role as UserRecord['role']) ?? 'member')), 201)
    }),
  )
  router.on(
    'PATCH',
    '/admin/users/:id',
    adminOnly(({ params, body }, admin) => {
      const target = userById(params.id)
      if (!target) return error(404, '找不到會員')
      const b = (body ?? {}) as Body
      const errors: FieldErrors = []
      if ('role' in b && !['admin', 'member'].includes(b.role as string)) errors.push({ field: 'role', msg: '角色不正確' })
      if (target.id === admin.id && ('role' in b ? b.role !== 'admin' : false)) errors.push({ field: 'role', msg: '不能移除自己的管理員權限' })
      if (target.id === admin.id && b.is_active === false) errors.push({ field: 'is_active', msg: '不能停用自己' })
      if ('password' in b && (typeof b.password !== 'string' || b.password.length < MIN_PASSWORD))
        errors.push({ field: 'password', msg: `密碼至少 ${MIN_PASSWORD} 個字元` })
      const email = 'email' in b ? str(b.email).toLowerCase() : undefined
      if (email && !EMAIL_RE.test(email)) errors.push({ field: 'email', msg: 'Email 格式不正確' })
      else if (email && db.users.some((u) => u !== target && sameName(u.email, email))) errors.push({ field: 'email', msg: 'Email 已被使用' })
      if (errors.length) return invalid(errors)
      if ('name' in b) target.name = str(b.name) || target.username
      if (email !== undefined) target.email = email || undefined
      if ('role' in b) target.role = b.role as UserRecord['role']
      if ('is_active' in b) target.is_active = !!b.is_active
      if ('password' in b) target.password = b.password as string
      return json(adminUserOut(target))
    }),
  )
}
