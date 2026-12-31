# 待辦事項

> 本檔只存放在 `doc/todo` 分支（不在 `main`）；更新待辦時在這個分支 commit。

已完成的階段見 `main` 分支 `README.md` 的進度表；架構與規格見 `CLAUDE.md`。

## 正式上線前（程式可處理的項目）

網站已上線（https + 推送後自動部署），但資料仍是 mock，重新整理就消失。M2 後端已完成（`backend/`），尚未部署：啟用方式見 README「Docker」。本節只列 repo 內程式能處理的項目；伺服器與主控台的設定見下一節。

**順序**：A（M1.5 ✅ → M2 ✅）→ B、C 一起做 → C 的還原測試通過後才開始記真實的帳。

### A. 後端與登入（M1.5、M2，細項見下方「多會員與帳本」與「其他」）

- [x] 登入：argon2 密碼雜湊、JWT（`JWT_SECRET` 未設定或太短時後端拒絕啟動）、修改密碼（舊 token 失效）、登入失敗次數限制（同帳號 + IP 5 次 / 15 分鐘，記在記憶體）
- [x] 建立第一個管理員的指令 `python -m app.scripts.create_admin`（密碼在終端機詢問），正式環境沒有任何預設帳密
- [x] mock 模式時頁面顯示「示範模式：資料不會保存」橫幅（`DemoBanner`；登入頁與 App 內都會顯示）
- [ ] 目前上線的網站是 mock 模式，`admin` / `admin` 任何人都能登入 → 開啟 Cloudflare Access 前先留意
- [x] CI 檢查正式建置不含 mock 程式碼（`.github/workflows/ci.yml` + `npm run check:bundle`）

### B. 部署設定

- [x] docker-compose 加入 `api`、`db`（PostgreSQL 17）：資料放 named volume、`db` 不對外開埠、healthcheck、`api` 等 `db` 就緒才啟動；兩者在 profile `backend`，`.env` 設 `COMPOSE_PROFILES=backend` 才啟動
- [ ] **後端映像檔尚未實際建置驗證**（開發環境沒有 Docker）：在本機或伺服器跑一次 `docker compose --profile backend build api` 與 `up`，確認 `alembic upgrade head`、健康檢查、`create_admin` 正常
- [x] `.env.example` 列出所有變數（`JWT_SECRET`、`POSTGRES_PASSWORD` 等，值留空）；`.env` 已在 `.gitignore`；正式建置固定 `VITE_API_MOCK=false`
- [ ] **把部署流程納入 repo**：目前自動部署的設定不在 repo 內 → 改為 `.github/workflows/`，步驟：建置 → 備份 → `alembic upgrade head` → 換新版 → 健康檢查（`/api/v1/health`），失敗自動回到上一版
- [ ] 推 tag（`v*`）才部署；推 `main` 只跑檢查（`ci.yml` 已含前端檢查與後端 ruff / `alembic check` / pytest）
- [ ] 在 GitHub Actions 建置映像檔並推到 GHCR，伺服器只 `docker compose pull`（1 GB 主機不在本機建置）
- [x] 1 GB 主機的資源設定：PostgreSQL 調小記憶體參數（`shared_buffers=64MB` 等）、uvicorn 單一 worker、compose 設定記憶體上限（web 64 MB、api 256 MB、db 256 MB；上線後依實際用量調整）
- [x] nginx 安全標頭：X-Frame-Options、X-Content-Type-Options、Referrer-Policy、Permissions-Policy、隱藏版本號（`docker/security-headers.conf`）
- [ ] nginx：取得 Cloudflare 後的真實 IP（`set_real_ip_from` Cloudflare 網段、`CF-Connecting-IP`）；Cloudflare 設為 Full (strict) 後再加 HSTS、CSP
- [ ] （選用）後端驗證 Cloudflare Access 的 JWT（`Cf-Access-Jwt-Assertion`），即使有人繞過 Cloudflare 直連也進不來

### C. 資料保護（放進真實資料之前必須完成）

- [ ] 每日備份腳本：`pg_dump -Fc`、檔名含日期、保留天數（例如 14 天），以 cron / systemd timer 或 compose 內的備份服務執行
- [ ] 備份上傳到伺服器以外（rclone，支援 OCI Object Storage、Google Drive），上傳前先加密（財務資料）；雲端憑證只放伺服器
- [ ] 還原腳本與還原驗證：還原到暫時的資料庫並檢查筆數；README 寫明手動還原步驟；可排程定期自動演練
- [x] 正式資料庫不含 mock 範例資料：後端沒有任何範例資料，新帳本只建立預設分類，真實帳戶以匯入或手動建立

## 正式上線前（伺服器與主控台設定，非程式）

### 現在就能做

- [ ] Cloudflare SSL/TLS 模式設為 **Full (strict)**（Cloudflare 主控台）
- [ ] 伺服器的 80 / 443 只允許 Cloudflare 的 IP 連入，避免繞過 Cloudflare 直連；Cloudflare 網段會變動，需定期更新
- [ ] 開啟 Ubuntu 自動安全更新（`unattended-upgrades`）
- [ ] SSH 只允許金鑰登入、關閉密碼登入（先確認自己是用金鑰登入，避免把自己鎖在外面）
- [ ] **Cloudflare Access**：在網站前面加一層登入（Email 驗證碼或 Google），只允許自己的帳號（Cloudflare Zero Trust 主控台）

### 後端完成時（配合上一節 B、C）

- [ ] 在伺服器建立 `.env`，填入 `JWT_SECRET`（`openssl rand -hex 32`）、資料庫密碼等機密；權限設為只有部署帳號可讀
- [ ] GitHub repo 設定部署用的 Secrets（SSH 金鑰、主機位址等）與 GHCR 權限；伺服器登入 GHCR 以拉取映像檔
- [ ] 建立異地備份空間（OCI Object Storage bucket 或 Google Drive 資料夾）與存取憑證，在伺服器設定 rclone；保存好備份的加密金鑰（遺失就無法還原）
- [ ] 在伺服器啟用每日備份排程，確認第一份備份已上傳到異地
- [ ] **實際還原一次**：從異地下載備份、還原到另一個資料庫，確認資料完整；通過後才開始記真實的帳
- [ ] 主機記憶體：若 1 GB 在加入 PostgreSQL 後仍不夠，升級主機規格
- [ ] 建立第一個管理員帳號：`docker compose exec api python -m app.scripts.create_admin --username <帳號> --email <Email>`

## 待決定

- [ ] **股票功能範圍**：完整追蹤持股（M3），或只新增「股利」收入分類
- [ ] **市場**：預設台股 + 美股（含 ETF）；是否需要基金、加密貨幣
- [ ] **成本計算**：預設加權平均成本；或改用 FIFO
- [ ] **順序**：預設 匯率 → 股票 → 收益總覽；手機版面修正要不要先做

## 多會員與帳本（M1.5，規格見 CLAUDE.md §5.1）✅

前端 + mock 已完成；M2 後端已照 mock 的端點實作，隔離測試見 `backend/tests/test_ledgers.py`。

- [x] Mock：資料以帳本隔離（每個帳本一份 book），端點移到 `/ledgers/{ledger_id}/…`，非成員 404、角色不足 403
- [x] Mock：會員、帳本、成員、邀請、會員管理、修改密碼、註冊（預設關閉）；新會員自動建立個人帳本與預設分類
- [x] 前端：帳本切換器（側欄頂端）、目前帳本存在 store、query key 含帳本 id、切換時清掉屬於原帳本的篩選
- [x] 前端：權限改由帳本角色（owner / editor / viewer）決定
- [x] 前端：「成員與共用」頁（名稱、本位幣、成員與角色、邀請、退出 / 移交 / 刪除）
- [x] 前端：「我的帳號」頁（修改密碼、帳本邀請、我的帳本、外觀）；「會員管理」頁（admin）
- [x] 共用帳本顯示「記帳人」（`created_by`，由後端依登入者設定）
- [x] 匯入匯出、備份以帳本為單位；還原限擁有者
- [x] 測試：30 個帳本端點的隔離（非成員 → 404）與角色（→ 403）
- [ ] 待決定：註冊方式（目前預設由 admin 建立帳號）、是否需要跨帳本合併淨資產（目前不做）
- [x] M2：資料表主鍵用 UUID；還原備份一律重新產生 id 並改寫參照（可還原到別的帳本，見 CLAUDE.md §5.1 第 7 點）

## 銀行交易明細匯入

在現有的收支 CSV 匯入之上，加入「銀行格式」：自動辨識各銀行網銀匯出的檔案，轉成系統格式後走同一套預覽 → 匯入流程。

- [x] 通用引擎：自動尋找標題列、支出 / 存入分欄、民國年日期、摘要 → 對象、多個備註欄合併、忽略餘額等欄位、選擇匯入帳戶與預設分類、依欄名辨識銀行
- [ ] 中信、玉山：目前依公開資料的欄名辨識（**未驗證**；中信資料來自企業網銀）→ 收到實際檔案後校正並加測試
- [ ] 元大：尚無可靠欄位資料，目前走通用規則
- [ ] 玉山 XML 格式
- [ ] 支援 Excel（`.xls` / `.xlsx`）：多數網銀匯出 Excel，需選定解析套件（後端 M2 以 Python 處理較合適）
- [ ] 摘要關鍵字 → 分類的對應規則（例如「全聯」→ 日用品），可自訂
- [ ] 跨行轉帳辨識：同一筆轉帳出現在兩個帳戶的明細時，合併成一筆轉帳，避免重複
- [ ] 第一批：**中國信託、元大、玉山**的專屬規則與驗證（等待實際匯出檔樣本，見下方）
- [ ] 其餘銀行（之後依需要）：國泰世華、台新、富邦、永豐、兆豐、第一、華南、合作金庫、彰化、臺灣銀行、土地銀行、聯邦、新光、凱基、遠東商銀、LINE Bank、將來銀行、樂天銀行
- [ ] 信用卡帳單 / 刷卡明細（各銀行格式不同；PDF 電子帳單另行評估）

### 需要的樣本

每家銀行、每種明細（台幣存款、外幣存款、信用卡）各一份網銀匯出的原始檔，保留原本的檔名、副檔名與編碼（不要另存）。姓名、帳號、餘額可以先改成假資料，但**標題列與欄位順序不要動**。樣本放在 `private-samples/`（已加入 `.gitignore`，不會被 commit）。

## 手機 / 平板版面

- [x] 收支明細：手機改為清單（左側分類 + 對象、下方帳戶，右側金額，依日期分組，點擊編輯）
- [x] 收支明細：平板（< 1280px）預設隱藏「類型」「對象 / 備註」欄，確保金額欄可見；可在「欄位」選單打開
- [x] 帳戶頁：手機上資產 / 負債 / 淨資產三張卡片縮成一排

## 匯率（原 M4，提前）

- [x] 匯率表 `fx_rates`（後端；遷移寫入預設參考匯率，管理員以 `PUT /fx-rates` 手動輸入）
- [ ] 匯率管理頁面（目前只有 API）；總覽 / 帳戶頁顯示後端回傳的 `missing_fx_rates`（查不到匯率、未計入的幣別）
- [ ] 每日自動抓取匯率（M4）
- [ ] 收支以交易日匯率換算；餘額、淨資產以最新匯率換算
- [ ] 跨幣別轉帳顯示實際成交匯率
- [ ] 海外刷卡：收支可記錄原幣別與原幣金額（只記錄，不影響帳）

## 股票（M3）

- [ ] 標的、買賣交易（手續費、證交稅）、現金 / 股票股利、分割
- [ ] 持股、平均成本、已實現 / 未實現損益；股價先手動輸入
- [ ] 買賣、股利自動在交割戶產生收支
- [ ] `PriceProvider` 介面化，之後可換成 StockPulse（見下方）
- [ ] 總覽新增「投資與利息收益」（利息 + 股利 + 已實現損益）

## 與 StockPulse 串接

StockPulse（`Other-StockPulse`）：公開的台股資訊網站（證交所、櫃買、公開資訊觀測站資料 + 新聞），FastAPI + PostgreSQL。
原則：**兩個系統獨立，只由 PFT 後端向 StockPulse 讀取公開資料**；PFT 的持股、金額不送進 StockPulse。

### StockPulse 需要先做（在 StockPulse repo 處理）

- [ ] 股票主檔與每日收盤價匯入（證交所、櫃買 OpenAPI）
- [ ] 對外端點：股票主檔搜尋（代號、名稱、市場）、批次收盤價（多個代號 × 日期區間）
- [ ] 除權息 / 分割 / 減資行事曆與端點
- [ ] （選用）給 PFT 的唯讀 API key

### PFT 端

- [ ] 兩邊各寫一份 `docs/stockpulse-integration.md`：端點、欄位、錯誤格式
- [ ] 股票識別統一用「市場 + 代號」（`TWSE` / `2330`、`TPEX` / `6488`），沿用 StockPulse 的市場代碼
- [ ] 價格以字串傳遞；日期為台北時間交易日 `YYYY-MM-DD`
- [ ] `StockPulseProvider`：台股報價；美股、匯率另找來源
- [ ] 新增交易時，代號自動帶出名稱
- [ ] 依除息日持股產生「待確認股利」，使用者確認後入帳；分割 / 減資調整持股
- [ ] 持股頁連結到 StockPulse 個股頁
- [ ] （選用）持股同步為 StockPulse 自選股，需使用者手動開啟

### 注意

- 由 PFT 後端呼叫 StockPulse，不從瀏覽器直接呼叫（避免 CORS 與跨系統憑證）
- PFT 收不到 StockPulse 的 outbound webhook（只接受 https 且不可指向本機 / 內網）：改用定時抓取；公告通知直接用 StockPulse 自己的通知
- Docker 埠號衝突：兩邊預設都用 8080 / 8000 / 5432，PFT 改用 8081 / 8001 / 5433，並以共用的 Docker 網路連到 StockPulse API
- M2 後端可參考 StockPulse 的登入（JWT + 角色）、設定、Alembic、Docker 結構，但不需要 pgvector；資料庫分開

## 其他

- [x] M2：FastAPI + PostgreSQL 後端，前端改接真實 API（mock 的端點與驗證即規格）
- [ ] M5：預算、定期收支、資料庫備份（`pg_dump`）
- [x] 清理已合併的分支 `feat/m0-m1-frontend`、`feat/data-import-export`

## 優化待辦（自動檢查）

最後檢查：2027-01-01（台北時間），對應 commit：03849ea

> 由排程自動檢查產生；已列在上方章節的事項不重複（例如 mock 橫幅、CI、nginx 安全標頭、手機版面、分類對應規則）。
> 2026-12-26、2026-12-29、2027-01-01：依序檢查 b8ffa53..43ce8c9、43ce8c9..cdb9783、cdb9783..03849ea；結果原記在本機的 `docs/優化待辦事項.md`，2027-01-01 併入本檔（標「原 M-／B-」者）。

### 優化

- [ ] **登入 token 存在 localStorage**，上線後遇到 XSS 可直接被讀走（補充「A. 後端與登入」）— 檔案：`src/features/auth/store.ts:27`、`src/api/client.ts:67` — 建議：M2 登入改用 httpOnly + Secure + SameSite cookie（client 改 `credentials: 'include'`，寫入請求加 CSRF 防護）；若維持 Bearer，至少用短效 access token + refresh，並配合 B 的 CSP — 優先度：高 — 加入：2026-12-13
- [x] **mock 驗證缺少欄位長度上限**（已處理：`validate.ts` 的 `MAX_LEN`，以字元數計算，並加測試）：前端限制對象 100、備註 500、標籤 200、分類名 30、帳戶名 50 字，但 mock（即 M2 規格）沒有檢查，後端照抄會漏 — 檔案：`src/api/mock/validate.ts:20-113`、`src/features/transactions/schema.ts:51-53`、`src/features/categories/schema.ts:8`、`src/features/accounts/schema.ts:33` — 建議：mock 補上相同上限並回 422，CLAUDE.md §7 註明 — 優先度：中 — 加入：2026-12-13
- [x] **匯入預覽的金額一律以 TWD 格式顯示**（已處理：預覽列帶 `currency`），與下方「金額以帳戶幣別顯示」說明不符，外幣帳戶會顯示成台幣符號 — 檔案：`src/pages/data.tsx:285,299`、`src/api/mock/data-io.ts:306-314` — 建議：`ImportRow.data` 加 `currency`（後端依帳戶帶出），前端 `formatMoney(d.amount, d.currency)` — 優先度：中 — 加入：2026-12-13
- [x] **還原備份沒有檔案大小上限**（已處理：前端 `BACKUP_MAX_BYTES` 20 MB；nginx `/api/` 上限 25 MB）：CSV 有 `IMPORT_LIMITS.maxBytes`，JSON 備份直接 `JSON.parse`，大檔會卡住頁面 — 檔案：`src/pages/data.tsx:539-552` — 建議：前端先檢查大小並提示；M2 後端與 nginx 設定 request body 上限（`client_max_body_size`） — 優先度：中 — 加入：2026-12-13
- [ ] **型別安全設定未明寫**（`"strict": true` 已加上；剩非空斷言 `!`）：`tsconfig.app.json` 沒有 `"strict": true`（依賴 TypeScript 新版預設），另有多處非空斷言 `!` — 檔案：`tsconfig.app.json`、`src/pages/transactions.tsx:301,383`、`src/pages/data.tsx:122,353,618`、`src/pages/accounts.tsx:220` — 建議：明寫 `strict`，考慮加 `noUncheckedIndexedAccess`；`find(...)!` 改成有預設值或提早 return — 優先度：中 — 加入：2026-12-13
- [ ] **表單錯誤訊息沒有連到欄位（無障礙）**：只有 `aria-invalid`，螢幕閱讀器讀不到錯誤內容 — 檔案：`src/features/transactions/transaction-form-dialog.tsx:58`、`src/features/accounts/account-form-dialog.tsx:70,115,130,135`、`src/features/categories/category-manager.tsx:63,87`、`src/pages/login.tsx:68,79` — 建議：錯誤 `<p>` 給 id，輸入框加 `aria-describedby`；與下方「表單欄位模板化」一起做 — 優先度：中 — 加入：2026-12-13
- [x] **資料表列點擊只支援滑鼠**（已處理：列可用 Tab 聚焦、Enter / Space 開啟）：鍵盤使用者無法以 Enter 開啟編輯 — 檔案：`src/components/data-table/data-table.tsx:131-137` — 建議：有 `onRowClick` 時列加 `tabIndex={0}` 與 Enter / Space 處理，或把主要欄位做成按鈕 — 優先度：低 — 加入：2026-12-13
- [x] **金額顯示以 `Number()` 轉換**（已處理：字串直接交給 `Intl.NumberFormat`，`isNegative` 改判斷字串）：`AMOUNT_RE` 允許 14 位整數 + 2 位小數（16 位有效數字），超過 double 精度時顯示會失真 — 檔案：`src/lib/money.ts:50,61` — 建議：`Intl.NumberFormat.format()` 直接傳字串（ES2023 支援精確小數）；`isNegative` 改判斷字串開頭 `-` — 優先度：低 — 加入：2026-12-13
- [ ] **總覽在前端計算比較百分比與資產占比**，與 CLAUDE.md §6-4「前端不對金額做計算」不一致 — 檔案：`src/pages/dashboard.tsx:58-65,199` — 建議：`/dashboard/summary` 回傳 `month_income_change_pct` 等欄位與 `assets_by_type[].share`，前端只顯示 — 優先度：低 — 加入：2026-12-13
- [ ] **帳戶頁為了三個總計呼叫整個總覽 API** — 檔案：`src/pages/accounts.tsx:31-63` — 建議：`GET /accounts` 回應加 `totals`（資產、負債、淨資產、使用的匯率），或另開輕量端點；M2 設計 API 時一併決定 — 優先度：低 — 加入：2026-12-13
- [x] **mock 刪除不存在的資料回 204**（規格應為 404；M1.5 重寫端點時已改為 404，並加測試）— 檔案：`src/api/mock/index.ts:81-87,159-163` — 建議：先檢查存在再刪除，並補測試，避免 M2 照抄 — 優先度：低 — 加入：2026-12-13
- [x] **localStorage 鍵名不一致、未依使用者區分**（已處理：`pft:tx-last:{帳號}:{帳本}`、`pft:table:{id}:columns`，舊鍵自動搬移）：`tx:last`、`table:*:columns` 與 `pft:auth`、`pft:theme` 前綴不同；`tx:last` 記住的帳戶 id 在切換帳號 / 帳本（M1.5）後會帶到別人的帳本 — 檔案：`src/features/transactions/transaction-form-dialog.tsx:45`、`src/components/data-table/data-table.tsx:48,63` — 建議：統一 `pft:` 前綴，`tx:last` 的 key 含使用者 / 帳本 id，登出時清除 — 優先度：低 — 加入：2026-12-13
- [x] **打包體積警告門檻被調高**（已處理：最大 chunk 429 kB，已移除 `chunkSizeWarningLimit` 改回預設 500 kB），可能掩蓋 chunk 過大 — 檔案：`vite.config.ts:19`（`chunkSizeWarningLimit: 800`）— 建議：用 `rollup-plugin-visualizer` 檢查一次，必要時以 `manualChunks` 拆出 recharts / radix，再把門檻調回預設 — 優先度：低 — 加入：2026-12-13
- [x] **mock 總覽重複掃描全部收支**（已處理：先依月份分組；單一帳戶只算該帳戶的餘額）：`inMonth` 每個月重掃一次（共 8 次），`accountOut` 單筆也重算全部餘額 — 檔案：`src/api/mock/finance.ts:81-89`、`src/api/mock/index.ts:49-53` — 建議：mock 先依月份分組一次；M2 後端以 SQL `GROUP BY` 計算，不要照搬迴圈寫法 — 優先度：低 — 加入：2026-12-13
- [x] **未使用的模板元件**（已刪除） — 檔案：`src/components/charts/heatmap.tsx`（沒有任何引用）— 建議：刪除，或等報表（M4）需要時再加回 — 優先度：低 — 加入：2026-12-13
- [ ] **登入失敗限制的記憶體不會釋放，也只有「帳號 + IP」一組上限**（原 B-1）：`_prune` 用 `self._failures[key]`（`defaultdict`），每次登入（含 `retry_after` 查詢）都替新的「帳號|IP」建一個空 deque，時間窗過了也不移除；隨便換帳號名稱打登入就能讓這個 dict 一直長大（api `mem_limit 256m`）。另外沒有「同一 IP 試很多帳號」「同一帳號從很多 IP 試」的上限，擋不住撒密碼式攻擊 — 檔案：`backend/app/services/rate_limit.py`（`_prune`）、`backend/app/routers/auth.py` `login` — 建議：`_prune` 後 deque 空了就 `pop`，`retry_after` 改用 `.get()` 不新增 key；比照 StockPulse `backend/src/api/throttle.py` 加上 IP、帳號兩組上限（三組 key 各自計數）。這套 FastAPI 登入節流兩個專案都有，可抽成 Template — 優先度：中 — 加入：2026-12-29
- [ ] **修改密碼的「目前的密碼」沒有次數限制**（原 B-2）：拿到 token 的人可以無限次嘗試目前的密碼（每次一個 argon2 比對，也吃 CPU）；StockPulse 對同一動作有 `password:user:{id}` 的限制 — 檔案：`backend/app/routers/auth.py` `change_password` — 建議：失敗時用同一個 limiter 記 `password:{user_id}`，達上限回 429；成功時清除 — 優先度：低 — 加入：2026-12-29
- [ ] **批次刪除沒有 id 數量上限**（原 B-3）：body 上限 25 MB（nginx），可以帶數十萬個 id 組成一個超長的 `IN` 查詢 — 檔案：`backend/app/routers/finance.py` `bulk_delete`（mock 對應端點同） — 建議：上限例如 500（列表一頁最多 100 筆），超過回 422；mock 與前端測試同步（mock 是規格，CLAUDE.md §1） — 優先度：低 — 加入：2026-12-29
- [ ] **匯率查詢沒有對應的索引**（原 B-4）：只有 `UNIQUE(date, base, quote)`；`WHERE quote='TWD' AND base IN (…) DISTINCT ON (base) ORDER BY base, date DESC` 用不到它。每次總覽、收支列表（`summary`）都會查，M4 每日自動抓匯率後資料會持續變多 — 檔案：`backend/app/models/__init__.py` `FxRate`、`backend/app/services/finance.py` `latest_rates` — 建議：唯一鍵改成 `(base, quote, date)` 或另加 `(base, quote, date DESC)` 索引，附 Alembic 遷移（CI 會跑 `alembic check`） — 優先度：低 — 加入：2026-12-29

### 重複功能

- [ ] **CRUD hooks 結構幾乎相同**：`useXxx` / `useXxxMap` / `useSaveXxx` / `useDeleteXxx` 在三個 feature 各寫一次 — 檔案：`src/features/accounts/api.ts`、`src/features/categories/api.ts`、`src/features/transactions/api.ts` — 建議：M3（標的、交易、股利）之前抽出共用工廠（例如 `createResourceHooks({ base, keys, messages })`）或 `useIdMap` 等小工具，並更新 README「新增資源」 — 優先度：中 — 加入：2026-12-13
- [x] **帳戶下拉選單寫了三次，標示方式還不一致**（已處理：共用 `accountLabel()`，統一為「（已封存）」）（`［已封存］` vs `（已封存）`）— 檔案：`src/features/transactions/transaction-form-dialog.tsx:56,194-205,218-231`、`src/pages/data.tsx:407-420`、`src/pages/transactions.tsx:114,118` — 建議：`features/accounts/account-select.tsx` + 共用 `accountLabel()` — 優先度：中 — 加入：2026-12-13
- [x] **月份 / 日期工具重複**（已處理：mock 改用 `@/lib/date`）：`shiftMonth` 兩份，mock 的 `pad` / `ymd` 與 `lib/date.ts` 的 `toYmd` 相同 — 檔案：`src/lib/date.ts:2-18`、`src/api/mock/finance.ts:60-64`、`src/api/mock/db.ts` — 建議：mock 改 import `@/lib/date`（mock 已共用 `lib/csv`） — 優先度：低 — 加入：2026-12-13
- [ ] **常數在前端與 mock 各定義一份**：帳戶類型、幣別、收支類型、類型中文名、本位幣 — 檔案：`src/api/mock/validate.ts:7-9`、`src/api/mock/db.ts:8-10,51`、`src/api/mock/data-io.ts:24`、`src/lib/money.ts:5-7`、`src/features/*/schema.ts` — 建議：mock 直接 import 前端常數，新增幣別時只改一處 — 優先度：低 — 加入：2026-12-13
- [ ] **分類路徑字串兩份實作**（分隔符分別是 `/` 與 ` › `）— 檔案：`src/api/mock/data-io.ts:38-44`、`src/features/categories/schema.ts:57-63` — 建議：共用一個函式，分隔符當參數 — 優先度：低 — 加入：2026-12-13
- [ ] **分類下拉、期間下拉各寫兩次** — 檔案：分類 `src/features/transactions/transaction-form-dialog.tsx:243-254`、`src/pages/data.tsx:428-439`；期間 `src/pages/transactions.tsx:296-316`、`src/pages/data.tsx:140-151` — 建議：`CategorySelect`、`PeriodSelect` 元件 — 優先度：低 — 加入：2026-12-13
- [ ] **「標籤：值」列元件寫兩份**（原 M-2）：M1.5 新增的兩頁各自定義同一個 `Row` — 檔案：`src/pages/ledger.tsx` `Row`、`src/pages/account.tsx` `Row` — 建議：移到 `src/components/common/`（例如 `info-row.tsx`）共用 — 優先度：低 — 加入：2026-12-26
- [ ] **欄位錯誤元件又多一份**（原 M-3）：與 `transaction-form-dialog.tsx` 的 `FieldError` 相同（「表單欄位寫法不一致」的延伸） — 檔案：`src/pages/admin-users.tsx` `FieldError` — 建議：處理該項時一併收斂到共用元件 — 優先度：低 — 加入：2026-12-26

### 模板化／規範化

- [ ] **表單欄位寫法不一致**：收支表單用 `FieldError` 元件，帳戶、分類、登入表單用行內 `<p className="text-destructive text-xs">`；「非 422 的一般錯誤」區塊在三個 Dialog 重複 — 檔案：見上方無障礙項目，另 `account-form-dialog.tsx:137-141`、`category-manager.tsx:89-93`、`transaction-form-dialog.tsx:290-294` — 建議：`components/common/form-field.tsx`（Label + 控制項 + 錯誤 + aria-describedby）與 `FormError` — 優先度：中 — 加入：2026-12-13
- [x] **收入 / 成功的綠色寫死 7 處**（已處理：`--positive` 色彩變數、`text-positive`）（`text-emerald-600 dark:text-emerald-400`），與圖表的 `TX_TYPE_COLOR` 不同源 — 檔案：`src/features/transactions/tx-display.tsx:38`、`src/pages/dashboard.tsx:117`、`src/pages/transactions.tsx:45`、`src/pages/data.tsx:90,235,382,585` — 建議：在 `index.css` 定義語意色（`--income`、`--success`）或匯出 `TX_TYPE_TEXT_CLASS`，符合 CLAUDE.md「收入 / 支出在所有地方同色」 — 優先度：低 — 加入：2026-12-13
- [ ] **標籤分隔符號不一致**：表單只接受 `,`／`，`，CSV 匯入接受 `,，、;；`，匯出用 `、` — 檔案：`src/features/transactions/schema.ts:109`、`src/api/mock/data-io.ts:97,356`、`transaction-form-dialog.tsx:279`（placeholder） — 建議：`lib/tags.ts` 的 `parseTags` / `formatTags` 共用，表單也接受 `、` — 優先度：低 — 加入：2026-12-13
- [ ] **統計小卡有四種寫法** — 檔案：`src/pages/dashboard.tsx:26-55`（StatCard）、`src/pages/accounts.tsx:31-63`（Totals）、`src/pages/transactions.tsx:43-62`（SummaryBar）、`src/pages/data.tsx:83-99`（Stat） — 建議：共用 `StatItem`（標籤、值、語氣色、載入骨架） — 優先度：低 — 加入：2026-12-13
- [ ] **匯入匯出頁單檔 635 行** — 檔案：`src/pages/data.tsx` — 建議：`FilePicker`、`Section` 移到 `components/common/`；`ImportCard`、`RestoreCard`、`PreviewTable` 移到 `features/data/`，頁面只負責組合（與其他 feature 結構一致） — 優先度：低 — 加入：2026-12-13
- [x] **筆數格式混用**（已處理：`formatCount()`） `toLocaleString('zh-TW')` 與不帶 locale 的 `toLocaleString()` — 檔案：`src/pages/data.tsx:95,183,382,518,554` — 建議：`lib/money.ts` 或 `lib/format.ts` 加 `formatCount()` — 優先度：低 — 加入：2026-12-13
- [ ] **query key 有的用工廠、有的寫字面值**（原 M-1）：同一檔案已有 `myInvitationKeys(userId)`、`dashboardKeys` 等工廠，字面值容易在改 key 結構時漏改 — 檔案：`src/features/ledgers/api.ts`（`['me', 'invitations']`、`['dashboard']`、`['transactions']`） — 建議：全部改用各 feature 的 key 工廠；invalidate 時用工廠的根（例如 `myInvitationKeys.all`） — 優先度：中 — 加入：2026-12-26
- [ ] **帳本設定頁單檔約 500 行**（原 M-4）：帳本資訊、成員、邀請、危險區四張卡片都在同一檔 — 檔案：`src/pages/ledger.tsx` — 建議：卡片移到 `src/features/ledgers/`（`members-card.tsx`、`invite-card.tsx`、`danger-card.tsx`），頁面只組版 — 優先度：低 — 加入：2026-12-26
- [ ] **localStorage key 前綴不一**（原 M-5）：多帳號共用瀏覽器時不易一次清除；登出時只清 auth — 檔案：`features/auth/store.ts`（`pft:auth`）、`features/ledgers/store.ts`（`pft:ledger`）、`components/data-table/data-table.tsx`（`table:` 舊 key 相容）、`components/theme-provider.tsx` — 建議：統一 `pft:` 前綴並集中在一個 `storageKeys.ts`；登出時清除使用者相關的 key（帳本選擇、上次記帳帳戶） — 優先度：低 — 加入：2026-12-26

### 推薦實作功能

- [ ] **對象自動完成**：輸入對象時依歷史紀錄提示，選取後帶出上次的分類 / 帳戶，加快記帳 — 檔案：`src/features/transactions/transaction-form-dialog.tsx:274`；mock / 後端新增 `GET /payees?q=` — 優先度：中 — 加入：2026-12-13
- [ ] **帳戶對帳（餘額調整）**：輸入銀行實際餘額，自動產生差額的調整收支，並記錄最後對帳日；目前只能改期初餘額 — 檔案：`src/pages/accounts.tsx`、`src/api/mock/index.ts` — 優先度：中 — 加入：2026-12-13
- [ ] **指令面板與快捷鍵「記一筆」**：目前指令面板只有導覽與主題 — 檔案：`src/components/layout/command-menu.tsx`、`src/hooks/use-hotkeys.ts` — 建議：加「記一筆」（導向 `/transactions?new=1`）與快捷鍵 N — 優先度：低 — 加入：2026-12-13
- [ ] **刪除後可「復原」**：刪除收支後 toast 提供復原（後端軟刪除或延遲提交），降低誤刪 — 檔案：`src/pages/transactions.tsx:375-392`、`src/features/transactions/api.ts:55-65` — 優先度：低 — 加入：2026-12-13
- [ ] **閒置自動登出與多分頁同步登出**：財務資料在共用電腦上的保護；一個分頁登出時其他分頁一起登出（監聽 `storage` 事件） — 檔案：`src/features/auth/store.ts`、`src/lib/bootstrap.ts` — 優先度：低 — 加入：2026-12-13

### 已完成／已不適用

（尚無）
