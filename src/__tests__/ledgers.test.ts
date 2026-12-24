import { beforeEach, describe, expect, it } from 'vitest'

import { createMockTransport } from '@/api/mock'
import { createDb } from '@/api/mock/db'

type Transport = ReturnType<typeof createMockTransport>
let t: Transport

const call = async (method: string, url: string, body?: unknown, user = 'admin') => {
  const res = await t(`/api/v1${url}`, {
    method,
    headers: { ...(user ? { Authorization: `Bearer mock-token:${user}` } : {}), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = res.status === 204 ? '' : await res.text()
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text }
}
const fieldErrors = (body: { detail: { loc: string[] }[] }) => body.detail.map((d) => d.loc.at(-1))

beforeEach(() => {
  t = createMockTransport({ latencyMs: 0, db: createDb({ today: new Date(2026, 10, 19) }) })
})

/** 每個帳本內的端點；用來檢查隔離與角色 */
const LEDGER_ENDPOINTS: [method: string, path: string, min: 'viewer' | 'editor' | 'owner', body?: unknown][] = [
  ['GET', '', 'viewer'],
  ['PATCH', '', 'owner', { name: 'x' }],
  ['DELETE', '', 'owner', { confirm_name: 'x' }],
  ['POST', '/transfer-ownership', 'owner', { user_id: 'x' }],
  ['GET', '/members', 'viewer'],
  ['PATCH', '/members/usr_0001', 'owner', { role: 'editor' }],
  ['DELETE', '/members/usr_0002', 'owner'],
  ['GET', '/invitations', 'owner'],
  ['POST', '/invitations', 'owner', { invitee: 'x', role: 'viewer' }],
  ['DELETE', '/invitations/inv_0001', 'owner'],
  ['GET', '/accounts', 'viewer'],
  ['GET', '/accounts/acc_0001', 'viewer'],
  ['POST', '/accounts', 'editor', {}],
  ['PATCH', '/accounts/acc_0001', 'editor', {}],
  ['DELETE', '/accounts/acc_0001', 'editor'],
  ['GET', '/categories', 'viewer'],
  ['POST', '/categories', 'editor', {}],
  ['PATCH', '/categories/cat_0001', 'editor', {}],
  ['DELETE', '/categories/cat_0001', 'editor'],
  ['GET', '/transactions', 'viewer'],
  ['GET', '/transactions/tx_000001', 'viewer'],
  ['POST', '/transactions', 'editor', {}],
  ['PATCH', '/transactions/tx_000001', 'editor', {}],
  ['DELETE', '/transactions/tx_000001', 'editor'],
  ['POST', '/transactions/bulk-delete', 'editor', { ids: [] }],
  ['GET', '/dashboard/summary', 'viewer'],
  ['GET', '/export/transactions', 'viewer'],
  ['GET', '/export/backup', 'viewer'],
  ['POST', '/import/transactions', 'editor', { content: 'x' }],
  ['POST', '/import/backup', 'owner', { backup: {} }],
]

describe('ledger isolation and roles', () => {
  it('returns 404 on every ledger endpoint for non-members (even existing ledgers)', async () => {
    // amy 不是 admin 個人帳本（led_0001）的成員
    for (const [method, path, , body] of LEDGER_ENDPOINTS) {
      const r = await call(method, `/ledgers/led_0001${path}`, body, 'amy')
      expect(r.status, `${method} ${path}`).toBe(404)
      expect(r.body.detail).toBe('找不到帳本')
    }
    expect((await call('GET', '/ledgers/led_9999/accounts')).status).toBe(404)
  })

  it('enforces viewer < editor < owner on the shared ledger', async () => {
    // 家庭共用：admin=owner、amy=editor、viewer=viewer
    const rank = { viewer: 0, editor: 1, owner: 2 }
    for (const [user, role] of [['viewer', 'viewer'], ['amy', 'editor']] as const) {
      for (const [method, path, min, body] of LEDGER_ENDPOINTS) {
        const r = await call(method, `/ledgers/led_0002${path}`, body, user)
        if (rank[role] < rank[min]) expect(r.status, `${user} ${method} ${path}`).toBe(403)
        else expect(r.status, `${user} ${method} ${path}`).not.toBe(403)
      }
    }
  })

  it('returns 404 when deleting things that do not exist', async () => {
    for (const path of ['/accounts/acc_9999', '/categories/cat_9999', '/transactions/tx_999999']) {
      expect((await call('DELETE', `/ledgers/led_0001${path}`)).status, path).toBe(404)
    }
  })

  it('keeps each ledger’s data separate', async () => {
    const mine = (await call('GET', '/ledgers/led_0001/accounts')).body.items.map((a: { name: string }) => a.name)
    const family = (await call('GET', '/ledgers/led_0002/accounts')).body.items.map((a: { name: string }) => a.name)
    expect(mine).toContain('台新 薪轉戶')
    expect(family).toEqual(['家庭共同帳戶', '家用現金'])
    // 同樣的 id 在不同帳本是不同資料
    const a1 = (await call('GET', '/ledgers/led_0001/accounts/acc_0001')).body
    const a2 = (await call('GET', '/ledgers/led_0002/accounts/acc_0001')).body
    expect(a1.name).not.toBe(a2.name)
    // 新帳本只有預設分類、沒有帳戶與收支
    const empty = await call('GET', '/ledgers/led_0003/transactions', undefined, 'amy')
    expect(empty.body.total).toBe(0)
    expect((await call('GET', '/ledgers/led_0003/categories', undefined, 'amy')).body.total).toBeGreaterThan(10)
  })

  it('records who created and updated a transaction', async () => {
    const accounts = (await call('GET', '/ledgers/led_0002/accounts', undefined, 'amy')).body.items
    const cats = (await call('GET', '/ledgers/led_0002/categories', undefined, 'amy')).body.items
    const lunch = cats.find((c: { name: string }) => c.name === '午餐')
    const created = await call(
      'POST',
      '/ledgers/led_0002/transactions',
      { type: 'expense', date: '2026-11-19', account_id: accounts[1].id, amount: '80', category_id: lunch.id, created_by: 'usr_0001' },
      'amy',
    )
    expect(created.body).toMatchObject({ created_by: 'usr_0002', updated_by: 'usr_0002' }) // 不信任請求中的 created_by
    const edited = await call('PATCH', `/ledgers/led_0002/transactions/${created.body.id}`, { amount: '90' }, 'admin')
    expect(edited.body).toMatchObject({ created_by: 'usr_0002', updated_by: 'usr_0001', amount: '90.00' })
  })
})

describe('ledgers', () => {
  it('lists my ledgers with role and member count', async () => {
    const { body } = await call('GET', '/ledgers', undefined, 'amy')
    expect(body.items.map((l: { id: string; role: string; member_count: number }) => [l.id, l.role, l.member_count])).toEqual([
      ['led_0003', 'owner', 1],
      ['led_0002', 'editor', 3],
    ])
  })

  it('creates, renames and deletes a ledger (with name confirmation)', async () => {
    const created = await call('POST', '/ledgers', { name: '旅行基金', base_currency: 'JPY' }, 'viewer')
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: '旅行基金', base_currency: 'JPY', role: 'owner', member_count: 1 })
    const id = created.body.id
    expect((await call('GET', `/ledgers/${id}/dashboard/summary`, undefined, 'viewer')).body.base_currency).toBe('JPY')
    expect((await call('POST', '/ledgers', { name: '', base_currency: 'XXX' })).status).toBe(422)

    const renamed = await call('PATCH', `/ledgers/${id}`, { name: '日本旅行' }, 'viewer')
    expect(renamed.body.name).toBe('日本旅行')
    const wrong = await call('DELETE', `/ledgers/${id}`, { confirm_name: '旅行基金' }, 'viewer')
    expect(fieldErrors(wrong.body)).toEqual(['confirm_name'])
    expect((await call('DELETE', `/ledgers/${id}`, { confirm_name: '日本旅行' }, 'viewer')).status).toBe(204)
    expect((await call('GET', `/ledgers/${id}`, undefined, 'viewer')).status).toBe(404)
  })

  it('converts amounts to the ledger’s base currency', async () => {
    await call('PATCH', '/ledgers/led_0001', { base_currency: 'USD' })
    const s = (await call('GET', '/ledgers/led_0001/dashboard/summary?month=2026-11')).body
    expect(s.base_currency).toBe('USD')
    expect(s.fx_rates.map((r: { currency: string }) => r.currency)).toEqual(['TWD'])
  })

  it('requires a remaining owner when leaving, and supports transferring ownership', async () => {
    expect((await call('POST', '/ledgers/led_0002/leave')).status).toBe(409)
    const moved = await call('POST', '/ledgers/led_0002/transfer-ownership', { user_id: 'usr_0002' })
    expect(moved.body.role).toBe('editor')
    expect((await call('POST', '/ledgers/led_0002/leave')).status).toBe(204)
    expect((await call('GET', '/ledgers/led_0002')).status).toBe(404)
    const members = (await call('GET', '/ledgers/led_0002/members', undefined, 'amy')).body.items
    expect(members.map((m: { username: string; role: string }) => [m.username, m.role])).toEqual([
      ['amy', 'owner'],
      ['viewer', 'viewer'],
    ])
  })

  it('manages member roles but keeps at least one owner', async () => {
    expect((await call('PATCH', '/ledgers/led_0002/members/usr_0001', { role: 'editor' })).status).toBe(409)
    expect((await call('PATCH', '/ledgers/led_0002/members/usr_0003', { role: 'editor' })).body.role).toBe('editor')
    expect((await call('DELETE', '/ledgers/led_0002/members/usr_0001')).status).toBe(409) // 自己要用退出
    expect((await call('DELETE', '/ledgers/led_0002/members/usr_0003')).status).toBe(204)
    expect((await call('GET', '/ledgers/led_0002/accounts', undefined, 'viewer')).status).toBe(404)
  })
})

describe('invitations', () => {
  it('lets the invitee accept, then join with the invited role', async () => {
    const inv = await call('POST', '/ledgers/led_0001/invitations', { invitee: 'AMY@example.com', role: 'viewer' })
    expect(inv.status).toBe(201)
    expect(inv.body).toMatchObject({ role: 'viewer', invitee: { username: 'amy' }, ledger: { id: 'led_0001' } })
    // 接受前看不到
    expect((await call('GET', '/ledgers/led_0001/accounts', undefined, 'amy')).status).toBe(404)
    const mine = (await call('GET', '/me/invitations', undefined, 'amy')).body.items
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ ledger: { name: '我的帳本' }, invited_by: '管理員' })
    // 別人不能代為接受
    expect((await call('POST', `/me/invitations/${inv.body.id}/accept`, undefined, 'viewer')).status).toBe(404)

    const accepted = await call('POST', `/me/invitations/${inv.body.id}/accept`, undefined, 'amy')
    expect(accepted.body).toMatchObject({ id: 'led_0001', role: 'viewer', member_count: 2 })
    expect((await call('GET', '/ledgers/led_0001/accounts', undefined, 'amy')).status).toBe(200)
    expect((await call('POST', '/ledgers/led_0001/accounts', {}, 'amy')).status).toBe(403)
    expect((await call('GET', '/me/invitations', undefined, 'amy')).body.items).toHaveLength(0)
  })

  it('validates invitations and supports decline / revoke', async () => {
    const bad = async (body: unknown) => fieldErrors((await call('POST', '/ledgers/led_0002/invitations', body)).body)
    expect(await bad({ invitee: 'nobody', role: 'viewer' })).toEqual(['invitee'])
    expect(await bad({ invitee: 'admin', role: 'viewer' })).toEqual(['invitee'])
    expect(await bad({ invitee: 'amy', role: 'viewer' })).toEqual(['invitee']) // 已是成員
    expect(await bad({ invitee: 'x', role: 'owner' })).toEqual(['role', 'invitee'])

    const a = await call('POST', '/ledgers/led_0001/invitations', { invitee: 'viewer', role: 'editor' })
    expect(fieldErrors((await call('POST', '/ledgers/led_0001/invitations', { invitee: 'viewer', role: 'editor' })).body)).toEqual(['invitee']) // 已有待接受的邀請
    expect((await call('POST', `/me/invitations/${a.body.id}/decline`, undefined, 'viewer')).status).toBe(204)
    expect((await call('POST', `/me/invitations/${a.body.id}/accept`, undefined, 'viewer')).status).toBe(404)

    const b = await call('POST', '/ledgers/led_0001/invitations', { invitee: 'viewer', role: 'editor' })
    expect((await call('GET', '/ledgers/led_0001/invitations')).body.items).toHaveLength(1)
    expect((await call('DELETE', `/ledgers/led_0001/invitations/${b.body.id}`)).status).toBe(204)
    expect((await call('GET', '/me/invitations', undefined, 'viewer')).body.items).toHaveLength(0)
  })
})

describe('accounts and admin', () => {
  it('changes password', async () => {
    const wrong = await call('POST', '/auth/change-password', { current_password: 'x', new_password: 'short' }, 'amy')
    expect(fieldErrors(wrong.body)).toEqual(['current_password', 'new_password'])
    const changed = await call('POST', '/auth/change-password', { current_password: 'amy', new_password: 'new-password-1' }, 'amy')
    expect(changed.status).toBe(200)
    expect(changed.body.access_token).toBeTruthy()
    expect((await call('POST', '/auth/login', { username: 'amy', password: 'amy' }, '')).status).toBe(401)
    expect((await call('POST', '/auth/login', { username: 'amy@example.com', password: 'new-password-1' }, '')).status).toBe(200)
  })

  it('keeps registration closed by default', async () => {
    expect((await call('POST', '/auth/register', { username: 'bob', password: 'password1' }, '')).status).toBe(403)
    t = createMockTransport({ latencyMs: 0, allowRegistration: true })
    const r = await call('POST', '/auth/register', { username: 'bob', password: 'password1' }, '')
    expect(r.status).toBe(201)
    expect((await call('GET', '/ledgers', undefined, 'bob')).body.items).toMatchObject([{ name: '我的帳本', role: 'owner' }])
  })

  it('lets admins manage users but not read their ledgers', async () => {
    expect((await call('GET', '/admin/users', undefined, 'amy')).status).toBe(403)
    const created = await call('POST', '/admin/users', { username: 'carol', name: 'Carol', password: 'password1' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ username: 'carol', role: 'member', ledger_count: 1 })
    expect(created.body.password).toBeUndefined()
    expect(fieldErrors((await call('POST', '/admin/users', { username: 'CAROL', password: 'x' })).body)).toEqual(['username', 'password'])

    const carolLedger = (await call('GET', '/ledgers', undefined, 'carol')).body.items[0].id
    expect((await call('GET', `/ledgers/${carolLedger}/transactions`)).status).toBe(404) // admin 看不到

    await call('PATCH', `/admin/users/${created.body.id}`, { is_active: false })
    expect((await call('GET', '/auth/me', undefined, 'carol')).status).toBe(401)
    expect((await call('POST', '/auth/login', { username: 'carol', password: 'password1' }, '')).status).toBe(401)
    expect(fieldErrors((await call('PATCH', '/admin/users/usr_0001', { is_active: false, role: 'member' })).body)).toEqual(['role', 'is_active'])
  })
})
