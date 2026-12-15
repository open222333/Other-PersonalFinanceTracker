/**
 * 檢查正式建置（dist/）不含 mock API 程式碼。
 * mock 只在 VITE_API_MOCK=true 時以動態 import 載入（src/lib/bootstrap.ts），
 * 正式建置應該完全移除；若誤設環境變數或改壞 import，任何人都能用 mock 帳號登入。
 *
 * 用法：npm run build && npm run check:bundle
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIST = 'dist/assets'
/** 只出現在 mock 程式碼裡的字串（src/api/mock/index.ts、src/lib/bootstrap.ts） */
const MARKERS = ['mock-token:', '[mock]']

let files
try {
  files = readdirSync(DIST).filter((f) => f.endsWith('.js'))
} catch {
  console.error(`找不到 ${DIST}，請先執行 npm run build`)
  process.exit(1)
}

const hits = files.flatMap((f) => {
  const code = readFileSync(join(DIST, f), 'utf8')
  return MARKERS.filter((m) => code.includes(m)).map((m) => `${f}: ${m}`)
})

if (hits.length) {
  console.error('正式建置含有 mock API 程式碼（檢查 VITE_API_MOCK 與 src/lib/bootstrap.ts）：')
  for (const h of hits) console.error(`  ${h}`)
  process.exit(1)
}
console.log(`OK：${files.length} 個 JS 檔都不含 mock 程式碼`)
