import { useCallback, useSyncExternalStore } from 'react'

/**
 * 訂閱 CSS media query（例如 '(max-width: 767.98px)'）。
 * 沒有 matchMedia 的環境（測試）一律回傳 false，所以 query 請寫成「符合時才改變預設行為」。
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {}
      const mq = window.matchMedia(query)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== 'undefined' && !!window.matchMedia?.(query).matches),
    () => false,
  )
}

/** 與 Tailwind 斷點一致：md = 768px、xl = 1280px */
export const MOBILE_QUERY = '(max-width: 767.98px)'
export const BELOW_XL_QUERY = '(max-width: 1279.98px)'
