import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

import { useAuth } from '@/features/auth/store'
import { useLedgerStore } from '@/features/ledgers/store'

// 第一次載入 lazy 路由（冷快取）可能超過預設的 1 秒，偶爾造成測試失敗
configure({ asyncUtilTimeout: 3000 })

afterEach(() => {
  cleanup()
  useAuth.getState().clear()
  useLedgerStore.getState().setLedgerId(null)
  localStorage.clear()
})

// jsdom 缺少的瀏覽器 API（Radix / cmdk 會用到）
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
