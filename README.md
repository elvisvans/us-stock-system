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

## 放上 GitHub 隨時打開 ＋ 雲端自動 Refresh

本專案已內建 **雙模式前端**（自動偵測「本機即時模式」或「GitHub Pages 雲端模式」）與 **GitHub Actions 自動排程掃描**（[.github/workflows/deploy_and_refresh.yml](.github/workflows/deploy_and_refresh.yml)）：

1. 在 GitHub 建立新 Repository（例如 `us-stock-system`）。
   * *提示*：GitHub 免費帳號需設為 **Public** 才能開啟 GitHub Pages；本專案的 `.gitignore` 已排除所有私密交易日誌（`data/journal.db`），且雲端版你的真實資金與日誌只儲存在你自己的瀏覽器 `localStorage`，不會上傳公開。若你有 GitHub Pro 則可直接使用 **Private** Pages。
2. 在本專案目錄推送程式碼：
   ```powershell
   git remote add origin https://github.com/<你的帳號>/<你的倉庫名>.git
   git push -u origin main
   ```
3. 到 GitHub 倉庫的 **Settings → Pages → Build and deployment → Source** 選擇 **`GitHub Actions`**。
4. 之後每個美股交易日（週一至週五 **20:30 / 21:30 / 22:30 / 23:30 / 00:30 / 05:30 HKT**），GitHub 會自動重跑三引擎掃描並更新你的專屬網址 `https://<你的帳號>.github.io/<你的倉庫名>/`，打開網頁並保持自動刷新即可即時同步！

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
