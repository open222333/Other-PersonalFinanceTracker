/**
 * 帳本閘門：帳本內的頁面（總覽、收支、帳戶…）放在 <RequireLedger /> 底下。
 * - 把「目前帳本」寫回 store，讓非 hook 的呼叫（例如下載檔案）也用同一個帳本
 * - 沒有任何帳本時（例如退出了所有帳本）顯示建立帳本的畫面
 */
import { BookPlus, Mail } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Outlet } from 'react-router'

import { EmptyState, ErrorState, PageLoader } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

import { useCurrentLedger, useMyInvitations } from './api'
import { LedgerFormDialog } from './ledger-form-dialog'
import { useLedgerStore } from './store'

function NoLedger() {
  const [open, setOpen] = useState(false)
  const invitations = useMyInvitations()
  const pending = invitations.data?.length ?? 0
  return (
    <Card>
      <EmptyState
        title="你目前沒有任何帳本"
        description={pending ? `你有 ${pending} 個帳本邀請等待回覆` : '建立一本帳本開始記帳，或請別人邀請你加入共用帳本'}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => setOpen(true)}>
              <BookPlus /> 新增帳本
            </Button>
            {pending > 0 && (
              <Button variant="outline" asChild>
                <Link to="/account">
                  <Mail /> 查看邀請
                </Link>
              </Button>
            )}
          </div>
        }
      />
      <LedgerFormDialog open={open} onOpenChange={setOpen} />
    </Card>
  )
}

export function RequireLedger() {
  const { ledgers, ledgerId, isLoading, isFetching, error, refetch } = useCurrentLedger()
  const stored = useLedgerStore((s) => s.ledgerId)
  const setLedgerId = useLedgerStore((s) => s.setLedgerId)

  // 清單更新中不改寫：剛建立或剛加入的帳本可能還不在舊清單裡
  useEffect(() => {
    if (ledgerId && stored !== ledgerId && !isFetching) setLedgerId(ledgerId)
  }, [ledgerId, stored, isFetching, setLedgerId])

  if (isLoading) return <PageLoader />
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />
  if (!ledgers?.length) return <NoLedger />
  if (stored !== ledgerId) return <PageLoader />

  return <Outlet />
}
