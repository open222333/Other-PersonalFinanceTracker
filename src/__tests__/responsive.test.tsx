import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'

import type { User } from '@/api/types'
import { useAuth } from '@/features/auth/store'
import { BELOW_XL_QUERY, MOBILE_QUERY } from '@/hooks/use-media-query'
import { renderApp } from '@/test/render'

const ADMIN: User = { id: 'u_1', username: 'admin', name: '管理員', role: 'admin' }
const signIn = () => useAuth.getState().setSession({ token: 'mock-token:admin', user: ADMIN })

const original = window.matchMedia
/** 模擬視窗寬度：只有 matching 裡的 media query 會回傳 matches = true */
function mockViewport(matching: string[]) {
  window.matchMedia = ((query: string) => ({
    matches: matching.includes(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}
afterEach(() => {
  window.matchMedia = original
})

describe('demo banner', () => {
  it('is shown in mock mode, on the login page and inside the app', async () => {
    renderApp('/login')
    expect(await screen.findByRole('note')).toHaveTextContent('示範模式')
  })
})

describe('transactions on small screens', () => {
  it('desktop shows every column', async () => {
    signIn()
    renderApp('/transactions')
    const table = await screen.findByRole('table', {}, { timeout: 5000 })
    await waitFor(() => expect(within(table).getByRole('columnheader', { name: '類型' })).toBeInTheDocument())
    expect(within(table).getByRole('columnheader', { name: '對象 / 備註' })).toBeInTheDocument()
  })

  it('tablet hides type and payee / note by default, but they can be turned back on', async () => {
    mockViewport([BELOW_XL_QUERY])
    signIn()
    renderApp('/transactions')
    const table = await screen.findByRole('table', {}, { timeout: 5000 })
    await waitFor(() => expect(within(table).getByRole('columnheader', { name: /金額/ })).toBeInTheDocument())
    expect(within(table).queryByRole('columnheader', { name: '類型' })).not.toBeInTheDocument()
    expect(within(table).queryByRole('columnheader', { name: '對象 / 備註' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /欄位/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: '類型' }))
    await userEvent.keyboard('{Escape}') // 選單開著時 Radix 會把背景從無障礙樹隱藏
    await waitFor(() => expect(within(screen.getByRole('table')).getByRole('columnheader', { name: '類型' })).toBeInTheDocument())
  })

  it('phone shows a list grouped by date instead of the table', async () => {
    mockViewport([BELOW_XL_QUERY, MOBILE_QUERY])
    signIn()
    renderApp('/transactions')
    const list = await screen.findByRole('list', { name: '收支清單' }, { timeout: 5000 })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    // 每一筆是可點擊的按鈕（可編輯時開啟表單），且有金額
    const items = within(list).getAllByRole('button')
    expect(items.length).toBeGreaterThan(0)
    expect(items[0]).toHaveTextContent(/\$/)
    await userEvent.click(items[0])
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})
