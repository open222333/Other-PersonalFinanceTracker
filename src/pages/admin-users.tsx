/** 會員管理（限全域 admin）：建立帳號、停用、重設密碼、設定管理員。看不到任何帳本內容。 */
import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2, Pencil, ShieldAlert, UserPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'

import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  editUserInput,
  newUserInput,
  useAdminUsers,
  useCreateUser,
  useUpdateUser,
  type AdminUser,
  type EditUserInput,
  type NewUserInput,
} from '@/features/admin/api'
import { useSession } from '@/features/auth/session'
import { applyServerErrors, isValidationError } from '@/lib/form-errors'
import { formatDateTime } from '@/lib/format'
import { errorMessage } from '@/lib/query'

const ROLE_TEXT = { admin: '管理員', member: '一般會員' } as const

function FieldError({ message }: { message?: string }) {
  return message ? <p className="text-destructive text-xs">{message}</p> : null
}

function RoleSelect({ id, value, onChange, disabled }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="member">一般會員</SelectItem>
        <SelectItem value="admin">管理員（可管理會員帳號）</SelectItem>
      </SelectContent>
    </Select>
  )
}

function CreateUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateUser()
  const empty: NewUserInput = { username: '', name: '', email: '', password: '', role: 'member' }
  const form = useForm<NewUserInput>({ resolver: zodResolver(newUserInput), defaultValues: empty })
  const { errors } = form.formState
  useEffect(() => {
    if (open) {
      form.reset(empty)
      create.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const onSubmit = form.handleSubmit((data) =>
    create.mutate(data, {
      onSuccess: () => onOpenChange(false),
      onError: (e) => applyServerErrors(e, form.setError, ['username', 'name', 'email', 'password', 'role']),
    }),
  )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新增會員</DialogTitle>
          <DialogDescription>會自動建立他的個人帳本。請用安全的方式把初始密碼告訴對方，並請他登入後修改。</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="nu-username">帳號</Label>
              <Input id="nu-username" autoComplete="off" aria-invalid={!!errors.username} {...form.register('username')} />
              <FieldError message={errors.username?.message} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="nu-name">名稱</Label>
              <Input id="nu-name" autoComplete="off" placeholder="預設同帳號" aria-invalid={!!errors.name} {...form.register('name')} />
              <FieldError message={errors.name?.message} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="nu-email">Email（選填，可用來登入與接受邀請）</Label>
            <Input id="nu-email" type="email" autoComplete="off" aria-invalid={!!errors.email} {...form.register('email')} />
            <FieldError message={errors.email?.message} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="nu-password">初始密碼</Label>
              <Input id="nu-password" type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...form.register('password')} />
              <FieldError message={errors.password?.message} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="nu-role">身分</Label>
              <Controller control={form.control} name="role" render={({ field }) => <RoleSelect id="nu-role" value={field.value} onChange={field.onChange} />} />
            </div>
          </div>
          {create.error && !isValidationError(create.error) && (
            <p role="alert" className="text-destructive text-sm">
              {errorMessage(create.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Loader2 className="animate-spin" />}
              建立
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditUserDialog({ user, isSelf, onClose }: { user: AdminUser | null; isSelf: boolean; onClose: () => void }) {
  const update = useUpdateUser()
  const form = useForm<EditUserInput>({ resolver: zodResolver(editUserInput) })
  const { errors } = form.formState
  useEffect(() => {
    if (user) {
      form.reset({ name: user.name, email: user.email ?? '', role: user.role, is_active: user.is_active, password: '' })
      update.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])
  const onSubmit = form.handleSubmit(({ password, ...data }) =>
    update.mutate(
      { id: user!.id, data: password ? { ...data, password } : data },
      { onSuccess: onClose, onError: (e) => applyServerErrors(e, form.setError, ['name', 'email', 'role', 'is_active', 'password']) },
    ),
  )
  return (
    <Dialog open={!!user} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>編輯會員</DialogTitle>
          <DialogDescription>{user?.username}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="eu-name">名稱</Label>
              <Input id="eu-name" aria-invalid={!!errors.name} {...form.register('name')} />
              <FieldError message={errors.name?.message} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="eu-email">Email</Label>
              <Input id="eu-email" type="email" aria-invalid={!!errors.email} {...form.register('email')} />
              <FieldError message={errors.email?.message} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="eu-role">身分</Label>
            <Controller
              control={form.control}
              name="role"
              render={({ field }) => <RoleSelect id="eu-role" value={field.value} onChange={field.onChange} disabled={isSelf} />}
            />
            <FieldError message={errors.role?.message} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="eu-password">重設密碼（留空 = 不變更）</Label>
            <Input id="eu-password" type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...form.register('password')} />
            <FieldError message={errors.password?.message} />
          </div>
          <div className="flex items-center gap-2">
            <Controller
              control={form.control}
              name="is_active"
              render={({ field }) => <Switch id="eu-active" checked={field.value} onCheckedChange={field.onChange} disabled={isSelf} />}
            />
            <Label htmlFor="eu-active" className="font-normal">
              啟用（停用後無法登入，他的帳本資料保留）
            </Label>
          </div>
          {update.error && !isValidationError(update.error) && (
            <p role="alert" className="text-destructive text-sm">
              {errorMessage(update.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending && <Loader2 className="animate-spin" />}
              儲存
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AdminUsersPage() {
  const { isAdmin, user: me } = useSession()
  const users = useAdminUsers(isAdmin)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<AdminUser | null>(null)

  if (!isAdmin)
    return (
      <Card>
        <EmptyState title="需要管理員權限" description="只有管理員可以管理會員帳號" action={<ShieldAlert className="text-muted-foreground size-6" />} />
      </Card>
    )

  return (
    <>
      <PageHeader
        title="會員管理"
        description="管理可以登入的帳號；管理員看不到任何人的帳本內容"
        actions={
          <Button onClick={() => setCreating(true)}>
            <UserPlus /> 新增會員
          </Button>
        }
      />
      <Card className="py-0">
        {users.error ? (
          <ErrorState error={users.error} onRetry={() => users.refetch()} />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>會員</TableHead>
                  <TableHead className="hidden md:table-cell">Email</TableHead>
                  <TableHead>身分</TableHead>
                  <TableHead>狀態</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">帳本數</TableHead>
                  <TableHead className="hidden lg:table-cell">建立時間</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.isLoading
                  ? Array.from({ length: 3 }, (_, i) => (
                      <TableRow key={i}>
                        <TableCell colSpan={7}>
                          <Skeleton className="h-5 w-full" />
                        </TableCell>
                      </TableRow>
                    ))
                  : users.data?.map((u) => (
                      <TableRow key={u.id} className={u.is_active ? undefined : 'opacity-60'}>
                        <TableCell>
                          <div className="flex items-center gap-2 font-medium">
                            {u.name}
                            {u.id === me?.id && <Badge variant="outline">你</Badge>}
                          </div>
                          <div className="text-muted-foreground text-xs">{u.username}</div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">{u.email ?? '—'}</TableCell>
                        <TableCell>
                          <Badge variant={u.role === 'admin' ? 'default' : 'secondary'}>{ROLE_TEXT[u.role]}</Badge>
                        </TableCell>
                        <TableCell>{u.is_active ? <Badge variant="success">啟用</Badge> : <Badge variant="outline">已停用</Badge>}</TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{u.ledger_count}</TableCell>
                        <TableCell className="text-muted-foreground hidden text-sm lg:table-cell">{formatDateTime(u.created_at)}</TableCell>
                        <TableCell>
                          <Button variant="ghost" size="icon-sm" aria-label={`編輯 ${u.name}`} onClick={() => setEditing(u)}>
                            <Pencil />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
      <CreateUserDialog open={creating} onOpenChange={setCreating} />
      <EditUserDialog user={editing} isSelf={editing?.id === me?.id} onClose={() => setEditing(null)} />
    </>
  )
}
