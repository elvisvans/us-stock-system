# 美股三引擎投機系統（IBKR 85% ＋ 富途 15%）

專為 **UTC+8 美股盤前與開盤後 2–3 小時操作** 打造的一體化實戰系統，融合：
* **引擎一**：Walter Deemer 頂層 ETF 相對強弱掃描 ＋ 市場廣度紅黃綠燈 ＋ 雙動能
* **引擎二**：Mark Minervini Stage-2 趨勢模板 / VCP 波動收縮 ＋ 威科夫量縮枯竭（VPA）
* **引擎三**：小體量爆升股雷達 ＋ **SEC EDGAR 424B5 / S-3 增發稀釋掃雷**
* **統一風控防火牆**：雙券商實體分帳（IBKR 85% / 富途 15%）＋ Elder 2%/6% 月度熔斷 ＋ Minervini 漸進式敞口 ＋ Brent Penfold 期望值覆盤

---

## 快速開始

### 1. 必讀完整作戰手冊
打開 [PLAYBOOK.md](./PLAYBOOK.md) 熟悉三引擎 SOP、進出場紀律與每日 2–3 小時時間表。

### 2. 一鍵啟動互動式交易指揮中心（推薦）
直接雙擊 **`start_dashboard.bat`**，或在終端機執行：
```powershell
python cli.py serve
```
系統會自動開啟瀏覽器 `http://127.0.0.1:8765`，內建五大模組：
1. **戰情總覽與防火牆**：大盤紅黃綠燈、IBKR 85% Elder 6% 熱度條、富途 15% 日損 `-2R` 熔斷鎖、UTC+8 每日作戰勾選表。
2. **引擎一（Deemer ETF 雷達）**：75 檔現役高流動性 ETF 排行、大盤下跌日最抗跌板塊、TradingView 清單複製。
3. **引擎二（Minervini VCP）**：Stage-2 過濾、收縮進程與量縮比、樞紐買點／止損／2R／3R、一鍵帶入倉位計算器。
4. **引擎三（小體量爆升＋SEC 掃雷）**：盤前／盤中爆量股掃描，以及任意美股代號 3 秒查 SEC EDGAR `424B5/S-3` 稀釋陷阱。
5. **倉位計算器、交易日誌與 Penfold 期望值**：自動算股數、生成 IBKR/富途掛單參數、一鍵移止損至保本、分引擎期望值統計、累積 R 資金曲線，並可匯出 Excel／CSV。

> 首次開啟後，點擊右上角「**帳戶設定**」即可填入你實際的總資金（預設 \$100,000 USD，85%/15% 分配），並可在上方設定 **自動刷新（每 5 / 15 / 30 / 60 分鐘）**。

---

## 雲端即時更新與「零延遲每小時掃描」架構

本專案採用 **雙軌工作流（UI 與數據分離）** 解決 GitHub Pages 10 分鐘 CDN 快取與部署衝突：
* **UI 部署**：[.github/workflows/deploy_pages.yml](.github/workflows/deploy_pages.yml) — 僅在程式變動時部署靜態網頁至 GitHub Pages。
* **每小時全市場掃描**：[.github/workflows/hourly_scan.yml](.github/workflows/hourly_scan.yml) — 每小時自動掃描 **76 檔 ETF ＋ Yahoo 5 大即時篩選器動態發現（220–280+ 檔全美股）＋ 小盤 SEC 稀釋掃雷 ＋ 🎯 買入機會推薦**，僅花 **~35 秒**將最新 JSON 與近 72 筆 `scan_history.json` 心跳紀錄直推 `live-data` 分支，網頁透過 `raw.githubusercontent.com` **<2 秒即載入**（零 CDN 延遲）。

### 讓網站達到「真即時＋每小時準時零延遲」的三種強化（皆免費）：
1. **免設定即時行情（已內建）**：頂部 TradingView 跑馬燈與每檔股票的 **「📈 即時 K 線」** 皆直接串流 TradingView 即時價格。
2. **網頁 15–25 秒即時跳價（選填）**：點網頁右上角 **`⚡ 即時&排程設定`**，貼上免費 **Finnhub API Key**（[finnhub.io/register](https://finnhub.io/register)）**或**部署本專案附的 [cloudflare_worker/worker.js](./cloudflare_worker/worker.js)（免費 10 萬次/天，免 API Key）。
3. **解決 GitHub 免費 cron 延遲 5–8 小時（強烈推薦）**：
   * **純雲端（關機也會準時跑）**：到免費的 [cron-job.org](https://cron-job.org) 建立每小時 POST 任務呼叫 `hourly_scan.yml/dispatches`（網頁 `⚡ 即時&排程設定` 內有一鍵複製設定）。
   * **本機 Windows 排程（開機時直推）**：執行 `powershell -ExecutionPolicy Bypass -File .\install_windows_hourly_push.ps1`（或手動雙擊 [run_and_push_live.bat](./run_and_push_live.bat)）。

> 你的真實資金、倉位試算與交易日誌在雲端版皆**僅儲存在自己瀏覽器的 `localStorage`**；本機 `data/journal.db` 已列於 `.gitignore`，絕不會公開上傳。

---

## 常用命令列指令（CLI）

```powershell
# 每日盤前/盤後一鍵三引擎即時掃描（含 Finviz 動態擴展全美股 Stage-2）
python cli.py scan-all --expand-finviz

# 離線示範模式（測試全部公式與圖表）
python cli.py scan-all --demo

# 單獨執行各引擎
python cli.py scan-etf --force
python cli.py scan-vcp --expand-finviz
python cli.py scan-smallcap --symbols SOUN,BBAI,RGTI

# 3 秒速查某檔小盤股有無 SEC 增發稀釋陷阱 (424B5 / S-3 / S-1)
python cli.py sec-check AMC

# 快速試算單筆倉位與分批止盈階梯
python cli.py size --engine VCP_SWING --symbol NVDA --entry 135.50 --stop 128.80

# 匯出交易日誌與 Penfold 期望值 Excel / CSV 報表
python cli.py export-journal
```

---

## 專案檔案架構
* `PLAYBOOK.md`：完整交易系統手冊與每日作戰時間表
* `config.json`：帳戶資金、85/15 分配、Elder 2%/6% 與各引擎門檻參數
* `data/etf_universe.json`：升級版 75 檔現役 ETF 宇宙（已剔除舊清單退市代碼）
* `data/stock_universe.json`：124 檔核心高流動性美股成長股與板塊對照表
* `data/journal.db`：SQLite 本地交易日誌資料庫
* `data/scan_results/`：每日掃描報表（`.json` / `.md`）、TradingView 匯入清單（`.txt`）與日誌 Excel／CSV 匯出檔
* `engine/`：核心掃描器、SEC 稀釋掃雷、風控計算與日誌分析模組
* `server.py` + `web/`：本機互動式交易指揮中心
