/** 會員管理（限全域 admin；只能管理帳號，看不到任何帳本內容） */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'

import { toPaginated } from '@/api/adapters'
import { api } from '@/api/client'
import type { User } from '@/api/types'

export interface AdminUser extends User {
  is_active: boolean
  created_at: string
  /** 參與的帳本數 */
  ledger_count: number
}

const MIN_PASSWORD = 8
const optionalEmail = z.union([z.literal(''), z.email('Email 格式不正確')])

export const newUserInput = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]{3,32}$/, '帳號需為 3–32 個英數字、底線、點或減號'),
  name: z.string().trim().max(50, '最多 50 字'),
  email: optionalEmail,
  password: z.string().min(MIN_PASSWORD, `密碼至少 ${MIN_PASSWORD} 個字元`),
  role: z.enum(['admin', 'member']),
})
export type NewUserInput = z.infer<typeof newUserInput>

export const editUserInput = z.object({
  name: z.string().trim().max(50, '最多 50 字'),
  email: optionalEmail,
  role: z.enum(['admin', 'member']),
  is_active: z.boolean(),
  /** 留空 = 不變更 */
  password: z.union([z.literal(''), z.string().min(MIN_PASSWORD, `密碼至少 ${MIN_PASSWORD} 個字元`)]),
})
export type EditUserInput = z.infer<typeof editUserInput>

const keys = { users: ['admin', 'users'] as const }

export function useAdminUsers(enabled = true) {
  return useQuery({
    queryKey: keys.users,
    queryFn: async ({ signal }) => toPaginated<AdminUser>(await api.get('/admin/users', undefined, signal)).items,
    enabled,
  })
}

export function useCreateUser() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: (data: NewUserInput) => api.post<AdminUser>('/admin/users', data),
    onSuccess: (u) => {
      qc.invalidateQueries({ queryKey: keys.users })
      toast.success(`已建立會員「${u.name}」，並建立了他的個人帳本`)
    },
  })
}

export function useUpdateUser() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ id, data }: { id: string; data: Partial<EditUserInput> }) => api.patch<AdminUser>(`/admin/users/${id}`, data),
    onSuccess: (u) => {
      qc.invalidateQueries({ queryKey: keys.users })
      toast.success(`已更新「${u.name}」`)
    },
  })
}
