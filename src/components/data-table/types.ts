import '@tanstack/react-table'

declare module '@tanstack/react-table' {
  interface ColumnMeta<TData, TValue> {
    /** 「欄位」選單顯示的名稱 */
    label?: string
    /**
     * 畫面寬度小於 xl（1280px，平板與小筆電）時預設隱藏。
     * 使用者在「欄位」選單手動切換過就以使用者的設定為準。
     */
    hideBelowXl?: boolean
  }
}
