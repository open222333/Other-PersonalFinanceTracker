/** 匯入匯出 API（端點與格式見 CLAUDE.md §7、docs/data-format.md） */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { toListQuery } from '@/api/adapters'
import { api } from '@/api/client'
import type { ListParams } from '@/api/types'
import type { TxType } from '@/features/transactions/schema'
import { todayYmd } from '@/lib/date'
import { saveCsv, saveFile } from '@/lib/file'
import { useLedgerId } from '@/features/ledgers/api'
import { ledgerPath } from '@/features/ledgers/store'
import { invalidateFinance } from '@/lib/finance-query'

export interface ImportRow {
  /** 試算表中的列號（標題為第 1 列） */
  row: number
  status: 'ok' | 'duplicate' | 'error'
  messages: string[]
  data?: { date: string; type: TxType; amount: string; /** 帳戶幣別（找不到帳戶時為帳本本位幣） */ currency: string; account: string; category: string; to_account: string; payee: string }
}

export interface ImportResult {
  dry_run: boolean
  total: number
  /** 會匯入（dry_run）或已匯入的筆數 */
  imported: number
  duplicates: number
  errors: number
  created_categories: string[]
  warnings: string[]
  /** 標題所在的列（銀行檔開頭常有說明文字） */
  header_row: number
  /** 依標題辨識出的銀行格式；verified=false 表示尚未以實際檔案驗證 */
  detected_format: { id: string; name: string; verified: boolean; note: string } | null
  rows: ImportRow[]
}

export interface ImportOptions {
  skip_duplicates: boolean
  create_categories: boolean
  /** 檔案沒有「帳戶」欄時匯入到這個帳戶（銀行明細） */
  default_account_id: string | null
  /** 沒有分類的支出 / 收入歸到這些分類 */
  default_expense_category_id: string | null
  default_income_category_id: string | null
}

export interface RestoreResult {
  dry_run: boolean
  exported_at: string | null
  backup: { accounts: number; categories: number; transactions: number }
  current: { accounts: number; categories: number; transactions: number }
}

const stamp = () => todayYmd().replace(/-/g, '')

/** 檔名不可用的字元換成底線 */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || '帳本'

/** 依目前篩選條件匯出目前帳本的收支 CSV（不分頁） */
export async function downloadTransactionsCsv(params: ListParams = {}, ledgerName = '') {
  const { page: _page, pageSize: _size, ...filters } = params
  const text = await api.get<string>(ledgerPath('/export/transactions'), toListQuery(filters))
  saveCsv(text, `收支明細-${ledgerName ? `${safeName(ledgerName)}-` : ''}${stamp()}.csv`)
}

/** 目前帳本的完整備份（只含這個帳本） */
export async function downloadBackup(ledgerName = '') {
  const backup = await api.get<unknown>(ledgerPath('/export/backup'))
  saveFile(JSON.stringify(backup, null, 2), `個人財務備份-${ledgerName ? `${safeName(ledgerName)}-` : ''}${stamp()}.json`, 'application/json')
}

export function useImportTransactions() {
  const qc = useQueryClient()
  const lid = useLedgerId()
  return useMutation({
    meta: { silent: true }, // 由頁面顯示錯誤
    mutationFn: (v: { content: string; dry_run: boolean } & ImportOptions) => api.post<ImportResult>(ledgerPath('/import/transactions', lid), v),
    onSuccess: (r) => {
      if (r.dry_run) return
      invalidateFinance(qc)
      toast.success(`已匯入 ${r.imported} 筆收支`)
    },
  })
}

export function useRestoreBackup() {
  const qc = useQueryClient()
  const lid = useLedgerId()
  return useMutation({
    meta: { silent: true },
    mutationFn: (v: { backup: unknown; dry_run: boolean }) => api.post<RestoreResult>(ledgerPath('/import/backup', lid), v),
    onSuccess: (r) => {
      if (r.dry_run) return
      invalidateFinance(qc)
      toast.success('已還原備份')
    },
  })
}
