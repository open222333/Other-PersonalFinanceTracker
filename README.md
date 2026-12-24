# Personal Finance Tracker（個人財務管理）

```
個人自架的財務管理系統：收入 / 支出 / 轉帳、帳戶與預算、股票投資（交易、持股、損益、股利），彙整成淨資產與報表
```

- 架構、資料模型、API 與開發階段：見 [`CLAUDE.md`](./CLAUDE.md)
- 前端由 Template-ReactDashboard 模板建立（React + Vite + TypeScript + shadcn/ui）

測試環境：Node 22、Python 3.12、PostgreSQL 17（後端在 [`backend/`](./backend)）

## 目前進度

| 階段 | 內容 | 狀態 |
|---|---|---|
| M0 | 模板改名、關閉訪客模式、移除範例資源 | ✅ |
| M1 | 帳戶、分類、收支明細、總覽（前端 + mock API） | ✅ |
| M1.5 | 多會員與帳本：帳本切換、共用帳本與邀請、帳本角色、會員管理（前端 + mock API） | ✅ |
| M2 | 後端（FastAPI + PostgreSQL）：會員、帳本、帳戶、分類、收支、總覽、匯入匯出；compose 加入 `api`、`db` | ✅ |
| M3 | 股票投資：標的、交易、持股、股利 | 未開始 |
| M4 | 自動報價與匯率、淨資產快照、報表 | 未開始 |
| — | 匯入匯出：收支 CSV、完整備份 JSON（原屬 M5，提前完成） | ✅ |
| M5 | 預算、定期收支、資料庫備份 | 未開始 |

前端可以接**真實後端**（`backend/`，資料存在 PostgreSQL），也可以用前端內建的 **mock API** 單獨開發（`VITE_API_MOCK=true`，記憶體內，重新整理即重置，內含近 6 個月的範例收支）。兩者的端點與回應格式相同：mock 是後端的規格，改 API 時先改 mock 與前端測試，再改後端。

mock 模式的測試帳號（只存在於 `src/api/mock/db.ts`，登入頁不會顯示；密碼與帳號相同）：

| 帳號 | 身分 | 帳本 |
|---|---|---|
| `admin` | 管理員（可管理會員帳號） | 「我的帳本」（含範例收支）、「家庭共用」（擁有者） |
| `amy` | 一般會員 | 「我的帳本」（空白）、「家庭共用」（編輯者） |
| `viewer` | 一般會員 | 「我的帳本」（空白）、「家庭共用」（檢視者，唯讀） |

真實後端沒有任何預設帳號：第一個管理員以 `create_admin` 指令建立（見下方「後端」），其他會員由管理員在「會員管理」建立。

## 功能（M1）

- **總覽**：淨資產（資產 − 負債）、本月收入 / 支出 / 結餘與上月比較、近 6 個月收支圖、本月支出分類、資產配置、最近收支
- **收支明細**：收入、支出、轉帳（含跨幣別轉帳）；依期間、類型、帳戶、分類篩選與搜尋（狀態同步到網址）；篩選結果的收支合計；批次刪除、複製一筆、「儲存並新增下一筆」連續記帳
- **帳戶**：銀行、現金、電子支付、證券交割、信用卡、貸款；餘額由期初餘額 + 收支計算；外幣帳戶以匯率換算到本位幣（TWD）；封存
- **匯入匯出**：收支 CSV 匯入（UTF-8 / Big5 自動判斷，先預覽逐列檢查、略過重複、可自動建立分類）與匯出；完整備份 JSON 下載與還原。格式見 [`docs/data-format.md`](./docs/data-format.md)，範例檔 [`docs/samples/transactions-sample.csv`](./docs/samples/transactions-sample.csv)
- **設定**：收支分類管理（兩層）、外觀、系統資訊
- **多會員與帳本**：每人有獨立帳本，可新增帳本並邀請其他會員共用（對方接受後才加入）；側欄頂端切換帳本；帳本角色為擁有者 / 編輯者 / 檢視者；共用帳本顯示記帳人；「成員與共用」頁管理成員、邀請、移交與刪除；「我的帳號」修改密碼與回覆邀請；管理員在「會員管理」建立與停用帳號（看不到別人的帳本）
- **權限**：全站需登入；帳本內的權限依帳本角色，非成員一律看不到

## 本機執行

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # Vitest
npm run typecheck
npm run lint         # oxlint
npm run build        # 輸出 dist/
npm run check:bundle # 確認正式建置不含 mock 程式碼（CI 也會檢查）
```

推送到 `main` 或開 PR 時，GitHub Actions（`.github/workflows/ci.yml`）會跑前端的 typecheck、lint、test、build 與 `check:bundle`，以及後端的 ruff、`alembic check` 與 pytest（連 PostgreSQL）。

## 後端（`backend/`）

FastAPI + SQLAlchemy 2 + Alembic + PostgreSQL；套件以 [uv](https://docs.astral.sh/uv/) 管理。

```bash
# 1. 本機資料庫（只綁 127.0.0.1）
docker run -d --name pft-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=pft -e POSTGRES_PASSWORD=pft -e POSTGRES_DB=pft postgres:17-alpine
docker exec pft-db createdb -U pft pft_test          # 測試用（會被清空）

# 2. 設定與遷移
cd backend
cp .env.example .env                                 # 填入 JWT_SECRET（openssl rand -hex 32）
uv sync
uv run alembic upgrade head
uv run python -m app.scripts.create_admin --username <帳號> --email <Email>   # 會詢問密碼

# 3. 啟動（http://localhost:8000/api/v1/health）
uv run uvicorn app.main:app --reload

# 4. 前端改接真實後端：根目錄的 .env.development.local 設 VITE_API_MOCK=false，再 npm run dev
#    （Vite 會把 /api 轉到 VITE_API_PROXY_TARGET，預設 http://localhost:8000）

# 測試（TEST_DATABASE_URL 的資料庫會被清空，名稱需含 test）
TEST_DATABASE_URL=postgresql+psycopg://pft:pft@localhost:5432/pft_test uv run pytest
uv run ruff check . && uv run ruff format --check .
```

| 目錄 | 內容 |
|---|---|
| `app/main.py` | FastAPI app；所有端點在 `/api/v1` 底下；正式環境不公開 API 文件 |
| `app/core/` | 設定（環境變數）、資料庫 session、密碼雜湊（argon2）與 JWT、錯誤格式 |
| `app/models/` | SQLAlchemy models（會員、帳本、成員、邀請、帳戶、分類、收支、匯率） |
| `app/deps.py` | 登入者、**帳本成員與角色檢查**（非成員 404、角色不足 403）、JSON body |
| `app/routers/` | `auth`、`ledgers`（帳本 / 成員 / 邀請）、`admin`、`finance`（帳戶 / 分類 / 收支 / 總覽）、`data`（匯入匯出）、`system`（健康檢查、匯率） |
| `app/services/` | 驗證（與 mock 相同的規則與訊息）、餘額與總覽彙總、CSV 匯入匯出、備份還原 |
| `alembic/` | 資料庫遷移；改 models 後 `uv run alembic revision --autogenerate -m "說明"` |
| `tests/` | pytest：帳本隔離（每個帳本端點的 404 / 403）、權限、驗證、計算、匯入匯出 |

重點：

- **帳本隔離**：帳本內的端點一律經過 `ledger_scope()` 取得帳本；收支以複合外鍵 `(ledger_id, account_id)` 參照帳戶，資料庫層也不會參照到別的帳本。新增帳本內的端點後，`tests/test_ledgers.py` 會檢查它是否列入隔離測試
- **金額**：資料庫 `NUMERIC(20,4)`、程式一律 `Decimal`、API 以字串傳遞，最多兩位小數
- **登入**：argon2 雜湊；JWT 含 `token_version`，修改 / 重設密碼或停用會員後既有 token 立即失效（修改密碼會換發新 token 給目前裝置）；同一帳號 + IP 連續失敗 5 次鎖 15 分鐘
- **匯率**：`fx_rates` 表（1 單位外幣 = ? TWD），遷移時寫入預設參考匯率；管理員以 `PUT /api/v1/fx-rates` 更新（`{"date": "2026-12-01", "rates": {"USD": "31.5"}}`），M4 改為自動抓取
- **還原備份**：主鍵是全域 UUID，還原時一律重新產生 id 並改寫參照，可還原到別的帳本

## 環境變數

`VITE_` 開頭的變數會**寫進前端 bundle**，不可放任何機密。

| 變數 | 說明 | 開發預設 | 正式預設 |
|---|---|---|---|
| `VITE_APP_NAME` | 側欄與登入頁顯示名稱 | `個人財務` | `個人財務` |
| `VITE_API_BASE_URL` | API 前綴 | `/api/v1` | `/api/v1` |
| `VITE_API_MOCK` | `true` = 使用前端 mock API | `true` | `false` |
| `VITE_GUEST_MODE` | 模板的訪客模式；財務資料屬私密，保持 `false` | `false` | `false` |
| `VITE_API_TIMEOUT_MS` | 請求逾時 | `15000` | `15000` |
| `VITE_API_PROXY_TARGET` | 開發時 `/api` 轉發目標（僅 dev server） | `http://localhost:8000` | — |

本機覆寫用 `.env.development.local`（不入版控）。

## 目錄結構（前端）

```
src/
├── api/
│   ├── client.ts             # fetch 包裝、ApiError、401 自動登出
│   ├── adapters.ts           # ★ 後端回應格式轉換（串接後端只改這裡）
│   └── mock/                 # mock 後端：db（範例資料）、finance（餘額 / 彙總）、decimal（整數金額運算）、validate（驗證）、query（收支篩選）、data-io（匯入匯出）、index（端點）
├── config/                   # env.ts、nav.ts（側欄）
├── features/
│   ├── accounts/             # 帳戶：schema、api hooks、表單
│   ├── categories/           # 分類：schema、api hooks、分類管理
│   ├── transactions/         # 收支：schema、api hooks、表單、金額顯示
│   ├── dashboard/            # 總覽彙總 API
│   ├── data/                 # 匯入匯出：format.ts（★ CSV 欄位規格）、api
│   └── auth/                 # 登入、權限
├── pages/                    # dashboard、transactions、accounts、data、settings、login、errors
├── components/               # ui（shadcn）、layout、charts、data-table、common
├── lib/
│   ├── money.ts              # 金額顯示與輸入格式（只顯示，不做計算）
│   ├── date.ts               # 日期、月份、期間預設
│   ├── form-errors.ts        # 後端 422 錯誤回填表單欄位
│   ├── csv.ts / file.ts      # CSV 讀寫、檔案讀取（UTF-8 / Big5）與下載
│   └── finance-query.ts      # 財務資料變動後一併 invalidate
└── router.tsx                # ★ 路由
```

## 金額規則

詳見 `CLAUDE.md` §6，重點：

- API 以**字串**傳金額（`"1234.50"`），收支金額一律正數，方向由 `type` 決定
- **加總、餘額、換算都在後端做**（mock 中以整數單位計算，見 `api/mock/decimal.ts`）；前端只用 `formatMoney()` 顯示
- 圖表需要數字時用 `chartValue()` 轉換，轉換結果只用於繪圖

## 開發指南

### 新增頁面

1. `src/pages/` 建立頁面元件
2. `src/router.tsx` 加路由（`lazy` 載入、`handle: { crumb: '名稱' }`），放在 `<RequireAuth />` 底下
3. `src/config/nav.ts` 加側欄項目

### 新增資源（CRUD）

以 `features/transactions/` 為範本：

| 檔案 | 內容 |
|---|---|
| `schema.ts` | 型別、Zod 表單 schema、選項顯示文字、表單 ↔ API 轉換 |
| `api.ts` | query key、`useXxx` / `useSaveXxx` / `useDeleteXxx`；成功後呼叫 `invalidateFinance()` |
| `*-form-dialog.tsx` | 新增 / 編輯表單；`applyServerErrors()` 回填後端 422 錯誤 |
| `pages/*.tsx` | 欄位定義 + DataTable + 工具列 |
| `api/mock/index.ts` | mock 端點（含驗證，格式比照 FastAPI） |

### 資料表格

- 列表狀態用 `useListParams()` 同步到網址，例如 `/transactions?type=expense&date_from=2026-11-01&date_to=2026-11-30&sort=amount&order=desc`
- 篩選或換頁後清除勾選，避免誤刪畫面外的資料
- 欄位：`ColumnHeader`（排序）、`selectionColumn()`（勾選）、`meta.label`（欄位設定選單名稱）；篩選：`FacetedFilter`（多選，值以逗號分隔）

### 圖表

共用元件在 `src/components/charts/`（`ChartCard`、`ChartTooltipContent`、`theme.ts`）：

- 顏色跟著資料實體走：收入 / 支出 / 轉帳用 `TX_TYPE_COLOR`，帳戶類型用 `ACCOUNT_TYPE_COLOR`，所有圖表一致
- 不做雙 Y 軸；每張圖提供 `table`（表格檢視）
- recharts 只在進入總覽頁時下載（lazy 路由）

### 登入與權限

- token 存在 `localStorage`（`pft:auth`）；任何請求回 401 → 清除登入狀態並導向登入頁；修改密碼後後端換發新 token，`changePassword()` 會更新
- `useSession()` 取得 `{ user, canEdit, isOwner, isAdmin }`：`canEdit` / `isOwner` 依**目前帳本的角色**，`isAdmin` 是全域管理員
- 帳本內的 API 都在 `/ledgers/{id}/…` 底下：feature 的 hooks 用 `useLedgerId()` 取得目前帳本、以 `ledgerPath()` 組路徑，query key 都包含帳本 id
- 帳本內的頁面放在 `<RequireLedger />` 底下（`router.tsx`）
- 登入 / 登出時清除 React Query 快取
- **前端權限只是 UI**，後端必須自行檢查

## Docker

服務：`web`（nginx + 前端）、`api`（FastAPI）、`db`（PostgreSQL 17，資料在 volume `pgdata`）。`api`、`db` 屬於 profile `backend`，在 `.env` 設 `COMPOSE_PROFILES=backend` 才會啟動。

```bash
VITE_API_MOCK=true docker compose up -d --build               # 只有 web，以 mock 展示（目前上線的方式）

# 啟用真實後端：.env 設定以下變數後
#   COMPOSE_PROFILES=backend
#   API_UPSTREAM=http://api:8000
#   VITE_API_MOCK=false
#   JWT_SECRET=<openssl rand -hex 32>
#   POSTGRES_PASSWORD=<openssl rand -hex 24>
docker compose up -d --build                                  # http://localhost:8080
docker compose exec api python -m app.scripts.create_admin --username <帳號> --email <Email>
```

- 設定放 `.env`（由 `.env.example` 複製，不入版控）；`VITE_*` 是**建置參數**（改了要重新 build），`API_UPSTREAM` 是執行時環境變數
- `api` 啟動時自動執行 `alembic upgrade head`；只跑一個 worker（1 GB 主機）；`db` 不對外開埠，PostgreSQL 記憶體參數已調小
- nginx 的 `/api/` 上傳上限 25 MB（還原備份最大 20 MB）
- `VITE_API_MOCK=true` 時頁面頂端會顯示「示範模式」橫幅（資料不會保存）
- nginx 對所有回應加上安全標頭（`docker/security-headers.conf`）
- 只綁 `127.0.0.1`；對外請經反向代理 + HTTPS
