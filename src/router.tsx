/**
 * 路由：handle.crumb 會顯示在頂欄麵包屑。新增頁面時同步更新 config/nav.ts。
 *
 * 財務資料屬私密：所有頁面都放在 <RequireAuth /> 底下（未登入導向登入頁並帶回原網址），
 * 不使用模板的 <RequireAuth allowGuest />。帳本內的頁面再放在 <RequireLedger /> 底下（CLAUDE.md §5.1）。
 *
 * 頁面以 lazy 載入（各自拆成獨立 chunk，例如總覽的 recharts 只在進入時下載）。
 */
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router'

import { AppLayout } from '@/components/layout/app-layout'
import { PageLoader } from '@/components/common/states'
import { RequireAuth } from '@/features/auth/guard'
import { RequireLedger } from '@/features/ledgers/guard'
import { NotFoundPage, RouteErrorPage } from '@/pages/errors'
import { LoginPage } from '@/pages/login'

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteErrorPage />,
    hydrateFallbackElement: <PageLoader />,
    children: [
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },
          // 帳本內的頁面：需要有目前帳本（沒有帳本時顯示建立帳本的畫面）
          {
            element: <RequireLedger />,
            children: [
              {
                path: 'dashboard',
                lazy: () => import('@/pages/dashboard').then((m) => ({ Component: m.DashboardPage })),
                handle: { crumb: '總覽' },
              },
              {
                path: 'transactions',
                lazy: () => import('@/pages/transactions').then((m) => ({ Component: m.TransactionsPage })),
                handle: { crumb: '收支明細' },
              },
              {
                path: 'accounts',
                lazy: () => import('@/pages/accounts').then((m) => ({ Component: m.AccountsPage })),
                handle: { crumb: '帳戶' },
              },
              {
                path: 'data',
                lazy: () => import('@/pages/data').then((m) => ({ Component: m.DataPage })),
                handle: { crumb: '匯入匯出' },
              },
              {
                path: 'settings',
                lazy: () => import('@/pages/settings').then((m) => ({ Component: m.SettingsPage })),
                handle: { crumb: '分類與設定' },
              },
              {
                path: 'ledger',
                lazy: () => import('@/pages/ledger').then((m) => ({ Component: m.LedgerPage })),
                handle: { crumb: '成員與共用' },
              },
            ],
          },
          // 不屬於任何帳本的頁面
          {
            path: 'account',
            lazy: () => import('@/pages/account').then((m) => ({ Component: m.AccountPage })),
            handle: { crumb: '我的帳號' },
          },
          {
            path: 'admin/users',
            lazy: () => import('@/pages/admin-users').then((m) => ({ Component: m.AdminUsersPage })),
            handle: { crumb: '會員管理' },
          },
          { path: '*', element: <NotFoundPage />, handle: { crumb: '找不到頁面' } },
        ],
      },
    ],
  },
]

export const createRouter = () => createBrowserRouter(routes)
