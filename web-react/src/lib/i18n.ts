import type { Lang } from '../types/trading';

const EXACT_ZH_TO_EN: Record<string, string> = {
  '紅燈 — 防守現金保護': 'RED — Defensive Cash Protection',
  '黃燈 — 震盪輪動精選': 'YELLOW — Selective Rotation',
  '綠燈 — 強勢多頭進攻': 'GREEN — Confirmed Bull Offense',
  '防守訊號（暫緩追買個股突破）': 'DEFENSIVE (Pause Breakout Buys)',
  '精選訊號（半倉試探、寧缺勿濫）': 'SELECTIVE (Half Size · Leaders Only)',
  '進攻訊號（積極把握強勢突破）': 'GREEN OFFENSE (Deploy into Leaders)',
  '紅燈觀望 (非防禦型)': 'Red Light Watch (Non-Defensive)',
  '紅燈觀察 (待大盤轉強)': 'Red Light Watch (Await Regime Shift)',
  '5m ORB / 回踩 VWAP': '5m ORB / VWAP Pullback',
  'EP 催化跳空買點': 'EP Catalyst Gap Setup',
  '強勢板塊順勢配置': 'Leading Sector Allocation',
  '貼近均線低風險買點': 'Low-Risk MA Pullback',
  '現價放量突破買點': 'Live Volume Breakout',
  '預掛樞紐突破買單': 'Stage Buy Stop-Limit',
  '貼近樞紐列入焦點': 'Near Pivot Watch',
  'RS 先行創 60 日新高': 'RS New 60D High Ahead of Price',
  '安全 — 月度風控額度充足': 'SAFE — Ample monthly risk budget',
  '黃燈警戒 — 已耗逾 4% 月度額度，單筆風險減半！': 'CAUTION — >4% monthly heat used; risk halved!',
  '紅燈熔斷 — 已達 Elder 6% 月度上限，本月停止開新倉！': 'CIRCUIT BREAKER — Elder 6% cap hit; halt new trades!',
  'IWM > 50SMA (小型股廣度)': 'IWM > 50SMA (Small-Cap Breadth)',
  'RSP/SPY 轉強 (等權廣度)': 'RSP/SPY Rising (Equal-Weight Breadth)',
  'QQQE/QQQ 轉強 (科技廣度)': 'QQQE/QQQ Rising (Tech Breadth)',
  'HYG/IEF 轉強 (信用風險偏好)': 'HYG/IEF Rising (Credit Risk-On)',
  '趨勢與廣度同步惡化！主帳戶降至 Level 0 防守現金（≤15% 倉位），停止追買突破，僅保留極強防禦／商品趨勢或觀望。':
    'Trend and breadth deteriorating! Core account reduced to Level 0 Defensive Cash (≤15% exposure). Halt breakout chasing; focus on defensive/commodity trends or cash.',
  '通訊服務 (SPDR)': 'Communication Services (SPDR)',
  '科技板塊 (SPDR)': 'Technology (SPDR)',
  '金融板塊 (SPDR)': 'Financials (SPDR)',
  '醫療健康 (SPDR)': 'Health Care (SPDR)',
  '工業板塊 (SPDR)': 'Industrials (SPDR)',
  '非必需消費 (SPDR)': 'Consumer Discretionary (SPDR)',
  '必需消費 (SPDR)': 'Consumer Staples (SPDR)',
  '能源板塊 (SPDR)': 'Energy (SPDR)',
  '公用事業 (SPDR)': 'Utilities (SPDR)',
  '原物料 (SPDR)': 'Materials (SPDR)',
  '房地產 REITs (SPDR)': 'Real Estate REITs (SPDR)',
  '網路安全': 'Cybersecurity',
  '納指大型生技': 'Nasdaq Large-Cap Biotech',
  '印度股市': 'India Equities',
  '半導體 (VanEck)': 'Semiconductors (VanEck)',
  '黃金現貨': 'Physical Gold',
  '白銀現貨': 'Physical Silver',
  'LEADING (強勢主升)': 'LEADING (Strong Uptrend)',
  'UPTREND (多頭排列)': 'UPTREND (Bullish Stack)',
  'PULLBACK (回調整理)': 'PULLBACK (Consolidating)',
  'WEAK (空頭/弱勢)': 'WEAK (Bearish / Lagging)',
  'A+ (頂級 VCP)': 'A+ (Prime VCP)',
  'A (優質 VCP)': 'A (Quality VCP)',
  'B (強勢觀察)': 'B (Strong Watch)',
  'C (延伸/鬆散)': 'C (Extended / Loose)',
  'C1 小盤': 'C1 Small-Cap',
  '波段 1 週 – 1 個月': 'Swing 1W – 1M',
  '波段 3 天 – 1 個月': 'Swing 3D – 1M',
  '日內首 2 小時（不過夜）': 'Intraday First 2h (No Overnight)',
  '短波段 3 天–3 週 (EP)': 'Short Swing 3D – 3W (EP)',
  '蓄勢觀察 · 等待大盤轉強 / FTD': 'Coiling · Await Regime Turn / FTD',
  'US 10Y 殖利率': 'US 10Y Yield',
  'DXY 美元指數': 'DXY US Dollar',
  'HYG / IEF 信用': 'HYG / IEF Credit',
  'GLD 黃金避險': 'GLD Gold Hedge',
  'BTC 流動性代理': 'BTC Liquidity Proxy',
  '美國核心 PCE 物價指數': 'US Core PCE Inflation',
  '美國 CPI 消費者物價指數': 'US CPI Inflation Report',
  '美國非農就業報告 (NFP)': 'US Non-Farm Payrolls (NFP)',
  'FOMC 利率決議': 'FOMC Rate Decision',
  '週一': 'Mon', '週二': 'Tue', '週三': 'Wed', '週四': 'Thu', '週五': 'Fri', '週六': 'Sat', '週日': 'Sun',
  '無法查詢 (離線或非美股申報實體)': 'Unavailable (offline or non-US SEC filer)',
  '未偵測到最新催化劑新聞，請手動確認是否有實質利好（無新聞拉升易回落）。': 'No fresh catalyst news detected — verify fundamental catalyst manually.',
  '漲幅已極度延伸 (>80%)，切勿盲目追高，僅等待回踩 VWAP 或放棄。': 'Extremely extended (>80%) — do not chase; wait for VWAP pullback or pass.',
  '近期無明顯稀釋申報 (過去1年無 S-3/424B5/S-1)': 'Clean SEC (No S-3 / 424B5 / S-1 in 12m)',
  '貨架註冊警戒 (1年內有 S-3/F-3/EFFECT — 拉高慎防盤中砸盤增發)': 'Shelf Alert (S-3/F-3 in 12m — watch for intraday offering)',
  '高稀釋警報 (90天內有 424B5/S-1 增發或 ATM 申報 — 嚴禁留隔夜!)': 'HIGH DILUTION ALERT (424B5/S-1 in 90d — NO OVERNIGHT!)',
  'GitHub live-data 分支': 'GitHub live-data Branch',
  '本機即時掃描快照': 'Local Scan Snapshot',
};

const REGEX_ZH_TO_EN: Array<[RegExp, string]> = [
  [/大盤趨勢與廣度偏弱（([\d.]+)\/100，Level (\d+) 防守現金）。依 Minervini 與 Elder 鐵律不硬做個股突破，僅觀察抗跌防禦型\/商品 ETF 或保留現金等待轉強。/g,
    'Market trend & breadth weak ($1/100, Level $2 Defensive Cash). Per Minervini & Elder rules, avoid forcing breakouts; focus on defensive/commodity ETFs or cash.'],
  [/Deemer 綜合動能 ([\d.]+) \/ SCTR ([\d.]+)（通過雙動能絕對＋相對濾網）/g, 'Deemer $1 / SCTR $2 (Passed Dual Momentum)'],
  [/Stage-2 趨勢模板 (\d+\/\d+)，RS 相對強度 (\d+)（跑贏 (\d+)% 股票）/g, 'Stage-2 Template $1, RS Rating $2 (beats $3% of stocks)'],
  [/波動逐級收斂：([^（]+)（最緊 10 日振幅 ([\d.]+%)）/g, 'Tightening contractions: $1 (tightest 10D range $2)'],
  [/威科夫賣壓枯竭：5日\/50日量比僅 ([\d.]+x)（籌碼鎖定安靜）/g, 'Wyckoff volume dry-up: 5D/50D vol ratio $1'],
  [/威科夫放量確認：預估全天量能 ([\d.]+x)（價漲量增）/g, 'Wyckoff volume breakout: proj. RVOL $1'],
  [/今日動能 ([^｜]+) ｜ 預估相對量 RVOL ([^｜]+) ｜ 市值 (\$[\d.]+M)/g, 'Today $1 | Proj RVOL $2 | Mkt Cap $3'],
  [/今日動能 ([^｜]+) ｜ 預估相對量 RVOL ([^\s]+)/g, 'Today $1 | Proj RVOL $2'],
  [/⚠️ 富途盤口買賣價差偏寬 \(([\d.]+%)\)，請務必使用限價單/g, '⚠️ Wide Futu bid/ask spread ($1) — use Limit order only'],
  [/^(\d+) 日（機構密集派發）$/, '$1d (Heavy Distribution)'],
  [/^(\d+) 日（上升承壓）$/, '$1d (Under Pressure)'],
  [/^(\d+) 日（健康）$/, '$1d (Healthy)'],
  [/^FTD 確認（([^）]+)）$/, 'FTD Confirmed ($1)'],
  [/^反彈嘗試 Day (\d+)（待 FTD 放量確認）$/, 'Rally Attempt Day $1 (Await FTD)'],
  [/^修正階段（尚未築底）$/, 'Correction (No Base Yet)'],
  [/^已確認上升趨勢$/, 'Confirmed Uptrend'],
  [/IBKR 建議回踩 10\/21 EMA 分批建倉（止損 (\$[\d.]+) \/ 跌破 50SMA 輪出）/g, 'IBKR scale on 10/21 EMA pullback (stop $1 / exit below 50SMA)'],
  [/IBKR Buy Stop-Limit 觸發 (\$[\d.]+) \/ 上限 (\$[\d.]+)，止損 (\$[\d.]+)/g, 'IBKR Buy Stop-Limit trigger $1 / limit $2, stop $3'],
  [/富途 15% 專桶：等 5m ORB 或回踩 VWAP 進場，止損 (\$[\d.]+)，\+1\.5R \((\$[\d.]+)\) 先出一半/g, 'FUTU 15% Bucket: 5m ORB / VWAP pullback, stop $1, trim 50% at +1.5R ($2)'],
  [/嚴禁攤平虧損！小盤單日達 -2R 立即關機停手。/g, 'Never average down! Halt at -2R daily loss.'],
  [/ETF 波動較溫和，若找不到乾淨 VCP 個股可直接以此捕捉板塊主流；絕勿換成 3x 槓桿長抱。/g, 'Lower volatility than single names — capture leading sector trends without 3x leveraged decay.'],
  [/進場前確認開盤首 30 分鐘量能步速 ≥1\.5x 且無突發利空；\+1R 移止損至保本。/g, 'Confirm first-30m volume ≥1.5x with no bad news; move stop to breakeven at +1R.'],
  [/以上買入候選均依[\s\S]+$/, 'Quantitative screening for personal research only. Always confirm charts and attach hard stops before execution.'],
];

export function tr(lang: Lang, zh: string, en: string): string {
  return lang === 'en' ? en : zh;
}

export function loc(lang: Lang, raw: unknown): string {
  if (raw == null) return '';
  let s = String(raw);
  if (lang !== 'en' || !/[\u4e00-\u9fff]/.test(s)) return s;
  const trimmed = s.trim();
  if (EXACT_ZH_TO_EN[trimmed]) return EXACT_ZH_TO_EN[trimmed];
  for (const [rx, rep] of REGEX_ZH_TO_EN) {
    s = s.replace(rx, rep);
  }
  if (/[\u4e00-\u9fff]/.test(s)) {
    for (const [k, v] of Object.entries(EXACT_ZH_TO_EN)) {
      if (s.includes(k)) s = s.split(k).join(v);
    }
  }
  return s
    .replace(/｜/g, ' | ')
    .replace(/（/g, ' (')
    .replace(/）/g, ')')
    .replace(/，/g, ', ')
    .replace(/：/g, ': ')
    .replace(/。/g, '.')
    .replace(/[\u4e00-\u9fff]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
