/** 分類與設定（帳本層級）：收支分類、帳本本位幣、系統資訊。個人資訊與外觀在「我的帳號」。 */
import type * as React from 'react'
import { Link } from 'react-router'

import { PageHeader } from '@/components/common/page-header'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { env } from '@/config/env'
import { useSession } from '@/features/auth/session'
import { CategoryManager } from '@/features/categories/category-manager'
import { useCurrentLedger } from '@/features/ledgers/api'
import { ROLE_LABEL } from '@/features/ledgers/schema'

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-all">{value}</span>
    </div>
  )
}

export function SettingsPage() {
  const { canEdit } = useSession()
  const { ledger } = useCurrentLedger()
  return (
    <>
      <PageHeader title="分類與設定" description={`「${ledger?.name ?? ''}」的收支分類與設定；每個帳本的分類各自獨立`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <CategoryManager canEdit={canEdit} />
        <Card>
          <CardHeader>
            <CardTitle>帳本</CardTitle>
            <CardDescription>
              名稱、本位幣與成員在
              <Link to="/ledger" className="text-foreground mx-1 underline underline-offset-4">
                成員與共用
              </Link>
              修改
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Row label="帳本名稱" value={ledger?.name} />
            <Row label="本位幣" value={`${ledger?.base_currency ?? ''}（總覽與合計的換算基準）`} />
            <Row label="你的角色" value={ledger && <Badge variant="secondary">{ROLE_LABEL[ledger.role]}</Badge>} />
            <Row label="成員" value={ledger && (ledger.member_count > 1 ? `${ledger.member_count} 人共用` : '只有你')} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>系統資訊</CardTitle>
            <CardDescription>來自 VITE_* 環境變數（建置時決定）</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Row label="API Base URL" value={<code>{env.apiBaseUrl}</code>} />
            <Row label="Mock API" value={env.apiMock ? <Badge variant="warning">啟用</Badge> : <Badge variant="secondary">停用</Badge>} />
            <Row label="逾時" value={`${env.apiTimeoutMs} ms`} />
          </CardContent>
        </Card>
      </div>
    </>
  )
}
