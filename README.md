# 美股三引擎投機系統（IBKR 85% ＋ 富途 15%）

專為 **UTC+8 美股盤前與開盤後 2–3 小時操作** 打造的一體化實戰系統，融合：
* **引擎一**：Walter Deemer 頂層 ETF 相對強弱掃描 ＋ 市場廣度紅黃綠燈 ＋ 雙動能
* **引擎二**：Mark Minervini Stage-2 趨勢模板 / VCP 波動收縮 ＋ 威科夫量縮枯竭（VPA）
* **引擎三**：小體量爆升股雷達 ＋ **SEC EDGAR 424B5 / S-3 增發稀釋掃雷**
* **新鮮掃描**：在價量名單鎖定前，先收集過去 24 小時新聞並抽出代號，另做盤前／盤後漲跌掃描；隔夜盤與 X 討論若公開來源沒有資料，會明確標示無法取得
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

> 首次開啟後即可看到盤中 Finnhub 即時跳動；網站內建免費 Finnhub Key，不必先手動設定。若要改用自己的 Key，點右上角齒輪 →「**帳戶與即時報價設定**」。盤前／盤後若已設定 Cloudflare Worker，會自動補抓。自訂金鑰只存在該瀏覽器的 `localStorage`。**AUTO** 預設每 **2 分鐘**重載已發布掃描名單；AUTO 只重載掃描資料，不會每 2 分鐘重跑全市場掃描。

---

## 雲端即時更新與掃描排程

本專案採用 **雙軌工作流（UI 與數據分離）** 解決 GitHub Pages 10 分鐘 CDN 快取與部署衝突：
* **UI 部署**：[.github/workflows/deploy_pages.yml](.github/workflows/deploy_pages.yml) — 僅在程式變動時部署靜態網頁至 GitHub Pages。
* **全市場掃描**：[.github/workflows/hourly_scan.yml](.github/workflows/hourly_scan.yml) — 掃描 **76 檔 ETF ＋ Yahoo 5 大即時篩選器動態發現（220–280+ 檔全美股）＋ 小盤 SEC 稀釋掃雷 ＋ 🎯 買入機會推薦**，約 **20–35 秒**將最新 JSON 與近 72 筆 `scan_history.json` 心跳紀錄直推 `live-data` 分支。公開頁預設每 2 分鐘檢查並重載已發布資料。
* **排程目標**：掃描迴圈在 GitHub Actions 裡持續運行，約每 15 分鐘重算一次分數、推薦與其他掃描結果。美股正規盤 09:30 ET 開盤後，若最新掃描仍是開盤前的結果，會立刻再掃一次，不必等到下一個 15 分鐘。若 `live-data` 仍新於 15 分鐘，迴圈會跳過該次全掃。
* **GitHub 排程只負責叫醒**：`schedule` 每 15 分鐘檢查掃描迴圈是否還在跑；沒在跑就重新啟動。GitHub 的 `schedule` 仍可能晚到，但開盤後的重算不再只靠某一次準點 cron。倉庫內不存放 PAT 或其他密鑰。即時報價仍由 `live-quotes` 約每 20 秒發布，與掃描迴圈分開。

### 公開頁更新方式
1. **盤中即時跳動**：公開頁內建免費 Finnhub Key，也可在設定改貼自己的 [Finnhub API Key](https://finnhub.io/register)。美股正規盤時段（美東 09:30–16:00）以 `wss://ws.finnhub.io` 訂閱畫面上的美股，免費方案上限 **50** 檔；超過的代號改由 Worker 補抓。狀態列會顯示「盤中即時 · Finnhub」。
2. **盤前／盤後自動補抓**：部署 [cloudflare_worker/worker.js](./cloudflare_worker/worker.js) 後，把 Worker URL 貼進同一設定頁。盤前、盤後、休市，以及 Finnhub 斷線時，頁面在分頁可見時每 **10 秒**向 `/quotes` 補抓；若未設定 Worker，則改用 Finnhub REST 補抓。狀態列會顯示「盤前/盤後自動補抓」。
3. **新鮮度規則**：較新的 Finnhub 成交價不會被較舊的 Worker／快照回應覆寫。請求失敗時保留上次已知價格，不會補造報價。
4. **免設定圖表**：頂部 TradingView 與每檔股票的即時 K 線仍直接使用 TradingView。自訂 Finnhub Key 只存在訪客瀏覽器；內建免費 Key 會出現在公開前端程式中。
4. **可選的更準排程**（需要你自己保管 PAT，且不要提交到本倉庫）：
   * **cron-job.org（選填）**：建立 POST 任務呼叫 `hourly_scan.yml/dispatches`（網頁即時設定內有複製範本）。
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
