# 待辦事項

已完成的階段見 `README.md` 的進度表；架構與規格見 `CLAUDE.md`。

## 正式上線前（程式可處理的項目）

網站已上線（https + 推送後自動部署），但資料仍是 mock，重新整理就消失。本節只列 repo 內程式能處理的項目；伺服器與主控台的設定見下一節。

**順序**：A（M1.5 → M2）→ B、C 一起做 → C 的還原測試通過後才開始記真實的帳。

### A. 後端與登入（M1.5、M2，細項見下方「多會員與帳本」與「其他」）

- [ ] 登入：argon2 密碼雜湊、JWT（`JWT_SECRET` 未設定時後端拒絕啟動）、修改密碼、登入失敗次數限制（防暴力破解）
- [ ] 建立第一個管理員的指令（例如 `python -m scripts.create_admin`），正式環境沒有任何預設帳密
- [ ] mock 模式時頁面顯示「示範模式：資料不會保存」橫幅（目前上線的網站就是 mock 模式，`admin` / `admin` 任何人都能登入）
- [ ] CI 檢查正式建置不含 mock 程式碼（`VITE_API_MOCK=false` 時 bundle 不應出現 mock 端點）

### B. 部署設定

- [ ] docker-compose 加入 `api`、`db`（PostgreSQL 17）：資料放 named volume、`db` 不對外開埠、healthcheck、`api` 等 `db` 就緒才啟動
- [ ] `.env.example` 列出所有變數（`JWT_SECRET`、`POSTGRES_PASSWORD` 等，值留空）；`.env` 已在 `.gitignore`；正式建置固定 `VITE_API_MOCK=false`
- [ ] **把部署流程納入 repo**：目前自動部署的設定不在 repo 內 → 改為 `.github/workflows/`，步驟：建置 → 備份 → `alembic upgrade head` → 換新版 → 健康檢查（`/api/v1/health`），失敗自動回到上一版
- [ ] 推 tag（`v*`）才部署；推 `main` 只跑檢查（typecheck、lint、test、後端 pytest）
- [ ] 在 GitHub Actions 建置映像檔並推到 GHCR，伺服器只 `docker compose pull`（1 GB 主機不在本機建置）
- [ ] 1 GB 主機的資源設定：PostgreSQL 調小記憶體參數、uvicorn 單一 worker、compose 設定記憶體上限
- [ ] nginx：取得 Cloudflare 後的真實 IP（`set_real_ip_from` Cloudflare 網段、`CF-Connecting-IP`），加上安全標頭（HSTS、X-Frame-Options、X-Content-Type-Options、Referrer-Policy、CSP）
- [ ] （選用）後端驗證 Cloudflare Access 的 JWT（`Cf-Access-Jwt-Assertion`），即使有人繞過 Cloudflare 直連也進不來

### C. 資料保護（放進真實資料之前必須完成）

- [ ] 每日備份腳本：`pg_dump -Fc`、檔名含日期、保留天數（例如 14 天），以 cron / systemd timer 或 compose 內的備份服務執行
- [ ] 備份上傳到伺服器以外（rclone，支援 OCI Object Storage、Google Drive），上傳前先加密（財務資料）；雲端憑證只放伺服器
- [ ] 還原腳本與還原驗證：還原到暫時的資料庫並檢查筆數；README 寫明手動還原步驟；可排程定期自動演練
- [ ] 正式資料庫不含 mock 範例資料：新帳本只建立預設分類，真實帳戶以匯入或手動建立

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
- [ ] 建立第一個管理員帳號（`create_admin`）

## 待決定

- [ ] **股票功能範圍**：完整追蹤持股（M3），或只新增「股利」收入分類
- [ ] **市場**：預設台股 + 美股（含 ETF）；是否需要基金、加密貨幣
- [ ] **成本計算**：預設加權平均成本；或改用 FIFO
- [ ] **順序**：預設 匯率 → 股票 → 收益總覽；手機版面修正要不要先做

## 多會員與帳本（M1.5，規格見 CLAUDE.md §5.1）

已決定：每位會員有獨立帳本，可邀請其他會員成為共用帳本。建議在 M2 後端之前完成（資料表結構會受影響）。

- [ ] Mock：資料加上 `ledger_id`，端點移到 `/ledgers/{ledger_id}/…`，非成員 404、角色不足 403
- [ ] Mock：會員、帳本、成員、邀請資料與端點；註冊時建立個人帳本與預設分類
- [ ] 前端：帳本切換器（側欄頂端）、目前帳本存在 store、query key 含帳本 id、切換時清快取
- [ ] 前端：權限改由帳本角色（owner / editor / viewer）決定
- [ ] 前端：帳本設定頁（名稱、本位幣、成員、邀請、退出 / 移交 / 刪除）
- [ ] 前端：我的帳號頁（修改密碼、待接受的邀請）；會員管理頁（admin）
- [ ] 共用帳本顯示「記帳人」（`created_by`）
- [ ] 匯入匯出、備份改為以帳本為單位
- [ ] 測試：每個帳本端點的隔離（別的帳本 → 404）與角色（→ 403）
- [ ] 待決定：註冊方式（預設由 admin 建立帳號）、是否需要跨帳本合併淨資產（預設不做）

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

- [ ] 收支明細：手機改為清單（左側分類 + 對象、下方帳戶，右側金額，依日期分組，點擊編輯）
- [ ] 收支明細：平板預設隱藏「類型」「對象 / 備註」欄，確保金額欄可見（目前手機、平板的金額都在畫面外）
- [ ] 帳戶頁：手機上資產 / 負債 / 淨資產三張卡片縮成一排

## 匯率（原 M4，提前）

- [ ] 匯率表（每日；先手動輸入，M2 後端後自動抓取）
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

- [ ] M2：FastAPI + PostgreSQL 後端，前端改接真實 API（mock 的端點與驗證即規格）
- [ ] M5：預算、定期收支、資料庫備份（`pg_dump`）
- [ ] 清理已合併的分支 `feat/m0-m1-frontend`、`feat/data-import-export`
