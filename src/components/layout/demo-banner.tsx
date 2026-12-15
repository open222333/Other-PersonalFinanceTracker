import { TriangleAlert } from 'lucide-react'

import { env } from '@/config/env'
import { cn } from '@/lib/utils'

/**
 * mock 模式的提示橫幅：資料只存在瀏覽器記憶體，重新整理就消失，也提醒不要輸入真實資料。
 * 接上真實後端（VITE_API_MOCK=false）時不顯示。
 */
export function DemoBanner({ className }: { className?: string }) {
  if (!env.apiMock) return null
  return (
    <div
      role="note"
      className={cn(
        'flex items-center justify-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-center text-xs text-amber-900 sm:text-sm',
        'dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200',
        className,
      )}
    >
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      <span>
        <strong className="font-semibold">示範模式</strong>：資料不會保存，重新整理就會消失；請勿輸入真實的帳號或金額
      </span>
    </div>
  )
}
