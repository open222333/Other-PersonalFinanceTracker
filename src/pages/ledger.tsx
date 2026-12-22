/** 成員與共用（帳本設定）：帳本名稱與本位幣、成員與角色、邀請、退出 / 移交 / 刪除 */
import { zodResolver } from '@hookform/resolvers/zod'
import { Crown, Loader2, LogOut, Mail, Trash2, UserMinus, X } from 'lucide-react'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Controller, useForm } from 'react-hook-form'

import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  useCurrentLedger,
  useDeleteLedger,
  useInvitations,
  useInvite,
  useLeaveLedger,
  useMembers,
  useRemoveMember,
  useRevokeInvitation,
  useTransferOwnership,
  useUpdateLedger,
  useUpdateMember,
} from '@/features/ledgers/api'
import {
  INVITE_ROLES,
  inviteInput,
  LEDGER_ROLES,
  ledgerInput,
  ROLE_DESCRIPTION,
  ROLE_LABEL,
  type InviteInput,
  type Ledger,
  type LedgerInput,
  type LedgerRole,
  type Member,
} from '@/features/ledgers/schema'
import { applyServerErrors, isValidationError } from '@/lib/form-errors'
import { formatDateTime } from '@/lib/format'
import { CURRENCIES, CURRENCY_LABEL } from '@/lib/money'
import { errorMessage } from '@/lib/query'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function RoleBadge({ role }: { role: LedgerRole }) {
  return (
    <Badge variant={role === 'owner' ? 'default' : role === 'editor' ? 'secondary' : 'outline'}>
      {role === 'owner' && <Crown />}
      {ROLE_LABEL[role]}
    </Badge>
  )
}

// ── 帳本資訊 ──
function LedgerInfoCard({ ledger, isOwner }: { ledger: Ledger; isOwner: boolean }) {
  const update = useUpdateLedger(ledger.id)
  const form = useForm<LedgerInput>({ resolver: zodResolver(ledgerInput), values: { name: ledger.name, base_currency: ledger.base_currency as LedgerInput['base_currency'] } })
  const { errors, isDirty } = form.formState
  const onSubmit = form.handleSubmit((data) =>
    update.mutate(data, { onError: (e) => applyServerErrors(e, form.setError, ['name', 'base_currency']) }),
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>帳本資訊</CardTitle>
        <CardDescription>
          你的角色：{ROLE_LABEL[ledger.role]}（{ROLE_DESCRIPTION[ledger.role]}）
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isOwner ? (
          <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="ledger-name">帳本名稱</Label>
                <Input id="ledger-name" aria-invalid={!!errors.name} {...form.register('name')} />
                {errors.name && <p className="text-destructive text-xs">{errors.name.message}</p>}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ledger-base">本位幣</Label>
                <Controller
                  control={form.control}
                  name="base_currency"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="ledger-base" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CURRENCIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c} {CURRENCY_LABEL[c]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <p className="text-muted-foreground text-xs">總覽與合計的換算基準，變更不影響原始金額</p>
              </div>
            </div>
            {update.error && !isValidationError(update.error) && (
              <p role="alert" className="text-destructive text-sm">
                {errorMessage(update.error)}
              </p>
            )}
            <div>
              <Button type="submit" disabled={!isDirty || update.isPending}>
                {update.isPending && <Loader2 className="animate-spin" />}
                儲存
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <Row label="帳本名稱">{ledger.name}</Row>
            <Row label="本位幣">
              {ledger.base_currency} {CURRENCY_LABEL[ledger.base_currency as keyof typeof CURRENCY_LABEL] ?? ''}
            </Row>
            <p className="text-muted-foreground text-xs">只有擁有者可以修改帳本資訊</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ── 成員 ──
function MembersCard({ ledger, isOwner }: { ledger: Ledger; isOwner: boolean }) {
  const members = useMembers(ledger.id)
  const updateMember = useUpdateMember(ledger.id)
  const removeMember = useRemoveMember(ledger.id)
  const [toRemove, setToRemove] = useState<Member | null>(null)
  const ownerCount = members.data?.filter((m) => m.role === 'owner').length ?? 0

  return (
    <Card>
      <CardHeader>
        <CardTitle>成員</CardTitle>
        <CardDescription>
          {ledger.member_count > 1 ? `${ledger.member_count} 人共用這個帳本，每個人都看得到帳本內所有資料` : '目前只有你，邀請其他人後就成為共用帳本'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {members.error ? (
          <ErrorState error={members.error} onRetry={() => members.refetch()} />
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>成員</TableHead>
                  <TableHead>角色</TableHead>
                  <TableHead className="hidden sm:table-cell">加入時間</TableHead>
                  {isOwner && <TableHead className="w-12" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.isLoading
                  ? Array.from({ length: 2 }, (_, i) => (
                      <TableRow key={i}>
                        <TableCell colSpan={isOwner ? 4 : 3}>
                          <Skeleton className="h-5 w-full" />
                        </TableCell>
                      </TableRow>
                    ))
                  : members.data?.map((m) => {
                      // 唯一的擁有者不能把自己降級（請改用移交）
                      const locked = m.role === 'owner' && ownerCount === 1
                      return (
                        <TableRow key={m.user_id}>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{m.name}</span>
                              {m.is_me && <Badge variant="outline">你</Badge>}
                            </div>
                            <div className="text-muted-foreground text-xs">{m.username}</div>
                          </TableCell>
                          <TableCell>
                            {isOwner && !locked ? (
                              <Select value={m.role} onValueChange={(role) => updateMember.mutate({ userId: m.user_id, role: role as LedgerRole })}>
                                <SelectTrigger size="sm" className="w-28" aria-label={`${m.name} 的角色`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {LEDGER_ROLES.map((r) => (
                                    <SelectItem key={r} value={r}>
                                      {ROLE_LABEL[r]}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : (
                              <RoleBadge role={m.role} />
                            )}
                          </TableCell>
                          <TableCell className="text-muted-foreground hidden text-sm sm:table-cell">{formatDateTime(m.joined_at)}</TableCell>
                          {isOwner && (
                            <TableCell>
                              {!m.is_me && (
                                <Button variant="ghost" size="icon-sm" aria-label={`將 ${m.name} 移出帳本`} onClick={() => setToRemove(m)}>
                                  <UserMinus />
                                </Button>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      )
                    })}
              </TableBody>
            </Table>
          </div>
        )}
        <ul className="text-muted-foreground grid gap-1 text-xs sm:grid-cols-3">
          {LEDGER_ROLES.map((r) => (
            <li key={r}>
              <span className="text-foreground font-medium">{ROLE_LABEL[r]}</span>：{ROLE_DESCRIPTION[r]}
            </li>
          ))}
        </ul>
      </CardContent>
      <ConfirmDialog
        open={!!toRemove}
        onOpenChange={(o) => !o && setToRemove(null)}
        title={`將「${toRemove?.name ?? ''}」移出帳本？`}
        description="移出後對方就看不到這個帳本；他記過的收支會保留。"
        confirmText="移出"
        destructive
        onConfirm={() => {
          removeMember.mutate(toRemove!)
          setToRemove(null)
        }}
      />
    </Card>
  )
}

// ── 邀請 ──
function InviteCard({ ledger }: { ledger: Ledger }) {
  const invite = useInvite(ledger.id)
  const revoke = useRevokeInvitation(ledger.id)
  const invitations = useInvitations(ledger.id)
  const form = useForm<InviteInput>({ resolver: zodResolver(inviteInput), defaultValues: { invitee: '', role: 'editor' } })
  const { errors } = form.formState
  const onSubmit = form.handleSubmit((data) =>
    invite.mutate(data, {
      onSuccess: () => form.reset({ invitee: '', role: data.role }),
      onError: (e) => applyServerErrors(e, form.setError, ['invitee', 'role']),
    }),
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>邀請成員</CardTitle>
        <CardDescription>輸入對方的帳號或 Email。對方接受後才會加入，邀請 7 天後失效。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form className="flex flex-col gap-3 sm:flex-row sm:items-start" onSubmit={onSubmit} noValidate>
          <div className="flex flex-1 flex-col gap-1">
            <Label htmlFor="invitee" className="sr-only">
              帳號或 Email
            </Label>
            <Input id="invitee" placeholder="帳號或 Email" autoComplete="off" aria-invalid={!!errors.invitee} {...form.register('invitee')} />
            {errors.invitee && <p className="text-destructive text-xs">{errors.invitee.message}</p>}
          </div>
          <Controller
            control={form.control}
            name="role"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full sm:w-32" aria-label="邀請的角色">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INVITE_ROLES.map((r) => (
                    <SelectItem key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          <Button type="submit" disabled={invite.isPending}>
            {invite.isPending ? <Loader2 className="animate-spin" /> : <Mail />} 送出邀請
          </Button>
        </form>
        {invite.error && !isValidationError(invite.error) && (
          <p role="alert" className="text-destructive text-sm">
            {errorMessage(invite.error)}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">等待回覆</h3>
          {invitations.isLoading ? (
            <Skeleton className="h-8 w-full" />
          ) : !invitations.data?.length ? (
            <p className="text-muted-foreground text-sm">沒有等待中的邀請</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {invitations.data.map((inv) => (
                <li key={inv.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {inv.invitee?.name} <span className="text-muted-foreground font-normal">（{inv.invitee?.username}）</span>
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {ROLE_LABEL[inv.role]} · {formatDateTime(inv.expires_at)} 失效
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => revoke.mutate(inv.id)} aria-label={`撤回給 ${inv.invitee?.name} 的邀請`}>
                    <X /> 撤回
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// ── 退出 / 移交 / 刪除 ──
function DangerCard({ ledger, isOwner }: { ledger: Ledger; isOwner: boolean }) {
  const members = useMembers(ledger.id)
  const leave = useLeaveLedger(ledger.id)
  const transfer = useTransferOwnership(ledger.id)
  const del = useDeleteLedger(ledger.id)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [transferTo, setTransferTo] = useState('')
  const [confirmTransfer, setConfirmTransfer] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmName, setConfirmName] = useState('')
  useEffect(() => {
    if (!deleting) {
      setConfirmName('')
      del.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleting])

  const others = members.data?.filter((m) => !m.is_me) ?? []
  const soleOwner = isOwner && (members.data?.filter((m) => m.role === 'owner').length ?? 0) === 1
  const target = others.find((m) => m.user_id === transferTo)

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle>退出、移交與刪除</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-medium">退出帳本</div>
            <p className="text-muted-foreground">
              {soleOwner ? '你是唯一的擁有者，請先把擁有者移交給其他成員，或刪除帳本' : '退出後就看不到這個帳本，你記過的收支會保留'}
            </p>
          </div>
          <Button variant="outline" disabled={soleOwner || leave.isPending} onClick={() => setConfirmLeave(true)}>
            <LogOut /> 退出帳本
          </Button>
        </div>

        {isOwner && (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="font-medium">移交擁有者</div>
              <p className="text-muted-foreground">對方成為擁有者，你改為編輯者</p>
            </div>
            <div className="flex gap-2">
              <Select value={transferTo} onValueChange={setTransferTo} disabled={!others.length}>
                <SelectTrigger className="w-40" aria-label="移交給">
                  <SelectValue placeholder={others.length ? '選擇成員' : '沒有其他成員'} />
                </SelectTrigger>
                <SelectContent>
                  {others.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" disabled={!target || transfer.isPending} onClick={() => setConfirmTransfer(true)}>
                <Crown /> 移交
              </Button>
            </div>
          </div>
        )}

        {isOwner && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">刪除帳本</div>
              <p className="text-muted-foreground">刪除帳本內所有帳戶、分類與收支，所有成員都看不到，無法復原</p>
            </div>
            <Button variant="destructive" onClick={() => setDeleting(true)}>
              <Trash2 /> 刪除帳本
            </Button>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title={`退出「${ledger.name}」？`}
        description="退出後就看不到這個帳本；要再加入需要擁有者重新邀請。"
        confirmText="退出"
        destructive
        onConfirm={() => {
          leave.mutate()
          setConfirmLeave(false)
        }}
      />
      <ConfirmDialog
        open={confirmTransfer}
        onOpenChange={setConfirmTransfer}
        title={`把擁有者移交給「${target?.name ?? ''}」？`}
        description="移交後你會變成編輯者，之後不能再管理成員或刪除帳本。"
        confirmText="移交"
        onConfirm={() => {
          transfer.mutate(transferTo, { onSuccess: () => setTransferTo('') })
          setConfirmTransfer(false)
        }}
      />
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>刪除帳本</DialogTitle>
            <DialogDescription>
              這會刪除「{ledger.name}」內的所有資料，所有成員都無法再存取，且無法復原。建議先到「匯入匯出」下載完整備份。
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              del.mutate(confirmName, { onSuccess: () => setDeleting(false) })
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="confirm-name">請輸入帳本名稱「{ledger.name}」以確認</Label>
              <Input id="confirm-name" autoComplete="off" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} />
            </div>
            {del.error && (
              <p role="alert" className="text-destructive text-sm">
                {errorMessage(del.error)}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleting(false)}>
                取消
              </Button>
              <Button type="submit" variant="destructive" disabled={confirmName.trim() !== ledger.name || del.isPending}>
                {del.isPending && <Loader2 className="animate-spin" />}
                刪除帳本
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

export function LedgerPage() {
  const { ledger, isOwner } = useCurrentLedger()
  if (!ledger) return <EmptyState title="沒有帳本" />
  return (
    <>
      <PageHeader title="成員與共用" description={`「${ledger.name}」的帳本資訊、成員與邀請`} />
      {/* 切換帳本時整組重建，表單與確認視窗不會帶著上一個帳本的狀態 */}
      <Fragment key={ledger.id}>
        <LedgerInfoCard ledger={ledger} isOwner={isOwner} />
        <MembersCard ledger={ledger} isOwner={isOwner} />
        {isOwner && <InviteCard ledger={ledger} />}
        <DangerCard ledger={ledger} isOwner={isOwner} />
      </Fragment>
    </>
  )
}
