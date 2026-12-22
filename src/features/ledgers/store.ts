/** 目前選擇的帳本（記住上次的選擇；實際使用的帳本由 useCurrentLedger 依「我參與的帳本」決定） */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

interface LedgerState {
  ledgerId: string | null
  setLedgerId: (id: string | null) => void
}

export const useLedgerStore = create<LedgerState>()(
  persist(
    (set) => ({
      ledgerId: null,
      setLedgerId: (ledgerId) => set({ ledgerId }),
    }),
    { name: 'pft:ledger', storage: createJSONStorage(() => localStorage) },
  ),
)

/** 帳本內 API 的路徑：/ledgers/{id}/… */
export function ledgerPath(path: string, ledgerId = useLedgerStore.getState().ledgerId) {
  if (!ledgerId) throw new Error('尚未選擇帳本')
  return `/ledgers/${encodeURIComponent(ledgerId)}${path}`
}
