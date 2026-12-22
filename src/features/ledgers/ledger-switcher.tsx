/** 側欄頂端的帳本切換器：目前帳本、我的角色、共用人數；新增帳本、帳本設定、待回覆的邀請 */
import { BookOpen, BookPlus, Check, ChevronsUpDown, Mail, Settings2, Users } from 'lucide-react'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { useCurrentLedger, useMyInvitations } from './api'
import { LedgerFormDialog } from './ledger-form-dialog'
import { ROLE_LABEL } from './schema'
import { useLedgerStore } from './store'

export function LedgerSwitcher({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { ledgers, ledger, isLoading, isShared } = useCurrentLedger()
  const invitations = useMyInvitations()
  const setLedgerId = useLedgerStore((s) => s.setLedgerId)
  const navigate = useNavigate()
  const location = useLocation()
  const [creating, setCreating] = useState(false)
  const pending = invitations.data?.length ?? 0

  const go = (path: string) => {
    onNavigate?.()
    navigate(path)
  }
  const switchTo = (id: string) => {
    if (id === ledger?.id) return
    setLedgerId(id)
    // 篩選條件（帳戶、分類 id）屬於原本的帳本，切換後清掉
    if (location.search) navigate(location.pathname, { replace: true })
    onNavigate?.()
  }

  if (isLoading) return <Skeleton className={cn('mx-2 h-10', collapsed && 'mx-auto size-9')} />

  const Icon = isShared ? Users : BookOpen
  const trigger = (
    <Button
      variant="ghost"
      className={cn('h-auto w-full justify-start gap-2.5 px-2 py-1.5 text-left', collapsed && 'size-9 justify-center p-0')}
      aria-label={`目前帳本：${ledger?.name ?? '無'}，切換帳本`}
    >
      <span className="bg-muted relative flex size-7 shrink-0 items-center justify-center rounded-md">
        <Icon className="size-4" />
        {pending > 0 && <span className="bg-destructive absolute -top-0.5 -right-0.5 size-2 rounded-full" aria-hidden />}
      </span>
      {!collapsed && (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{ledger?.name ?? '沒有帳本'}</span>
            <span className="text-muted-foreground block truncate text-xs">
              {ledger ? `${ROLE_LABEL[ledger.role]}${isShared ? ` · ${ledger.member_count} 人共用` : ' · 個人'}` : '建立或加入帳本'}
            </span>
          </span>
          <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
        </>
      )}
    </Button>
  )

  return (
    <>
      <DropdownMenu>
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="right">{ledger?.name ?? '帳本'}</TooltipContent>
          </Tooltip>
        ) : (
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        )}
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">切換帳本</DropdownMenuLabel>
          {ledgers?.map((l) => (
            <DropdownMenuItem key={l.id} onClick={() => switchTo(l.id)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{l.name}</span>
                <span className="text-muted-foreground block text-xs">
                  {ROLE_LABEL[l.role]}
                  {l.member_count > 1 && ` · ${l.member_count} 人共用`}
                </span>
              </span>
              {l.id === ledger?.id && <Check className="ml-auto" aria-label="目前帳本" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setCreating(true)}>
            <BookPlus /> 新增帳本
          </DropdownMenuItem>
          {ledger && (
            <DropdownMenuItem onClick={() => go('/ledger')}>
              <Settings2 /> 帳本設定與成員
            </DropdownMenuItem>
          )}
          {pending > 0 && (
            <DropdownMenuItem onClick={() => go('/account')}>
              <Mail /> 帳本邀請
              <Badge variant="destructive" className="ml-auto">
                {pending}
              </Badge>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <LedgerFormDialog open={creating} onOpenChange={setCreating} />
    </>
  )
}
