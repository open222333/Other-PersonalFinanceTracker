/** 收支：API 呼叫 + React Query hooks */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { toListQuery, toPaginated } from '@/api/adapters'
import { api } from '@/api/client'
import type { ListParams, Paginated } from '@/api/types'
import { useLedgerId } from '@/features/ledgers/api'
import { ledgerPath } from '@/features/ledgers/store'
import { invalidateFinance } from '@/lib/finance-query'

import type { Transaction, TransactionInput } from './schema'

const BASE = '/transactions'

/** 目前篩選條件下的收入 / 支出合計（本位幣，後端計算，不含轉帳） */
export interface FlowSummary {
  base_currency: string
  income: string
  expense: string
  net: string
}

export interface TransactionList extends Paginated<Transaction> {
  summary?: FlowSummary
}

export const transactionKeys = {
  all: ['transactions'] as const,
  list: (lid: string, p: ListParams) => [...transactionKeys.all, lid, 'list', p] as const,
}

export function useTransactions(params: ListParams) {
  const lid = useLedgerId()
  return useQuery({
    queryKey: transactionKeys.list(lid, params),
    enabled: !!lid,
    queryFn: async ({ signal }): Promise<TransactionList> => {
      const raw = await api.get<{ summary?: FlowSummary }>(ledgerPath(BASE, lid), toListQuery(params), signal)
      return { ...toPaginated<Transaction>(raw, params), summary: raw?.summary }
    },
    placeholderData: keepPreviousData,
  })
}

export function useSaveTransaction() {
  const qc = useQueryClient()
  const lid = useLedgerId()
  return useMutation({
    meta: { silent: true }, // 由表單顯示錯誤
    mutationFn: ({ id, data }: { id?: string; data: TransactionInput }) =>
      id ? api.patch<Transaction>(ledgerPath(`${BASE}/${id}`, lid), data) : api.post<Transaction>(ledgerPath(BASE, lid), data),
    onSuccess: (_t, { id }) => {
      invalidateFinance(qc)
      toast.success(id ? '已更新收支' : '已新增收支')
    },
  })
}

export function useDeleteTransactions() {
  const qc = useQueryClient()
  const lid = useLedgerId()
  return useMutation({
    mutationFn: (ids: string[]) =>
      ids.length === 1 ? api.delete(ledgerPath(`${BASE}/${ids[0]}`, lid)) : api.post(ledgerPath(`${BASE}/bulk-delete`, lid), { ids }),
    onSuccess: (_r, ids) => {
      invalidateFinance(qc)
      toast.success(`已刪除 ${ids.length} 筆收支`)
    },
  })
}
