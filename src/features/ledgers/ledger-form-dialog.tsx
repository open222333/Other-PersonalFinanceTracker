import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { applyServerErrors, isValidationError } from '@/lib/form-errors'
import { CURRENCIES, CURRENCY_LABEL } from '@/lib/money'
import { errorMessage } from '@/lib/query'

import { useCreateLedger } from './api'
import { ledgerInput, type LedgerInput } from './schema'

const EMPTY: LedgerInput = { name: '', base_currency: 'TWD' }

/** 新增帳本（建立者為擁有者，之後可邀請其他人共用） */
export function LedgerFormDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateLedger()
  const form = useForm<LedgerInput>({ resolver: zodResolver(ledgerInput), defaultValues: EMPTY })
  const { errors } = form.formState

  useEffect(() => {
    if (open) {
      form.reset(EMPTY)
      create.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const onSubmit = form.handleSubmit((data) =>
    create.mutate(data, {
      onSuccess: () => onOpenChange(false),
      onError: (e) => applyServerErrors(e, form.setError, ['name', 'base_currency']),
    }),
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>新增帳本</DialogTitle>
          <DialogDescription>例如家庭共用、旅行基金。建立後可在「帳本設定」邀請其他人一起記帳。</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ledger-name">帳本名稱</Label>
            <Input id="ledger-name" autoComplete="off" aria-invalid={!!errors.name} {...form.register('name')} />
            {errors.name && <p className="text-destructive text-xs">{errors.name.message}</p>}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ledger-currency">本位幣</Label>
            <Controller
              control={form.control}
              name="base_currency"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="ledger-currency" className="w-full">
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
            <p className="text-muted-foreground text-xs">總覽、報表以本位幣彙總；外幣帳戶以匯率換算</p>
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
