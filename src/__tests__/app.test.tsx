import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import type { User } from '@/api/types'
import { useAuth } from '@/features/auth/store'
import { useLedgerStore } from '@/features/ledgers/store'
import { renderApp } from '@/test/render'

const ADMIN: User = { id: 'usr_0001', username: 'admin', name: '管理員', role: 'admin' }
const AMY: User = { id: 'usr_0002', username: 'amy', name: 'Amy', role: 'member' }
const VIEWER: User = { id: 'usr_0003', username: 'viewer', name: '檢視者', role: 'member' }
const signInAs = (user: User) => useAuth.getState().setSession({ token: `mock-token:${user.username}`, user })

describe('auth', () => {
  it('redirects every page to login and comes back after signing in', async () => {
    const { router } = renderApp('/transactions?type=income')
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(screen.queryByRole('link', { name: '先以訪客身分瀏覽' })).not.toBeInTheDocument()

    await userEvent.type(await screen.findByLabelText('帳號'), 'admin')
    await userEvent.type(screen.getByLabelText('密碼'), 'admin')
    await userEvent.click(screen.getByRole('button', { name: '登入' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/transactions'), { timeout: 3000 })
    expect(router.state.location.search).toBe('?type=income')

    const table = await screen.findByRole('table', {}, { timeout: 5000 }) // 首次載入 lazy 路由
    await waitFor(() => expect(within(table).getAllByText('收入').length).toBeGreaterThan(0))
    expect(within(table).queryByText('支出')).not.toBeInTheDocument()
  })

  it('shows login error for wrong password', async () => {
    renderApp('/login')
    // 登入頁不顯示、也不預填任何帳密
    expect(await screen.findByLabelText('帳號')).toHaveValue('')
    expect(screen.getByLabelText('密碼')).toHaveValue('')
    expect(screen.queryByText(/admin/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('帳號'), 'admin')
    await userEvent.type(screen.getByLabelText('密碼'), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: '登入' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('帳號或密碼錯誤')
  })
})

describe('pages', () => {
  it('renders the dashboard summary and charts', async () => {
    signInAs(ADMIN)
    renderApp('/dashboard')
    // 第一次載入 lazy 路由（含 recharts）較慢，放寬等待時間
    expect(await screen.findByText('淨資產', {}, { timeout: 5000 })).toBeInTheDocument()
    for (const label of ['本月收入', '本月支出', '本月結餘']) expect(screen.getByText(label)).toBeInTheDocument()
    for (const title of ['近 6 個月收支', '本月支出分類', '資產配置', '最近收支']) expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /記一筆/ })).toHaveAttribute('href', '/transactions?new=1')

    const [toTable] = await screen.findAllByRole('button', { name: '表格檢視' })
    await userEvent.click(toTable)
    const table = await screen.findByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(7) // 表頭 + 6 個月
  })

  it('records an expense and shows it in the list', async () => {
    signInAs(ADMIN)
    renderApp('/transactions?new=1')
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText(/^金額/), '1,234')

    // 沒選分類時先擋下
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    expect(await within(dialog).findByText('請選擇分類')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('combobox', { name: '分類' }))
    await userEvent.click(await screen.findByRole('option', { name: '午餐' }))
    await userEvent.type(within(dialog).getByLabelText('商家 / 對象'), '測試便當')
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const row = (await screen.findByText('測試便當')).closest('tr')!
    expect(within(row).getByText('-$1,234')).toBeInTheDocument()
    expect(within(row).getByText('餐飲 › 午餐')).toBeInTheDocument()
  })

  it('lists accounts grouped by type with derived balances', async () => {
    signInAs(ADMIN)
    renderApp('/accounts')
    for (const group of ['銀行', '現金', '電子支付', '證券交割', '信用卡', '貸款']) {
      expect(await screen.findByRole('heading', { name: new RegExp(`^${group}`) })).toBeInTheDocument()
    }
    expect(screen.getByText('台新 美元帳戶')).toBeInTheDocument()
    expect(screen.getByText(/1 USD = 32/)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /查看收支/ })[0].getAttribute('href')).toMatch(/^\/transactions\?account_id=acc_/)
  })

  it('manages categories on the settings page', async () => {
    signInAs(ADMIN)
    renderApp('/settings')
    const expense = await screen.findByRole('region', { name: '支出分類' })
    expect(await within(expense).findByText('餐飲')).toBeInTheDocument()
    expect(within(expense).getByText('午餐')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: '收入分類' })).getByText('薪資')).toBeInTheDocument()
  })

  it('hides write actions from ledger viewers', async () => {
    signInAs(VIEWER)
    useLedgerStore.getState().setLedgerId('led_0002') // viewer 在「家庭共用」是檢視者
    renderApp('/transactions')
    await screen.findByRole('table')
    expect(screen.queryByRole('button', { name: /記一筆/ })).not.toBeInTheDocument()
    expect(within(screen.getByRole('table')).queryAllByRole('checkbox')).toHaveLength(0)
  })

  it('renders 404 inside layout', async () => {
    signInAs(ADMIN)
    renderApp('/does-not-exist')
    expect(await screen.findByText('找不到頁面', { selector: 'h1' })).toBeInTheDocument()
  })
})

describe('ledgers', () => {
  it('starts in my personal ledger and switches to a shared one', async () => {
    signInAs(ADMIN)
    const { router } = renderApp('/accounts?x=1')
    expect(await screen.findByText('台新 薪轉戶', {}, { timeout: 5000 })).toBeInTheDocument()
    const switcher = screen.getAllByRole('button', { name: /目前帳本：我的帳本/ })[0]
    await userEvent.click(switcher)
    await userEvent.click(await screen.findByRole('menuitem', { name: /家庭共用/ }))
    expect(await screen.findByText('家庭共同帳戶')).toBeInTheDocument()
    expect(screen.queryByText('台新 薪轉戶')).not.toBeInTheDocument()
    expect(router.state.location.search).toBe('') // 切換時清掉屬於原帳本的篩選
    expect(useLedgerStore.getState().ledgerId).toBe('led_0002')
  })

  it('invites a member, who accepts from their account page', async () => {
    signInAs(ADMIN)
    const { router } = renderApp('/ledger')
    expect(await screen.findByText('邀請成員', {}, { timeout: 5000 })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('帳號或 Email'), 'amy')
    await userEvent.click(screen.getByRole('button', { name: /送出邀請/ }))
    expect(await screen.findByRole('button', { name: '撤回給 Amy 的邀請' })).toBeInTheDocument()

    // 同一個 mock 後端，換成 Amy 登入
    await act(async () => {
      signInAs(AMY)
      await router.navigate('/account')
    })
    expect(await screen.findByText(/管理員 邀請你成為編輯者/, {}, { timeout: 5000 })).toBeInTheDocument() // 首次載入 lazy 路由
    await userEvent.click(screen.getByRole('button', { name: /接受/ }))
    await waitFor(() => expect(useLedgerStore.getState().ledgerId).toBe('led_0001'), { timeout: 3000 })
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'), { timeout: 3000 })
    expect((await screen.findAllByRole('button', { name: /目前帳本：我的帳本/ })).length).toBeGreaterThan(0)
  })

  it('rebuilds the ledger page when switching ledgers (no duplicated cards)', async () => {
    signInAs(ADMIN)
    renderApp('/ledger')
    expect(await screen.findByText('邀請成員', {}, { timeout: 5000 })).toBeInTheDocument()
    for (const name of ['家庭共用', '我的帳本']) {
      await userEvent.click(screen.getAllByRole('button', { name: /目前帳本：/ })[0])
      await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(name) }))
      expect(await screen.findByText(`「${name}」的帳本資訊、成員與邀請`)).toBeInTheDocument()
      await waitFor(() => expect(screen.getAllByText('邀請成員')).toHaveLength(1))
      expect(screen.getAllByText('帳本資訊')).toHaveLength(1)
    }
  })

  it('shows members and roles; non-owners cannot invite', async () => {
    signInAs(AMY)
    useLedgerStore.getState().setLedgerId('led_0002')
    renderApp('/ledger')
    expect(await screen.findByText('成員', { selector: '[data-slot=card-title]' }, { timeout: 5000 })).toBeInTheDocument()
    expect(await screen.findByText('檢視者', { selector: '[data-slot=badge]' })).toBeInTheDocument()
    expect(screen.queryByText('邀請成員')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /刪除帳本/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /退出帳本/ })).toBeEnabled()
  })

  it('lets admins manage users; members cannot', async () => {
    signInAs(ADMIN)
    renderApp('/admin/users')
    expect(await screen.findByText('Amy', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /新增會員/ })).toBeInTheDocument()
  })

  it('blocks the admin page for members', async () => {
    signInAs(AMY)
    renderApp('/admin/users')
    expect(await screen.findByText('需要管理員權限', {}, { timeout: 5000 })).toBeInTheDocument()
  })
})
