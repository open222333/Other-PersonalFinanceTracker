/** 收支明細的手機版清單：依日期分組，左側分類 / 帳戶與對象，右側金額 */
import { Fragment } from 'react'

import { formatDay } from '@/lib/date'
import { cn } from '@/lib/utils'

import type { Transaction } from './schema'
import { TxAmount } from './tx-display'

interface Props {
  rows: Transaction[]
  categoryLabel: (t: Transaction) => string
  accountLabel: (t: Transaction) => string
  currencyOf: (accountId: string | null) => string
  /** 點擊一筆（可編輯時開啟表單） */
  onSelect?: (t: Transaction) => void
}

/** 相鄰且同一天的收支併成一組（依金額排序時同一天可能分成多組） */
function groupByDate(rows: Transaction[]) {
  const groups: { date: string; items: Transaction[] }[] = []
  for (const t of rows) {
    const last = groups.at(-1)
    if (last?.date === t.date) last.items.push(t)
    else groups.push({ date: t.date, items: [t] })
  }
  return groups
}

export function TransactionMobileList({ rows, categoryLabel, accountLabel, currencyOf, onSelect }: Props) {
  return (
    <ul aria-label="收支清單">
      {groupByDate(rows).map((g, gi) => (
        <Fragment key={`${g.date}-${gi}`}>
          <li className="bg-muted/50 text-muted-foreground border-b px-3 py-1.5 text-xs font-medium tabular-nums first:rounded-t-md">
            {formatDay(g.date)}
          </li>
          {g.items.map((t) => {
            const secondary = [accountLabel(t), t.payee || t.note].filter(Boolean).join(' · ')
            const content = (
              <>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{categoryLabel(t)}</div>
                  {secondary && <div className="text-muted-foreground truncate text-xs">{secondary}</div>}
                </div>
                <TxAmount tx={t} currency={currencyOf(t.account_id)} toCurrency={currencyOf(t.to_account_id)} className="shrink-0 text-sm" />
              </>
            )
            const row = 'flex w-full items-center gap-3 px-3 py-2.5 text-left'
            return (
              <li key={t.id} className="border-b last:border-b-0">
                {onSelect ? (
                  <button type="button" className={cn(row, 'hover:bg-muted/50 active:bg-muted')} onClick={() => onSelect(t)}>
                    {content}
                  </button>
                ) : (
                  <div className={row}>{content}</div>
                )}
              </li>
            )
          })}
        </Fragment>
      ))}
    </ul>
  )
}
