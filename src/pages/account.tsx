/** 我的帳號：個人資訊、修改密碼、帳本邀請、我的帳本、外觀 */
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Check, Loader2, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'

import { PageHeader } from '@/components/common/page-header'
import { ErrorState } from '@/components/common/states'
import { useTheme, type Theme } from '@/components/theme-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { changePassword } from '@/features/auth/api'
import { useAuth } from '@/features/auth/store'
import { useCurrentLedger, useMyInvitations, useRespondInvitation } from '@/features/ledgers/api'
import { ROLE_DESCRIPTION, ROLE_LABEL } from '@/features/ledgers/schema'
import { useLedgerStore } from '@/features/ledgers/store'
import { applyServerErrors, isValidationError } from '@/lib/form-errors'
import { formatDateTime } from '@/lib/format'
import { errorMessage } from '@/lib/query'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <div className="min-w-0 break-all">{children}</div>
    </div>
  )
}

const passwordInput = z
  .object({
    current_password: z.string().min(1, '請輸入目前的密碼'),
    new_password: z.string().min(8, '新密碼至少 8 個字元'),
    confirm: z.string(),
  })
  .refine((v) => v.new_password === v.confirm, { path: ['confirm'], message: '兩次輸入的新密碼不同' })
type PasswordInput = z.infer<typeof passwordInput>

function PasswordCard() {
  const form = useForm<PasswordInput>({ resolver: zodResolver(passwordInput), defaultValues: { current_password: '', new_password: '', confirm: '' } })
  const { errors } = form.formState
  const mutation = useMutation({
    meta: { silent: true },
    mutationFn: (v: PasswordInput) => changePassword(v.current_password, v.new_password),
    onSuccess: () => {
      form.reset()
      toast.success('已修改密碼')
    },
    onError: (e) => applyServerErrors(e, form.setError, ['current_password', 'new_password']),
  })
  const field = (name: keyof PasswordInput, label: string, autoComplete: string) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`pw-${name}`}>{label}</Label>
      <Input id={`pw-${name}`} type="password" autoComplete={autoComplete} aria-invalid={!!errors[name]} {...form.register(name)} />
      {errors[name] && <p className="text-destructive text-xs">{errors[name]?.message}</p>}
    </div>
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>修改密碼</CardTitle>
        <CardDescription>至少 8 個字元</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={form.handleSubmit((v) => mutation.mutate(v))} noValidate>
          {field('current_password', '目前的密碼', 'current-password')}
          {field('new_password', '新密碼', 'new-password')}
          {field('confirm', '再輸入一次新密碼', 'new-password')}
          {mutation.error && !isValidationError(mutation.error) && (
            <p role="alert" className="text-destructive text-sm">
              {errorMessage(mutation.error)}
            </p>
          )}
          <div>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="animate-spin" />}
              修改密碼
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function InvitationsCard() {
  const q = useMyInvitations()
  const respond = useRespondInvitation()
  const navigate = useNavigate()
  return (
    <Card>
      <CardHeader>
        <CardTitle>帳本邀請</CardTitle>
        <CardDescription>接受後就能看到該帳本的所有資料，並依角色記帳</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-12 w-full" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.length ? (
          <p className="text-muted-foreground text-sm">目前沒有邀請</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {q.data.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{inv.ledger?.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {inv.invited_by} 邀請你成為{ROLE_LABEL[inv.role]}（{ROLE_DESCRIPTION[inv.role]}）· {formatDateTime(inv.expires_at)} 失效
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={respond.isPending} onClick={() => respond.mutate({ id: inv.id, accept: false })}>
                    <X /> 拒絕
                  </Button>
                  <Button
                    size="sm"
                    disabled={respond.isPending}
                    onClick={() => respond.mutate({ id: inv.id, accept: true }, { onSuccess: () => navigate('/dashboard') })}
                  >
                    <Check /> 接受
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function MyLedgersCard() {
  const { ledgers, ledger: current, isLoading } = useCurrentLedger()
  const select = useLedgerStore((s) => s.setLedgerId)
  const navigate = useNavigate()
  return (
    <Card>
      <CardHeader>
        <CardTitle>我的帳本</CardTitle>
        <CardDescription>你擁有或加入的帳本</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-12 w-full" />
        ) : !ledgers?.length ? (
          <p className="text-muted-foreground text-sm">還沒有帳本</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {ledgers.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{l.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {ROLE_LABEL[l.role]} · {l.member_count > 1 ? `${l.member_count} 人共用` : '個人'} · 本位幣 {l.base_currency}
                  </div>
                </div>
                {l.id === current?.id ? (
                  <Badge variant="secondary">目前帳本</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      select(l.id)
                      navigate('/dashboard')
                    }}
                  >
                    切換
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export function AccountPage() {
  const user = useAuth((s) => s.user)
  const { theme, setTheme } = useTheme()
  return (
    <>
      <PageHeader title="我的帳號" description="個人資訊、密碼、帳本邀請與外觀" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>個人資訊</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Row label="名稱">{user?.name}</Row>
            <Row label="帳號">{user?.username}</Row>
            <Row label="Email">{user?.email ?? '—'}</Row>
            <Row label="身分">{user?.role === 'admin' ? <Badge>管理員</Badge> : <Badge variant="secondary">一般會員</Badge>}</Row>
            <p className="text-muted-foreground text-xs">名稱與 Email 由管理員設定</p>
          </CardContent>
        </Card>
        <PasswordCard />
        <InvitationsCard />
        <MyLedgersCard />
        <Card>
          <CardHeader>
            <CardTitle>外觀</CardTitle>
            <CardDescription>儲存在此瀏覽器</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Label htmlFor="theme">主題</Label>
            <Select value={theme} onValueChange={(v) => setTheme(v as Theme)}>
              <SelectTrigger id="theme" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">淺色</SelectItem>
                <SelectItem value="dark">深色</SelectItem>
                <SelectItem value="system">跟隨系統</SelectItem>
              </SelectContent>
            </Select>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
