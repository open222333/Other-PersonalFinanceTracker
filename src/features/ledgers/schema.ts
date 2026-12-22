import { z } from 'zod'

import { CURRENCIES } from '@/lib/money'

export const LEDGER_ROLES = ['owner', 'editor', 'viewer'] as const
export type LedgerRole = (typeof LEDGER_ROLES)[number]
export const INVITE_ROLES = ['editor', 'viewer'] as const

export const ROLE_LABEL: Record<LedgerRole, string> = { owner: '擁有者', editor: '編輯者', viewer: '檢視者' }
export const ROLE_DESCRIPTION: Record<LedgerRole, string> = {
  owner: '全部權限，包含成員管理、還原備份、刪除帳本',
  editor: '記帳、管理帳戶與分類、匯入',
  viewer: '只能查看與匯出',
}

export interface Ledger {
  id: string
  name: string
  base_currency: string
  /** 我在這個帳本的角色 */
  role: LedgerRole
  member_count: number
  created_by: string
  created_at: string
  updated_at: string
}

export interface Member {
  user_id: string
  username: string
  name: string
  role: LedgerRole
  joined_at: string
  is_me: boolean
}

export interface Invitation {
  id: string
  ledger?: { id: string; name: string }
  invitee?: { user_id: string; username: string; name: string }
  role: (typeof INVITE_ROLES)[number]
  invited_by: string
  status: 'pending' | 'accepted' | 'declined' | 'revoked'
  created_at: string
  expires_at: string
}

export const ledgerInput = z.object({
  name: z.string().trim().min(1, '請輸入帳本名稱').max(50, '最多 50 字'),
  base_currency: z.enum(CURRENCIES),
})
export type LedgerInput = z.infer<typeof ledgerInput>

export const inviteInput = z.object({
  invitee: z.string().trim().min(1, '請輸入對方的帳號或 Email'),
  role: z.enum(INVITE_ROLES),
})
export type InviteInput = z.infer<typeof inviteInput>

export const canEditRole = (role?: LedgerRole) => role === 'owner' || role === 'editor'
