/** 帳本、成員、邀請：API 呼叫 + React Query hooks */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { toast } from 'sonner'

import { toPaginated } from '@/api/adapters'
import { api } from '@/api/client'
import { useAuth } from '@/features/auth/store'

import { canEditRole, type Invitation, type InviteInput, type Ledger, type LedgerInput, type LedgerRole, type Member } from './schema'
import { useLedgerStore } from './store'

/** 帳本清單與我的邀請屬於「目前登入的人」，key 帶上使用者 id，換人登入不會拿到前一個人的快取 */
export const ledgerKeys = {
  all: ['ledgers'] as const,
  list: (userId: string) => ['ledgers', 'list', userId] as const,
  members: (lid: string) => ['ledgers', lid, 'members'] as const,
  invitations: (lid: string) => ['ledgers', lid, 'invitations'] as const,
}
export const myInvitationKeys = (userId: string) => ['me', 'invitations', userId] as const
// 用帳號名稱而不是 id：登入後 /auth/me 更新使用者資料時 key 不會改變（避免頁面重新載入）
const useUserId = () => useAuth((s) => (s.token ? (s.user?.username ?? 'me') : ''))

/** 我參與的帳本 */
export function useLedgers() {
  const userId = useUserId()
  return useQuery({
    queryKey: ledgerKeys.list(userId),
    queryFn: async ({ signal }) => toPaginated<Ledger>(await api.get('/ledgers', undefined, signal)).items,
    enabled: !!userId,
    staleTime: 60_000,
  })
}

/**
 * 目前帳本：上次選擇的帳本若仍可用就用它，否則用清單第一個（通常是自己的個人帳本）。
 * 權限（canEdit / isOwner）一律依「我在這個帳本的角色」，不看全域角色。
 */
export function useCurrentLedger() {
  const stored = useLedgerStore((s) => s.ledgerId)
  const q = useLedgers()
  const ledger = q.data?.find((l) => l.id === stored) ?? q.data?.[0]
  const role: LedgerRole | undefined = ledger?.role
  return {
    ...q,
    ledgers: q.data,
    ledger,
    ledgerId: ledger?.id,
    role,
    canEdit: canEditRole(role),
    isOwner: role === 'owner',
    isShared: (ledger?.member_count ?? 0) > 1,
  }
}

/** 帳本內頁面用：<RequireLedger> 已保證有帳本 */
export const useLedgerId = () => useCurrentLedger().ledgerId ?? ''

const invalidateLedgers = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: ledgerKeys.all })

export function useCreateLedger() {
  const qc = useQueryClient()
  const select = useLedgerStore((s) => s.setLedgerId)
  return useMutation({
    meta: { silent: true },
    mutationFn: (data: LedgerInput) => api.post<Ledger>('/ledgers', data),
    onSuccess: async (l) => {
      await invalidateLedgers(qc)
      select(l.id)
      toast.success(`已建立帳本「${l.name}」`)
    },
  })
}

export function useUpdateLedger(lid: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silent: true },
    mutationFn: (data: Partial<LedgerInput>) => api.patch<Ledger>(`/ledgers/${lid}`, data),
    onSuccess: () => {
      invalidateLedgers(qc)
      // 本位幣改變會影響總覽與合計
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      qc.invalidateQueries({ queryKey: ['transactions'] })
      toast.success('已更新帳本')
    },
  })
}

/** 刪除帳本 / 退出帳本後，切回第一個帳本 */
function useLeaveCurrent() {
  const qc = useQueryClient()
  const select = useLedgerStore((s) => s.setLedgerId)
  return async (lid: string) => {
    if (useLedgerStore.getState().ledgerId === lid) select(null)
    qc.removeQueries({ predicate: (q) => q.queryKey.includes(lid) })
    await invalidateLedgers(qc)
  }
}

export function useDeleteLedger(lid: string) {
  const leave = useLeaveCurrent()
  return useMutation({
    meta: { silent: true },
    mutationFn: (confirm_name: string) => api.delete(`/ledgers/${lid}`, { confirm_name }),
    onSuccess: async () => {
      await leave(lid)
      toast.success('已刪除帳本')
    },
  })
}

export function useLeaveLedger(lid: string) {
  const leave = useLeaveCurrent()
  return useMutation({
    mutationFn: () => api.post(`/ledgers/${lid}/leave`),
    onSuccess: async () => {
      await leave(lid)
      toast.success('已退出帳本')
    },
  })
}

export function useTransferOwnership(lid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (user_id: string) => api.post<Ledger>(`/ledgers/${lid}/transfer-ownership`, { user_id }),
    onSuccess: () => {
      invalidateLedgers(qc)
      toast.success('已移交擁有者，你現在是編輯者')
    },
  })
}

// ── 成員 ──
export function useMembers(lid: string | undefined) {
  return useQuery({
    queryKey: ledgerKeys.members(lid ?? ''),
    queryFn: async ({ signal }) => toPaginated<Member>(await api.get(`/ledgers/${lid}/members`, undefined, signal)).items,
    enabled: !!lid,
    staleTime: 60_000,
  })
}

export function useUpdateMember(lid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: LedgerRole }) => api.patch<Member>(`/ledgers/${lid}/members/${userId}`, { role }),
    onSuccess: (m) => {
      invalidateLedgers(qc)
      toast.success(`已將「${m.name}」改為${{ owner: '擁有者', editor: '編輯者', viewer: '檢視者' }[m.role]}`)
    },
  })
}

export function useRemoveMember(lid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (m: Member) => api.delete(`/ledgers/${lid}/members/${m.user_id}`),
    onSuccess: (_r, m) => {
      invalidateLedgers(qc)
      toast.success(`已將「${m.name}」移出帳本`)
    },
  })
}

// ── 邀請 ──
export function useInvitations(lid: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ledgerKeys.invitations(lid ?? ''),
    queryFn: async ({ signal }) => toPaginated<Invitation>(await api.get(`/ledgers/${lid}/invitations`, undefined, signal)).items,
    enabled: !!lid && enabled,
  })
}

export function useInvite(lid: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silent: true }, // 由表單顯示錯誤
    mutationFn: (data: InviteInput) => api.post<Invitation>(`/ledgers/${lid}/invitations`, data),
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ledgerKeys.invitations(lid) })
      toast.success(`已邀請「${inv.invitee?.name ?? ''}」，對方接受後才會加入`)
    },
  })
}

export function useRevokeInvitation(lid: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/ledgers/${lid}/invitations/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ledgerKeys.invitations(lid) })
      toast.success('已撤回邀請')
    },
  })
}

/** 別人邀請我的 */
export function useMyInvitations() {
  const userId = useUserId()
  return useQuery({
    queryKey: myInvitationKeys(userId),
    queryFn: async ({ signal }) => toPaginated<Invitation>(await api.get('/me/invitations', undefined, signal)).items,
    enabled: !!userId,
    staleTime: 60_000,
  })
}

export function useRespondInvitation() {
  const qc = useQueryClient()
  const select = useLedgerStore((s) => s.setLedgerId)
  return useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) =>
      api.post<Ledger | undefined>(`/me/invitations/${id}/${accept ? 'accept' : 'decline'}`),
    onSuccess: async (ledger, { accept }) => {
      qc.invalidateQueries({ queryKey: ['me', 'invitations'] })
      // 先等帳本清單更新（含新加入的帳本）再切換，否則閘門會以為帳本不存在而改回第一個
      await invalidateLedgers(qc)
      if (accept && ledger) {
        select(ledger.id)
        toast.success(`已加入「${ledger.name}」，目前帳本已切換`)
      } else toast.success('已拒絕邀請')
    },
  })
}

/** 目前帳本的本位幣（彙總與「外幣」標示的基準） */
export const useBaseCurrency = () => useCurrentLedger().ledger?.base_currency ?? 'TWD'

/** 成員 id → 名稱（顯示記帳人；已離開的成員顯示「前成員」） */
export function useMemberNames() {
  const { ledgerId, isShared } = useCurrentLedger()
  const q = useMembers(isShared ? ledgerId : undefined)
  return useMemo(() => {
    const map = new Map((q.data ?? []).map((m) => [m.user_id, m.name]))
    return { isShared, name: (id: string | null | undefined) => (id ? (map.get(id) ?? '前成員') : '') }
  }, [q.data, isShared])
}
