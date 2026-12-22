/** 收支分類：API 呼叫 + React Query hooks */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { toast } from 'sonner'

import { toPaginated } from '@/api/adapters'
import { api } from '@/api/client'
import { useLedgerId } from '@/features/ledgers/api'
import { ledgerPath } from '@/features/ledgers/store'
import { invalidateFinance } from '@/lib/finance-query'

import type { Category, CategoryInput } from './schema'

const BASE = '/categories'

export const categoryKeys = { all: ['categories'] as const, list: (lid: string) => ['categories', lid] as const }

export function useCategories() {
  const lid = useLedgerId()
  return useQuery({
    queryKey: categoryKeys.list(lid),
    queryFn: async ({ signal }) => toPaginated<Category>(await api.get(ledgerPath(BASE, lid), undefined, signal)).items,
    enabled: !!lid,
    staleTime: 5 * 60_000, // 分類很少變動
  })
}

export function useCategoryMap() {
  const q = useCategories()
  const map = useMemo(() => new Map((q.data ?? []).map((c) => [c.id, c])), [q.data])
  return { ...q, map }
}

export function useSaveCategory() {
  const qc = useQueryClient()
  const lid = useLedgerId()
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ id, data }: { id?: string; data: Partial<CategoryInput> }) =>
      id ? api.patch<Category>(ledgerPath(`${BASE}/${id}`, lid), data) : api.post<Category>(ledgerPath(BASE, lid), data),
    onSuccess: (c, { id }) => {
      invalidateFinance(qc)
      toast.success(id ? `已更新「${c.name}」` : `已新增分類「${c.name}」`)
    },
  })
}

export function useDeleteCategory() {
  const qc = useQueryClient()
  const lid = useLedgerId()
  return useMutation({
    mutationFn: (c: Category) => api.delete(ledgerPath(`${BASE}/${c.id}`, lid)),
    onSuccess: (_r, c) => {
      invalidateFinance(qc)
      toast.success(`已刪除分類「${c.name}」`)
    },
  })
}
