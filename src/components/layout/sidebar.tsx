import { Lock, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { NavLink } from 'react-router'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { visibleNav } from '@/config/nav'
import { env } from '@/config/env'
import { loginPath, useSession } from '@/features/auth/session'
import { LedgerSwitcher } from '@/features/ledgers/ledger-switcher'
import { cn } from '@/lib/utils'

import { useUi } from './ui-store'

export function SidebarNav({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { user, isGuest } = useSession()
  return (
    <nav className="flex flex-col gap-4 px-2 py-3">
      {visibleNav(user?.role, isGuest).map((group) => {
        const items = group.items
        return (
          <div key={group.label} className="flex flex-col gap-0.5">
            {!collapsed && <div className="text-muted-foreground px-2 pb-1 text-xs font-medium">{group.label}</div>}
            {items.map((item) => {
              const link = (
                <NavLink
                  to={item.locked ? loginPath(item.url) : item.url}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'hover:bg-accent hover:text-accent-foreground flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors',
                      isActive ? 'bg-accent text-accent-foreground font-medium' : 'text-muted-foreground',
                      collapsed && 'justify-center px-0',
                    )
                  }
                >
                  <item.icon className="size-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.title}</span>}
                  {!collapsed && item.locked && <Lock className="ml-auto size-3.5 opacity-60" aria-label="需登入" />}
                </NavLink>
              )
              return collapsed ? (
                <Tooltip key={item.url}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right">
                    {item.title}
                    {item.locked && '（需登入）'}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <div key={item.url}>{link}</div>
              )
            })}
          </div>
        )
      })}
    </nav>
  )
}

/** 帳本切換器（登入後才顯示） */
export function SidebarLedger({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { isGuest } = useSession()
  if (isGuest) return null
  return (
    <div className={cn('border-b px-2 pb-2', collapsed && 'flex justify-center')}>
      <LedgerSwitcher collapsed={collapsed} onNavigate={onNavigate} />
    </div>
  )
}

export function Brand({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <div className={cn('flex h-14 shrink-0 items-center gap-2 px-4', collapsed && 'justify-center px-0')}>
      <div className="bg-primary text-primary-foreground flex size-7 items-center justify-center rounded-md text-sm font-bold">
        {env.appName.slice(0, 1)}
      </div>
      {!collapsed && <span className="truncate font-semibold">{env.appName}</span>}
    </div>
  )
}

/** 桌面版固定側欄（可收合成圖示列） */
export function Sidebar() {
  const collapsed = useUi((s) => s.sidebarCollapsed)
  const toggle = useUi((s) => s.toggleSidebar)
  return (
    <aside
      className={cn(
        'bg-sidebar hidden shrink-0 flex-col border-r transition-[width] duration-200 md:flex',
        collapsed ? 'w-14' : 'w-60',
      )}
    >
      <Brand collapsed={collapsed} />
      <SidebarLedger collapsed={collapsed} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SidebarNav collapsed={collapsed} />
      </div>
      <div className={cn('border-t p-2', collapsed && 'flex justify-center')}>
        <Button variant="ghost" size="icon-sm" onClick={toggle} aria-label={collapsed ? '展開側欄' : '收合側欄'}>
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Button>
      </div>
    </aside>
  )
}
