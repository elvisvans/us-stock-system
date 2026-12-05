let STATE = {
  mode: 'local', // 'local' (Python server) | 'cloud' (GitHub Pages static + live-data branch)
  dataSourceLabel: '',
  config: null,
  manifest: null,
  cloudRepo: 'elvisvans/us-stock-system',
  workflowFile: 'hourly_scan.yml',
  dataBranch: 'live-data',
  lastCheckedAt: null,
  lastActionsRun: null,
  risk_status: null,
  analytics: null,
  etf_scan: null,
  vcp_scan: null,
  smallcap_scan: null,
  buy_opportunities: null,
  scan_history: [],
  trades: [],
  liveQuotes: {}, // { SYM: { price, change_pct, ts } }
  opFilter: 'TOP',
  vcpFilter: 'ALL',
  lastCalc: null,
  scanning: false,
};

let REFRESH_TIMER = null;
let REFRESH_REMAINING_SEC = 0;
let CLOUD_POLL_TIMER = null;
let LIVE_QUOTE_TIMER = null;

const LS_KEYS = {
  config: 'us_stock_sys_cloud_config_v1',
  trades: 'us_stock_sys_cloud_trades_v1',
  refreshMin: 'us_stock_sys_refresh_min_v2',
  refreshScope: 'us_stock_sys_refresh_scope_v1',
  ghPat: 'us_stock_sys_gh_pat_v1',
  finnhubKey: 'us_stock_sys_finnhub_key_v1',
  workerUrl: 'us_stock_sys_worker_url_v1',
  hideTape: 'us_stock_sys_hide_tape_v1',
};

const ENGINE_BUCKET_MAP = {
  VCP_SWING: 'core_swing',
  ETF_DEEMER: 'core_swing',
  EP_GAP: 'smallcap',
  SMALLCAP_INTRA: 'smallcap',
};

const DAILY_CHECKLIST_ITEMS = [
  'T-60m (盤前1小時)：查看頂部「🎯 買入機會推薦」與大盤燈號 (綠/黃/紅) 及 Elder 6% 剩餘額度',
  'T-45m：點各推薦卡的「📈 即時 K 線」或複製清單到 TradingView，精選今日 3–5 檔 Focus List',
  'T-30m：確認今日 Focus List 無 5–6 日內財報地雷（已自動標記於避雷區，仍建議雙重核對）',
  'T-20m：點「算倉下單 →」算好股數，於 IBKR 預掛 Buy Stop-Limit ＋ GTC Hard Stop 條件單',
  'T-15m：若有看中小體量爆升股，確認 SEC EDGAR 424B5/S-3 非高稀釋紅牌',
  'T+0~T+90m (黃金戰區)：VCP 確認預估量步速 ≥1.5x；小盤僅做 5m ORB / 回踩 VWAP，觸及 -2R 立刻停手',
  'T+120m (收尾)：日內小盤倉 (C1) 原則清倉不過夜；獲利達 +1R 之波段倉將止損移至保本 (BE)',
  'T+150m (睡前防線)：確認 IBKR 所有過夜倉皆有 GTC Hard Stop 保護，填寫交易日誌後關機休息',
];

function showToast(msg, ms = 3400) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function fmtUsd(v) {
  const num = Number(v || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function fmtPct(v) {
  const num = Number(v || 0);
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
}

function fmtHktTime(isoStr) {
  if (!isoStr) return '--';
  try {
    return new Date(isoStr).toLocaleString('zh-HK', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }) + ' HKT';
  } catch {
    return isoStr;
  }
}

function fmtHktShort(isoStr) {
  if (!isoStr) return '--';
  try {
    return new Date(isoStr).toLocaleString('zh-HK', {
      timeZone: 'Asia/Hong_Kong',
      month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
  } catch {
    return isoStr;
  }
}

function fmtHktClock(dateObj) {
  if (!dateObj) return '--';
  return dateObj.toLocaleTimeString('zh-HK', {
    timeZone: 'Asia/Hong_Kong',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }) + ' HKT';
}

function getLatestDataTimestamp() {
  const candidates = [
    STATE.manifest && STATE.manifest.deployed_at,
    STATE.buy_opportunities && STATE.buy_opportunities.generated_at,
    STATE.smallcap_scan && STATE.smallcap_scan.generated_at,
    STATE.vcp_scan && STATE.vcp_scan.generated_at,
    STATE.etf_scan && STATE.etf_scan.generated_at,
  ].filter(Boolean);
  if (!candidates.length) return null;
  candidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
  return candidates[0];
}

function computeAgeInfo(isoStr) {
  if (!isoStr) return { text: '尚無數據', cls: 'stale' };
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (diffSec < 120) return { text: '剛剛更新', cls: 'fresh' };
  const mins = Math.floor(diffSec / 60);
  if (mins < 75) return { text: `${mins} 分鐘前`, cls: 'fresh' };
  const hrs = diffSec / 3600;
  if (hrs < 3) return { text: `${hrs.toFixed(1)} 小時前`, cls: 'warm' };
  if (hrs < 24) return { text: `${Math.round(hrs)} 小時前`, cls: 'stale' };
  return { text: `${Math.floor(hrs / 24)} 天前`, cls: 'stale' };
}

function computeUsMarketSession() {
  try {
    const now = new Date();
    const parts = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(now).forEach(p => { parts[p.type] = p.value; });
    const wd = parts.weekday;
    const h = parseInt(parts.hour, 10) % 24;
    const m = parseInt(parts.minute, 10);
    const mins = h * 60 + m;
    const etClock = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ET`;

    if (wd === 'Sat' || wd === 'Sun') {
      return { code: 'CLOSED', label: `WEEKEND CLOSED · ${etClock}`, cls: '' };
    }
    if (mins >= 570 && mins < 960) {
      return { code: 'REGULAR', label: `MARKET LIVE · ${etClock}`, cls: 'live' };
    }
    if (mins >= 240 && mins < 570) {
      const rem = 570 - mins;
      return { code: 'PRE', label: `PRE-MARKET · OPEN IN ${Math.floor(rem / 60)}H${rem % 60}M`, cls: 'pre' };
    }
    if (mins >= 960 && mins < 1200) {
      return { code: 'POST', label: `AFTER-HOURS · ${etClock}`, cls: 'post' };
    }
    return { code: 'CLOSED', label: `CLOSED · ${etClock}`, cls: '' };
  } catch {
    return { code: 'UNKNOWN', label: '美股時段', cls: '' };
  }
}

function updateMarketSessionBadge() {
  const s = computeUsMarketSession();
  const el = document.getElementById('market-session-badge');
  if (el) {
    el.textContent = s.label;
    el.className = `tag tag-white session-tag ${s.cls}`.trim();
  }
  // Update editorial NYC serif clock card (july.fund homage)
  const dEl = document.getElementById('nyc-date-display');
  const tEl = document.getElementById('nyc-time-display');
  if (dEl && tEl) {
    try {
      const now = new Date();
      dEl.textContent = now.toLocaleDateString('en-US', {
        timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
      });
      tEl.textContent = now.toLocaleTimeString('en-US', {
        timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: false,
      }) + ' ET';
    } catch {}
  }
}

function detectCloudRepoFromLocation() {
  const host = window.location.hostname || '';
  if (host.endsWith('.github.io')) {
    const owner = host.replace('.github.io', '');
    const seg = (window.location.pathname || '/').split('/').filter(Boolean)[0];
    if (owner && seg) return `${owner}/${seg}`;
  }
  return STATE.cloudRepo || 'elvisvans/us-stock-system';
}

function showSyncBanner(text, stateClass = '', linkUrl = '') {
  const b = document.getElementById('sync-banner');
  b.className = `sync-banner ${stateClass}`.trim();
  document.getElementById('sync-banner-text').textContent = text;
  const lk = document.getElementById('sync-banner-link');
  if (linkUrl) { lk.href = linkUrl; lk.classList.remove('hidden'); }
  else { lk.classList.add('hidden'); }
}

function hideSyncBanner() {
  document.getElementById('sync-banner').classList.add('hidden');
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function detectMode() {
  const host = (window.location.hostname || '').toLowerCase();
  if (host.endsWith('.github.io')) {
    STATE.mode = 'cloud';
    STATE.cloudRepo = detectCloudRepoFromLocation();
    return;
  }
  try {
    const res = await fetch('./api/health', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      if (j && j.status === 'ok') {
        STATE.mode = 'local';
        return;
      }
    }
  } catch {}
  STATE.mode = 'cloud';
  STATE.cloudRepo = detectCloudRepoFromLocation();
}

function hasLiveQuoteProvider() {
  if (STATE.mode === 'local') return true;
  return !!(localStorage.getItem(LS_KEYS.finnhubKey) || localStorage.getItem(LS_KEYS.workerUrl));
}

function applyModeUi() {
  const badge = document.getElementById('mode-badge');
  const liveBtn = document.getElementById('btn-scan-live');
  const demoBtn = document.getElementById('btn-scan-demo');
  const scopeSel = document.getElementById('auto-refresh-scope');
  const excelBtn = document.getElementById('btn-export-excel');
  const checkBtn = document.getElementById('btn-check-snapshot');
  const tokBtn = document.getElementById('btn-cloud-token');
  const cloudWrap = document.getElementById('cloud-status-wrap');
  const lqStatus = document.getElementById('live-quote-status');
  const lqBtn = document.getElementById('btn-live-quote-now');

  if (STATE.mode === 'cloud') {
    const hasPat = !!localStorage.getItem(LS_KEYS.ghPat);
    const hasLq = hasLiveQuoteProvider();
    badge.textContent = hasLq ? 'CLOUD · STREAMING' : 'CLOUD · AUTO';
    badge.className = 'tag tag-mint mode-tag cloud';
    liveBtn.textContent = hasPat ? '雲端掃描' : '立即掃描';
    demoBtn.classList.add('hidden');
    scopeSel.classList.add('hidden');
    checkBtn.classList.remove('hidden');
    tokBtn.classList.remove('hidden');
    tokBtn.textContent = (hasPat || hasLq) ? '已授權' : '進階設定';
    cloudWrap.classList.remove('hidden');
    if (excelBtn) excelBtn.classList.add('hidden');
    lqStatus.classList.toggle('hidden', !hasLq);
    lqBtn.classList.toggle('hidden', !hasLq);
  } else {
    badge.textContent = 'LOCAL · LIVE';
    badge.className = 'tag tag-lavender mode-tag';
    liveBtn.textContent = '即時全掃';
    demoBtn.classList.remove('hidden');
    scopeSel.classList.remove('hidden');
    checkBtn.classList.add('hidden');
    tokBtn.classList.add('hidden');
    cloudWrap.classList.add('hidden');
    if (excelBtn) excelBtn.classList.remove('hidden');
    lqStatus.classList.remove('hidden');
    lqBtn.classList.remove('hidden');
  }
}

// =========================================================================
// TradingView Official Free Real-Time Ticker Tape & Live Chart Drawer
// =========================================================================
function initTickerTape() {
  const wrap = document.getElementById('tv-tape-wrap');
  if (localStorage.getItem(LS_KEYS.hideTape) === '1') {
    wrap.classList.add('hidden');
    return;
  }
  const container = document.getElementById('tv-ticker-container');
  if (!container || container.dataset.loaded === '1') return;
  container.dataset.loaded = '1';
  const script = document.createElement('script');
  script.type = 'text/javascript';
  script.async = true;
  script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js';
  script.textContent = JSON.stringify({
    symbols: [
      { proName: 'AMEX:SPY', title: 'SPY 標普' },
      { proName: 'NASDAQ:QQQ', title: 'QQQ 納指' },
      { proName: 'AMEX:IWM', title: 'IWM 小盤' },
      { proName: 'NASDAQ:SMH', title: 'SMH 半導體' },
      { proName: 'AMEX:IGV', title: 'IGV 軟件' },
      { proName: 'AMEX:XLF', title: 'XLF 金融' },
      { proName: 'AMEX:GLD', title: 'GLD 黃金' },
      { proName: 'NASDAQ:IBIT', title: 'IBIT 比特幣' },
      { proName: 'NASDAQ:TLT', title: 'TLT 美債' },
      { proName: 'AMEX:VIXY', title: 'VIXY 波動率' },
    ],
    showSymbolLogo: false,
    isTransparent: true,
    displayMode: 'compact',
    colorTheme: 'dark',
    locale: 'zh_TW',
  });
  container.appendChild(script);
}

function toggleTickerTape() {
  const wrap = document.getElementById('tv-tape-wrap');
  const hidden = wrap.classList.toggle('hidden');
  localStorage.setItem(LS_KEYS.hideTape, hidden ? '1' : '0');
}

function openLiveChart(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) return;
  document.getElementById('tv-chart-title').textContent = `${sym} — 即時互動 K 線圖`;
  document.getElementById('tv-link-finviz').href = `https://finviz.com/quote.ashx?t=${encodeURIComponent(sym)}`;
  document.getElementById('tv-link-sec').href = `https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(sym)}`;
  document.getElementById('tv-link-tv').href = `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(sym)}`;

  const body = document.getElementById('tv-chart-body');
  body.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'tradingview-widget-container';
  wrap.style.height = '100%';
  wrap.style.width = '100%';
  const inner = document.createElement('div');
  inner.className = 'tradingview-widget-container__widget';
  inner.style.height = '100%';
  inner.style.width = '100%';
  wrap.appendChild(inner);

  const script = document.createElement('script');
  script.type = 'text/javascript';
  script.async = true;
  script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.textContent = JSON.stringify({
    autosize: true,
    symbol: sym,
    interval: 'D',
    timezone: 'Asia/Hong_Kong',
    theme: 'dark',
    style: '1',
    locale: 'zh_TW',
    allow_symbol_change: true,
    calendar: false,
    hide_side_toolbar: false,
    studies: ['MASimple@tv-basicstudies'],
    support_host: 'https://www.tradingview.com',
  });
  wrap.appendChild(script);
  body.appendChild(wrap);

  document.getElementById('modal-tv-chart').classList.remove('hidden');
}

function closeChartModal() {
  document.getElementById('modal-tv-chart').classList.add('hidden');
  document.getElementById('tv-chart-body').innerHTML = '';
}

// =========================================================================
// Client-Side Risk & Analytics Engine (mirrors Python backend)
// =========================================================================
function defaultCloudConfig() {
  return {
    account: {
      total_equity_usd: 100000,
      core_swing_broker: 'IBKR',
      core_swing_allocation_pct: 85.0,
      core_swing_equity_usd: 85000,
      smallcap_broker: 'FUTU',
      smallcap_allocation_pct: 15.0,
      smallcap_equity_usd: 15000,
    },
    risk_rules: {
      core_swing: {
        default_risk_per_trade_pct_of_bucket: 1.0,
        max_risk_per_trade_pct_of_bucket: 2.0,
        max_stop_distance_pct: 8.0,
        ideal_stop_distance_pct: 5.0,
        max_single_position_pct_of_bucket: 25.0,
        max_etf_position_pct_of_bucket: 30.0,
        max_concurrent_positions: 6,
        elder_monthly_max_drawdown_pct: 6.0,
        consecutive_loss_halve_threshold: 3,
      },
      smallcap: {
        default_risk_per_trade_pct_of_bucket: 2.0,
        max_risk_per_trade_pct_of_total_equity: 0.5,
        max_stop_distance_pct: 10.0,
        max_single_position_pct_of_bucket: 35.0,
        max_concurrent_positions: 2,
        daily_max_loss_r: 2.0,
        weekly_max_loss_r: 5.0,
      },
    },
    progressive_exposure: {
      levels: [
        { level: 0, name: 'DEFENSE (防守現金)', max_invested_pct: 15, risk_multiplier: 0.5 },
        { level: 1, name: 'PILOT (試探倉)', max_invested_pct: 35, risk_multiplier: 0.5 },
        { level: 2, name: 'STANDARD (標準進攻)', max_invested_pct: 75, risk_multiplier: 1.0 },
        { level: 3, name: 'FULL_THROTTLE (全速複利)', max_invested_pct: 100, risk_multiplier: 1.25 },
      ],
    },
  };
}

function loadCloudConfig(fetchedDefault) {
  const saved = localStorage.getItem(LS_KEYS.config);
  if (saved) { try { return JSON.parse(saved); } catch {} }
  return fetchedDefault || defaultCloudConfig();
}

function saveCloudConfig(cfg) {
  const a = cfg.account;
  const total = Number(a.total_equity_usd || 100000);
  const corePct = Number(a.core_swing_allocation_pct || 85);
  const smallPct = Math.round((100 - corePct) * 100) / 100;
  a.smallcap_allocation_pct = smallPct;
  a.core_swing_equity_usd = Math.round(total * corePct) / 100;
  a.smallcap_equity_usd = Math.round(total * smallPct) / 100;
  localStorage.setItem(LS_KEYS.config, JSON.stringify(cfg));
  return cfg;
}

function loadCloudTrades() {
  try { return JSON.parse(localStorage.getItem(LS_KEYS.trades) || '[]'); }
  catch { return []; }
}

function saveCloudTrades(trades) {
  localStorage.setItem(LS_KEYS.trades, JSON.stringify(trades));
}

function calcPositionClientSide(payload, cfg) {
  const acct = cfg.account;
  const eng = (payload.engine_type || 'VCP_SWING').toUpperCase();
  const bucket = payload.bucket_override || ENGINE_BUCKET_MAP[eng] || 'core_swing';
  const totalEq = Number(acct.total_equity_usd);
  const isSmall = bucket === 'smallcap';
  const bucketEq = Number(isSmall ? acct.smallcap_equity_usd : acct.core_swing_equity_usd);
  const broker = isSmall ? (acct.smallcap_broker || 'FUTU') : (acct.core_swing_broker || 'IBKR');
  const rules = isSmall ? cfg.risk_rules.smallcap : cfg.risk_rules.core_swing;

  const entry = Number(payload.entry_price);
  const stop = Number(payload.stop_price);
  if (!entry || !stop || stop >= entry) {
    return { status: 'error', message: '進場價必須大於止損價，且兩者均須 > 0。' };
  }

  const peLevels = {};
  (cfg.progressive_exposure.levels || []).forEach(l => { peLevels[l.level] = l; });
  const expLv = Number(payload.exposure_level ?? 2);
  const lvInfo = peLevels[expLv] || peLevels[2] || { name: 'STANDARD', risk_multiplier: 1.0 };
  const peMult = isSmall ? 1.0 : Number(lvInfo.risk_multiplier || 1.0);

  const riskPerShare = Math.round((entry - stop) * 1e6) / 1e6;
  const stopDistPct = (riskPerShare / entry) * 100;
  const defaultRiskPct = Number(rules.default_risk_per_trade_pct_of_bucket);
  const baseRiskPct = (payload.risk_pct_override !== '' && payload.risk_pct_override != null)
    ? Number(payload.risk_pct_override) : defaultRiskPct;
  const effRiskPct = Math.round(baseRiskPct * peMult * 1000) / 1000;
  let targetRiskUsd = Math.round(bucketEq * (effRiskPct / 100) * 1e6) / 1e6;

  const maxStopPct = Number(rules.max_stop_distance_pct);
  const maxPosPct = Number(
    isSmall ? rules.max_single_position_pct_of_bucket
      : (eng === 'ETF_DEEMER' ? rules.max_etf_position_pct_of_bucket : rules.max_single_position_pct_of_bucket)
  );
  const elderMaxPct = isSmall ? 2.5 : Number(rules.max_risk_per_trade_pct_of_bucket);

  const warnings = [];
  if (isSmall) {
    const maxTotRisk = totalEq * (Number(rules.max_risk_per_trade_pct_of_total_equity) / 100);
    if (targetRiskUsd > maxTotRisk) {
      targetRiskUsd = maxTotRisk;
      warnings.push({ level: 'amber', text: `已觸及小盤單筆總資金上限 (${rules.max_risk_per_trade_pct_of_total_equity}% = ${fmtUsd(maxTotRisk)})，自動壓低風險金額。` });
    }
  }

  const sharesByRisk = Math.floor((targetRiskUsd / riskPerShare) + 1e-9);
  const maxPosUsd = bucketEq * (maxPosPct / 100);
  const sharesByCap = Math.floor((maxPosUsd / entry) + 1e-9);
  const recShares = Math.max(0, Math.min(sharesByRisk, sharesByCap));

  const posUsd = Math.round(recShares * entry * 100) / 100;
  const riskUsd = Math.round(recShares * riskPerShare * 100) / 100;
  const posPctB = bucketEq > 0 ? Math.round((posUsd / bucketEq) * 10000) / 100 : 0;
  const riskPctB = bucketEq > 0 ? Math.round((riskUsd / bucketEq) * 10000) / 100 : 0;
  const riskPctT = totalEq > 0 ? Math.round((riskUsd / totalEq) * 10000) / 100 : 0;

  let blocked = false;
  if (stopDistPct > maxStopPct) {
    blocked = true;
    warnings.push({ level: 'red', text: `止損距離 ${stopDistPct.toFixed(2)}% 超過硬上限 ${maxStopPct}%！應放棄或等待更緊收縮。` });
  } else if (!isSmall && stopDistPct > Number(rules.ideal_stop_distance_pct || 5)) {
    warnings.push({ level: 'amber', text: `止損距離 ${stopDistPct.toFixed(2)}% 高於理想區間 (≤5%)，留意盈虧比。` });
  }
  if (effRiskPct > elderMaxPct) {
    blocked = true;
    warnings.push({ level: 'red', text: `單筆風險 ${effRiskPct}% 違反 Elder 單筆風險上限 (${elderMaxPct}%)！` });
  }
  if (sharesByRisk > sharesByCap) {
    warnings.push({ level: 'info', text: `因止損極緊，受單檔倉位上限 (${maxPosPct}%) 保護，自動鎖定為 ${recShares} 股。` });
  }
  if (expLv === 0 && !isSmall) {
    warnings.push({ level: 'red', text: '目前處於 Level 0 防守現金模式，不建議開立新突破倉位！' });
  }

  const p1 = Math.round((entry + riskPerShare) * 100) / 100;
  const p15 = Math.round((entry + 1.5 * riskPerShare) * 100) / 100;
  const p2 = Math.round((entry + 2 * riskPerShare) * 100) / 100;
  const p3 = Math.round((entry + 3 * riskPerShare) * 100) / 100;
  const limitCap = (entry * (isSmall ? 1.015 : 1.008)).toFixed(2);
  const sym = (payload.symbol || 'TICKER').toUpperCase();

  const exitLadder = isSmall ? [
    { stage: '止損離場 (-1R)', price: stop, pct_from_entry: -stopDistPct, shares: recShares, action: '跌破即離場，嚴禁攤平' },
    { stage: '第一批止盈 (+1.5R)', price: p15, pct_from_entry: 1.5 * stopDistPct, shares: Math.floor(recShares / 2), action: '先賣出一半，止損移至成本/VWAP' },
    { stage: '第二批出清 (+3R)', price: p3, pct_from_entry: 3 * stopDistPct, shares: recShares - Math.floor(recShares / 2), action: '趁拉升清倉；開盤 2 小時後不過夜' },
  ] : [
    { stage: '硬止損 (-1R)', price: stop, pct_from_entry: -stopDistPct, shares: recShares, action: 'IBKR GTC Hard Stop 自動保護' },
    { stage: '移至保本 (+1R)', price: p1, pct_from_entry: stopDistPct, shares: 0, action: '止損上移至成本保本，釋放 Elder 6% 熱度' },
    { stage: '強勢減碼 (+2R)', price: p2, pct_from_entry: 2 * stopDistPct, shares: Math.floor(recShares / 3), action: '賣出 1/3 鎖利，打造免費倉' },
    { stage: '主升段追蹤 (+3R+)', price: p3, pct_from_entry: 3 * stopDistPct, shares: recShares - Math.floor(recShares / 3), action: '沿 10/21 EMA 移動止損' },
  ];

  return {
    status: 'ok',
    blocked,
    symbol: sym,
    engine_type: eng,
    bucket,
    broker,
    entry_price: Math.round(entry * 100) / 100,
    stop_price: Math.round(stop * 100) / 100,
    stop_dist_pct: Math.round(stopDistPct * 100) / 100,
    recommended_shares: recShares,
    position_usd: posUsd,
    position_pct_of_bucket: posPctB,
    dollar_risk_usd: riskUsd,
    risk_pct_of_bucket: riskPctB,
    risk_pct_of_total: riskPctT,
    exit_ladder: exitLadder,
    warnings,
    order_ticket: {
      broker,
      symbol: sym,
      quantity: recShares,
      entry_order: isSmall
        ? `LIMIT / MARKETABLE LIMIT <= ${limitCap} (於 5m ORB 或回踩 VWAP 觸發)`
        : `BUY STOP-LIMIT @ Trigger ${entry.toFixed(2)} / Limit ${limitCap} (DAY)`,
      stop_order: `SELL STOP @ ${stop.toFixed(2)} (${isSmall ? 'DAY' : 'GTC'})`,
      partial_tp_order: `SELL LIMIT ${isSmall ? Math.floor(recShares / 2) : Math.floor(recShares / 3)} sh @ ${(isSmall ? p15 : p2).toFixed(2)}`,
    },
  };
}

function evaluateRiskClientSide(trades, cfg, regimeLevel) {
  const acct = cfg.account;
  const coreEq = Number(acct.core_swing_equity_usd);
  const smallEq = Number(acct.smallcap_equity_usd);
  const coreRules = cfg.risk_rules.core_swing;
  const smallRules = cfg.risk_rules.smallcap;

  const now = new Date();
  const monthPrefix = now.toISOString().slice(0, 7);
  const todayStr = now.toISOString().slice(0, 10);
  const weekStartDate = new Date(now);
  weekStartDate.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const weekStart = weekStartDate.toISOString().slice(0, 10);

  let coreExp = 0, coreRisk = 0, coreOpen = 0, coreMonthPnl = 0;
  let scExp = 0, scRisk = 0, scOpen = 0, scDailyR = 0, scWeeklyR = 0, scMonthPnl = 0;
  const closedCore = [];

  trades.forEach(t => {
    const b = t.bucket || ENGINE_BUCKET_MAP[t.engine_type] || 'core_swing';
    if (t.status === 'OPEN') {
      const pv = Number(t.entry_price) * Number(t.shares);
      const rk = Math.max(0, (Number(t.entry_price) - Number(t.current_stop)) * Number(t.shares));
      if (b === 'smallcap') { scExp += pv; scRisk += rk; scOpen += 1; }
      else { coreExp += pv; coreRisk += rk; coreOpen += 1; }
    } else if (t.status === 'CLOSED') {
      const d = String(t.exit_date || t.entry_date || '');
      const pnl = Number(t.realized_pnl || 0);
      const rm = Number(t.r_multiple || 0);
      if (b === 'smallcap') {
        if (d.startsWith(monthPrefix)) scMonthPnl += pnl;
        if (d.slice(0, 10) === todayStr) scDailyR += rm;
        if (d.slice(0, 10) >= weekStart) scWeeklyR += rm;
      } else {
        closedCore.push(t);
        if (d.startsWith(monthPrefix)) coreMonthPnl += pnl;
      }
    }
  });

  closedCore.sort((a, b) => String(b.exit_date || b.id).localeCompare(String(a.exit_date || a.id)));
  let consecLoss = 0;
  for (const t of closedCore) {
    if (Number(t.realized_pnl || 0) < 0) consecLoss += 1;
    else break;
  }

  const heatUsd = Math.max(0, -coreMonthPnl) + coreRisk;
  const heatPct = coreEq > 0 ? Math.round((heatUsd / coreEq) * 10000) / 100 : 0;
  const limitPct = Number(coreRules.elder_monthly_max_drawdown_pct || 6);
  const remUsd = Math.max(0, Math.round((coreEq * limitPct / 100 - heatUsd) * 100) / 100);

  let elderStatus = 'OK', elderZh = '安全 — 月度風控額度充足';
  if (heatPct >= limitPct) { elderStatus = 'LOCKED'; elderZh = '紅燈熔斷 — 已達 Elder 6% 月度上限，本月停止開新倉！'; }
  else if (heatPct >= limitPct * 0.67) { elderStatus = 'WARNING'; elderZh = '黃燈警戒 — 已耗逾 4% 月度額度，單筆風險減半！'; }

  let effLv = Number(regimeLevel ?? 2);
  let overrideReason = null;
  if (elderStatus === 'LOCKED') { effLv = 0; overrideReason = '觸發 Elder 6% 月度熔斷，強制降至 Level 0 防守'; }
  else if (consecLoss >= Number(coreRules.consecutive_loss_halve_threshold || 3)) {
    effLv = Math.min(effLv, 1);
    overrideReason = `主帳戶連續虧損 ${consecLoss} 筆，自動降至 Level 1 試探倉`;
  } else if (elderStatus === 'WARNING') {
    effLv = Math.min(effLv, 1);
    overrideReason = 'Elder 月度熱度逾 4%，風險自動減半';
  }

  const lvMeta = (cfg.progressive_exposure.levels || []).find(l => l.level === effLv) || { max_invested_pct: 75, risk_multiplier: 1.0, name: 'STANDARD' };
  const dailyLim = Number(smallRules.daily_max_loss_r || 2);
  const weeklyLim = Number(smallRules.weekly_max_loss_r || 5);
  const scLocked = scDailyR <= -dailyLim || scWeeklyR <= -weeklyLim;

  return {
    core_swing: {
      broker: acct.core_swing_broker || 'IBKR',
      equity_usd: coreEq,
      open_positions: coreOpen,
      max_positions: Number(coreRules.max_concurrent_positions || 6),
      invested_pct: coreEq > 0 ? Math.round((coreExp / coreEq) * 1000) / 10 : 0,
      allowed_max_invested_pct: lvMeta.max_invested_pct,
      open_risk_usd: Math.round(coreRisk * 100) / 100,
      monthly_realized_pnl_usd: Math.round(coreMonthPnl * 100) / 100,
      elder_heat_pct: heatPct,
      elder_limit_pct: limitPct,
      elder_remaining_usd: remUsd,
      elder_status: elderStatus,
      elder_status_zh: elderZh,
      effective_exposure_level: effLv,
      risk_multiplier: lvMeta.risk_multiplier,
      override_reason: overrideReason,
    },
    smallcap: {
      broker: acct.smallcap_broker || 'FUTU',
      equity_usd: smallEq,
      open_positions: scOpen,
      max_positions: Number(smallRules.max_concurrent_positions || 2),
      daily_r: Math.round(scDailyR * 100) / 100,
      daily_limit_r: dailyLim,
      weekly_r: Math.round(scWeeklyR * 100) / 100,
      weekly_limit_r: weeklyLim,
      monthly_realized_pnl_usd: Math.round(scMonthPnl * 100) / 100,
      status: scLocked ? 'LOCKED' : 'OK',
    },
  };
}

function statsGroupClientSide(closed) {
  const n = closed.length;
  if (!n) return { count: 0, win_rate_pct: 0, avg_win_r: 0, avg_loss_r: 0, expectancy_r: 0, total_pnl_usd: 0, discipline_rate_pct: 100 };
  const wins = closed.filter(t => Number(t.realized_pnl) > 0);
  const losses = closed.filter(t => Number(t.realized_pnl) <= 0);
  const wr = wins.length / n;
  const avgW = wins.length ? wins.reduce((s, t) => s + Number(t.r_multiple), 0) / wins.length : 0;
  const avgL = losses.length ? Math.abs(losses.reduce((s, t) => s + Number(t.r_multiple), 0) / losses.length) : 0;
  const exp = wr * avgW - (1 - wr) * avgL;
  const pnl = closed.reduce((s, t) => s + Number(t.realized_pnl), 0);
  const disc = closed.filter(t => t.discipline_ok).length;
  return {
    count: n,
    win_rate_pct: Math.round(wr * 1000) / 10,
    avg_win_r: Math.round(avgW * 100) / 100,
    avg_loss_r: Math.round(avgL * 100) / 100,
    expectancy_r: Math.round(exp * 1000) / 1000,
    total_pnl_usd: Math.round(pnl * 100) / 100,
    discipline_rate_pct: Math.round((disc / n) * 1000) / 10,
  };
}

function computeAnalyticsClientSide(trades) {
  const closed = trades.filter(t => t.status === 'CLOSED');
  const by_engine = {};
  ['VCP_SWING', 'ETF_DEEMER', 'EP_GAP', 'SMALLCAP_INTRA'].forEach(e => {
    by_engine[e] = statsGroupClientSide(closed.filter(t => t.engine_type === e));
  });
  const chrono = [...closed].sort((a, b) => String(a.exit_date || '').localeCompare(String(b.exit_date || '')) || (a.id - b.id));
  let cumR = 0, cumPnl = 0;
  const equity_curve = chrono.map((t, i) => {
    cumR += Number(t.r_multiple || 0);
    cumPnl += Number(t.realized_pnl || 0);
    return { seq: i + 1, symbol: t.symbol, r_multiple: Number(t.r_multiple || 0), cum_r: Math.round(cumR * 100) / 100, cum_pnl: Math.round(cumPnl * 100) / 100 };
  });
  return { overall: statsGroupClientSide(closed), by_engine, equity_curve };
}

// =========================================================================
// Dual-Source Instant Data Loader (live-data branch first -> fallback ./data)
// =========================================================================
async function fetchJsonOpt(url) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

async function resolveLiveDataRef(repo) {
  // Resolve exact latest commit SHA of live-data branch to bypass raw.githubusercontent.com 5-min branch cache!
  try {
    const url = `https://api.github.com/repos/${repo}/git/ref/heads/live-data?_=${Date.now()}`;
    let r = await fetch(url, { headers: getGhHeaders(true), cache: 'no-store' });
    if (r.status === 401) r = await fetch(url, { headers: getGhHeaders(false), cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      const sha = j && j.object && j.object.sha;
      if (sha && /^[0-9a-f]{40}$/i.test(sha)) return sha;
    }
  } catch {}
  return 'live-data';
}

async function loadOverview() {
  try {
    if (STATE.mode === 'local') {
      const data = await apiJson('./api/overview');
      STATE = { ...STATE, ...data, dataSourceLabel: '本機即時伺服器 (SQLite + Yahoo/SEC)' };
    } else {
      const bust = `?t=${Date.now()}`;
      const repo = detectCloudRepoFromLocation();
      const refOrSha = await resolveLiveDataRef(repo);
      const isSha = refOrSha !== 'live-data';
      const rawBase = `https://raw.githubusercontent.com/${repo}/${refOrSha}/`;
      const localBase = './data/';

      // Compare live-data manifest vs local Pages manifest, use whichever is NEWER!
      const [rawMan, locMan] = await Promise.all([
        fetchJsonOpt(rawBase + 'manifest.json' + (isSha ? '' : bust)),
        fetchJsonOpt(localBase + 'manifest.json' + bust),
      ]);

      let base = localBase;
      let chosenMan = locMan;
      let qSuffix = bust;
      STATE.dataSourceLabel = 'GitHub Pages 備援快照';
      if (rawMan && rawMan.deployed_at) {
        const rawT = new Date(rawMan.deployed_at).getTime();
        const locT = (locMan && locMan.deployed_at) ? new Date(locMan.deployed_at).getTime() : 0;
        if (rawT >= locT) {
          base = rawBase;
          chosenMan = rawMan;
          qSuffix = isSha ? '' : bust;
          STATE.dataSourceLabel = isSha
            ? `GitHub live-data 零快取 (${refOrSha.slice(0, 7)})`
            : 'GitHub live-data 分支';
        }
      }

      const [cfgDef, etf, vcp, sc, buyOps, hist] = await Promise.all([
        fetchJsonOpt(base + 'config.default.json' + qSuffix),
        fetchJsonOpt(base + 'deemer_etf_latest.json' + qSuffix),
        fetchJsonOpt(base + 'minervini_vcp_latest.json' + qSuffix),
        fetchJsonOpt(base + 'smallcap_radar_latest.json' + qSuffix),
        fetchJsonOpt(base + 'buy_opportunities_latest.json' + qSuffix),
        fetchJsonOpt(base + 'scan_history.json' + qSuffix),
      ]);

      const cfg = loadCloudConfig(cfgDef);
      const trades = loadCloudTrades();
      const regLv = (etf && etf.regime) ? etf.regime.recommended_exposure_level : 2;
      STATE.manifest = chosenMan;
      STATE.cloudRepo = (chosenMan && chosenMan.github_repository) || repo;
      STATE.workflowFile = (chosenMan && chosenMan.workflow_file) || 'hourly_scan.yml';
      STATE.config = cfg;
      STATE.etf_scan = etf;
      STATE.vcp_scan = vcp;
      STATE.smallcap_scan = sc;
      STATE.buy_opportunities = buyOps;
      STATE.scan_history = (hist && Array.isArray(hist.runs)) ? hist.runs : [];
      STATE.trades = trades;
      STATE.risk_status = evaluateRiskClientSide(trades, cfg, regLv);
      STATE.analytics = computeAnalyticsClientSide(trades);
    }
    STATE.lastCheckedAt = new Date();
    renderAll();
  } catch (err) {
    showToast('載入系統狀態失敗：' + err.message);
  }
}

// =========================================================================
// Live Streaming Quote Updater (Local / Finnhub Free / Cloudflare Worker)
// =========================================================================
function collectPrioritySymbols() {
  const syms = new Set(['SPY', 'QQQ', 'IWM']);
  const bo = STATE.buy_opportunities;
  if (bo) {
    (bo.top_picks || []).forEach(p => syms.add(p.symbol));
    (bo.vcp_buys || []).slice(0, 8).forEach(p => syms.add(p.symbol));
    (bo.smallcap_buys || []).slice(0, 6).forEach(p => syms.add(p.symbol));
  }
  return Array.from(syms).slice(0, 22);
}

async function refreshLiveQuotes(manual = false) {
  const syms = collectPrioritySymbols();
  if (!syms.length) return;
  const txtEl = document.getElementById('live-quote-text');

  try {
    let incoming = {};
    if (STATE.mode === 'local') {
      const r = await fetchJsonOpt(`./api/quotes?symbols=${encodeURIComponent(syms.join(','))}`);
      if (r && r.quotes) incoming = r.quotes;
    } else {
      const worker = (localStorage.getItem(LS_KEYS.workerUrl) || '').trim().replace(/\/+$/, '');
      const fkey = (localStorage.getItem(LS_KEYS.finnhubKey) || '').trim();
      if (worker) {
        const r = await fetchJsonOpt(`${worker}/quotes?symbols=${encodeURIComponent(syms.join(','))}`);
        if (r && r.quotes) incoming = r.quotes;
      } else if (fkey) {
        // Respect Finnhub 60/min free tier: query top 15 symbols in parallel
        const batch = syms.slice(0, 15);
        await Promise.all(batch.map(async s => {
          const q = await fetchJsonOpt(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(s)}&token=${encodeURIComponent(fkey)}`);
          if (q && q.c && q.c > 0) {
            incoming[s] = { price: Number(q.c), change_pct: Number(q.dp || 0) };
          }
        }));
      } else {
        return;
      }
    }

    const updatedCount = Object.keys(incoming).length;
    if (updatedCount > 0) {
      const nowMs = Date.now();
      Object.entries(incoming).forEach(([sym, q]) => {
        if (q && q.price) {
          const prev = STATE.liveQuotes[sym] ? STATE.liveQuotes[sym].price : null;
          STATE.liveQuotes[sym] = {
            price: Number(q.price),
            change_pct: q.change_pct != null ? Number(q.change_pct) : null,
            dir: prev == null ? '' : (q.price > prev ? 'up' : (q.price < prev ? 'dn' : '')),
            ts: nowMs,
          };
        }
      });
      if (txtEl) txtEl.textContent = `即時跳價 ${updatedCount} 檔 (${fmtHktClock(new Date())})`;
      renderOpportunitiesBoard();
      renderVcpTable();
      if (manual) showToast(`⚡ 已更新 ${updatedCount} 檔即時報價！`);
    } else if (manual) {
      showToast('暫未取得即時報價，請確認 API Key 或 Worker 網址是否正確。');
    }
  } catch (e) {
    if (manual) showToast('即時報價連線失敗：' + e.message);
  }
}

function startLiveQuoteLoop() {
  clearInterval(LIVE_QUOTE_TIMER);
  if (!hasLiveQuoteProvider()) return;
  const intervalMs = STATE.mode === 'local' ? 30000 : 25000;
  refreshLiveQuotes(false);
  LIVE_QUOTE_TIMER = setInterval(() => {
    if (document.hidden) return;
    const sess = computeUsMarketSession().code;
    if (sess === 'CLOSED') return; // Save API quota on weekends/night
    refreshLiveQuotes(false);
  }, intervalMs);
}

// =========================================================================
// GitHub Actions Live Status & One-Click Cloud Scan (hourly_scan.yml ~35s!)
// =========================================================================
function getGhHeaders(includeAuth = true) {
  const h = { Accept: 'application/vnd.github+json' };
  const pat = localStorage.getItem(LS_KEYS.ghPat);
  if (includeAuth && pat) h.Authorization = `Bearer ${pat}`;
  return h;
}

async function fetchCloudActionsStatus() {
  if (STATE.mode !== 'cloud') return null;
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const wf = STATE.workflowFile || 'hourly_scan.yml';
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${wf}/runs?per_page=3&_=${Date.now()}`;
  const badge = document.getElementById('cloud-actions-badge');
  try {
    let res = await fetch(url, { headers: getGhHeaders(true), cache: 'no-store' });
    if (res.status === 401) res = await fetch(url, { headers: getGhHeaders(false), cache: 'no-store' });
    if (!res.ok) {
      badge.textContent = '雲端排程：點此查看 Actions ↗';
      badge.href = `https://github.com/${repo}/actions`;
      badge.className = 'actions-link';
      return null;
    }
    const data = await res.json();
    const run = (data.workflow_runs || [])[0] || null;
    STATE.lastActionsRun = run;
    renderCloudActionsBadge(run, repo);
    if (run && (run.status === 'in_progress' || run.status === 'queued') && !CLOUD_POLL_TIMER) {
      startCloudRunPolling(getLatestDataTimestamp(), run.id, new Date(run.created_at).getTime());
    }
    return run;
  } catch {
    badge.textContent = '雲端排程：點此查看 Actions ↗';
    badge.href = `https://github.com/${repo}/actions`;
    badge.className = 'actions-link';
    return null;
  }
}

function renderCloudActionsBadge(run, repo) {
  const badge = document.getElementById('cloud-actions-badge');
  if (!badge) return;
  if (!run) {
    badge.textContent = '雲端排程：尚無執行紀錄';
    badge.href = `https://github.com/${repo}/actions`;
    badge.className = 'actions-link';
    return;
  }
  badge.href = run.html_url || `https://github.com/${repo}/actions`;
  if (run.status === 'in_progress' || run.status === 'queued') {
    const sec = Math.max(0, Math.floor((Date.now() - new Date(run.created_at).getTime()) / 1000));
    badge.textContent = run.status === 'queued' ? `⏳ 雲端排隊中 (${sec}s)` : `🔄 雲端掃描中 (${sec}s)...`;
    badge.className = 'actions-link running';
  } else if (run.conclusion === 'success') {
    badge.textContent = `🟢 雲端上次掃描：成功 (${fmtHktShort(run.updated_at)} HKT)`;
    badge.className = 'actions-link ok';
  } else {
    badge.textContent = `🔴 雲端上次掃描：${run.conclusion || run.status} ↗`;
    badge.className = 'actions-link fail';
  }
}

async function checkCloudNow(userInitiated = false) {
  const prevTs = getLatestDataTimestamp();
  const btn = document.getElementById('btn-check-snapshot');
  if (btn && userInitiated) { btn.disabled = true; btn.textContent = '檢查中...'; }
  try {
    await loadOverview();
    await fetchCloudActionsStatus();
    if (hasLiveQuoteProvider()) await refreshLiveQuotes(false);
    const newTs = getLatestDataTimestamp();
    if (userInitiated) {
      if (newTs && newTs !== prevTs) {
        showToast(`✅ 已從 live-data 載入最新掃描（${fmtHktTime(newTs)}）！`, 4500);
      } else {
        showToast(`已於 ${fmtHktClock(STATE.lastCheckedAt)} 檢查：目前為 ${fmtHktTime(newTs)}，欲立即重掃請按「🚀 一鍵雲端掃描」。`, 4500);
      }
    }
  } finally {
    if (btn && userInitiated) { btn.disabled = false; btn.textContent = '檢查快照'; }
  }
}

function onPrimaryScanClick() {
  if (STATE.mode === 'local') { runAllScans(false); return; }
  if (localStorage.getItem(LS_KEYS.ghPat)) triggerGithubWorkflowDispatch();
  else openCloudSyncModal();
}

function openCloudSyncModal() {
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  document.getElementById('cloud-pat-input').value = localStorage.getItem(LS_KEYS.ghPat) || '';
  document.getElementById('finnhub-key-input').value = localStorage.getItem(LS_KEYS.finnhubKey) || '';
  document.getElementById('worker-url-input').value = localStorage.getItem(LS_KEYS.workerUrl) || '';
  document.getElementById('cron-guide-pre').textContent =
    `URL:    https://api.github.com/repos/${repo}/actions/workflows/hourly_scan.yml/dispatches\n` +
    `Method: POST\n` +
    `Header: Authorization: Bearer <你的 GitHub PAT>\n` +
    `Header: Accept: application/vnd.github+json\n` +
    `Header: Content-Type: application/json\n` +
    `Body:   {"ref":"main"}`;
  document.getElementById('modal-cloud-sync').classList.remove('hidden');
}

function copyCronConfig() {
  navigator.clipboard.writeText(document.getElementById('cron-guide-pre').textContent)
    .then(() => showToast('已複製 cron-job.org 零延遲每小時排程設定！'));
}

function _persistCloudInputs() {
  const pat = (document.getElementById('cloud-pat-input').value || '').trim();
  const fk = (document.getElementById('finnhub-key-input').value || '').trim();
  const wk = (document.getElementById('worker-url-input').value || '').trim();
  if (pat) localStorage.setItem(LS_KEYS.ghPat, pat); else localStorage.removeItem(LS_KEYS.ghPat);
  if (fk) localStorage.setItem(LS_KEYS.finnhubKey, fk); else localStorage.removeItem(LS_KEYS.finnhubKey);
  if (wk) localStorage.setItem(LS_KEYS.workerUrl, wk); else localStorage.removeItem(LS_KEYS.workerUrl);
  applyModeUi();
  startLiveQuoteLoop();
  return pat;
}

function saveCloudSettingsOnly() {
  _persistCloudInputs();
  closeModal('modal-cloud-sync');
  showToast('已儲存即時報價與雲端授權設定（僅保存於本機瀏覽器）！');
}

function clearCloudSettings() {
  localStorage.removeItem(LS_KEYS.ghPat);
  localStorage.removeItem(LS_KEYS.finnhubKey);
  localStorage.removeItem(LS_KEYS.workerUrl);
  STATE.liveQuotes = {};
  clearInterval(LIVE_QUOTE_TIMER);
  applyModeUi();
  closeModal('modal-cloud-sync');
  showToast('已清除本機瀏覽器內儲存的金鑰與設定。');
}

async function savePatAndTriggerScan() {
  const pat = _persistCloudInputs();
  if (!pat) {
    showToast('請貼上 GitHub Fine-grained Token，或按左側「免 Token 手動觸發」按鈕。');
    return;
  }
  closeModal('modal-cloud-sync');
  await triggerGithubWorkflowDispatch();
}

function openGithubActionsAndWatch() {
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  closeModal('modal-cloud-sync');
  const url = `https://github.com/${repo}/actions/workflows/hourly_scan.yml`;
  window.open(url, '_blank');
  showSyncBanner('👀 監聽模式啟動：請在新分頁按「Run workflow」，完成後（約 35 秒）此頁將自動秒載最新數據...', '', url);
  startCloudRunPolling(getLatestDataTimestamp(), null, Date.now());
}

async function triggerGithubWorkflowDispatch() {
  const pat = localStorage.getItem(LS_KEYS.ghPat);
  if (!pat) { openCloudSyncModal(); return; }
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const prevTs = getLatestDataTimestamp();
  const btn = document.getElementById('btn-scan-live');
  btn.disabled = true;
  STATE.scanning = true;
  showSyncBanner('🚀 正在向 GitHub 雲端送出全市場掃描指令（極速 live-data 模式，約 35 秒）...', '', `https://github.com/${repo}/actions`);

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/hourly_scan.yml/dispatches`, {
      method: 'POST',
      headers: { ...getGhHeaders(true), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (res.status === 204) {
      showSyncBanner('⏳ 掃描指令已送達！等待 GitHub Runner 啟動...', '', `https://github.com/${repo}/actions`);
      startCloudRunPolling(prevTs, null, Date.now());
    } else if (res.status === 401 || res.status === 403) {
      STATE.scanning = false; btn.disabled = false;
      showSyncBanner('❌ Token 權限不足：請確認 Fine-grained Token 已勾選 us-stock-system 的 Actions: Read and write。', 'error');
      openCloudSyncModal();
    } else {
      const txt = await res.text();
      STATE.scanning = false; btn.disabled = false;
      showSyncBanner(`❌ 觸發失敗 (HTTP ${res.status})：${txt.slice(0, 120)}`, 'error');
    }
  } catch (err) {
    STATE.scanning = false; btn.disabled = false;
    showSyncBanner('❌ 無法連線 GitHub API：' + err.message, 'error');
  }
}

function startCloudRunPolling(prevTs, knownRunId = null, triggeredAtMs = Date.now()) {
  clearInterval(CLOUD_POLL_TIMER);
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const btn = document.getElementById('btn-scan-live');
  let phase = 'actions';
  let completedAtMs = 0;

  CLOUD_POLL_TIMER = setInterval(async () => {
    const elapsedSec = Math.max(1, Math.floor((Date.now() - triggeredAtMs) / 1000));
    if (elapsedSec > 360) {
      clearInterval(CLOUD_POLL_TIMER); CLOUD_POLL_TIMER = null;
      STATE.scanning = false; if (btn) btn.disabled = false;
      showSyncBanner('⏱ 監聽逾時，請點右側查看 GitHub Actions 進度。', 'error', `https://github.com/${repo}/actions`);
      return;
    }

    if (phase === 'actions') {
      const run = await fetchCloudActionsStatus();
      if (!run) return;
      const runCreatedMs = new Date(run.created_at).getTime();
      const isTarget = (knownRunId && run.id === knownRunId) || (runCreatedMs >= triggeredAtMs - 20000);
      if (!isTarget) {
        showSyncBanner(`⏳ 等待 GitHub 接收新掃描任務 (${elapsedSec}s)...`, '', `https://github.com/${repo}/actions`);
        return;
      }
      if (run.status === 'queued') {
        showSyncBanner(`⏳ 雲端排隊中 (${elapsedSec}s)...`, '', run.html_url);
      } else if (run.status === 'in_progress') {
        showSyncBanner(`⚙️ 正在掃描 76 檔 ETF ＋ 250+ 檔全美股 ＋ 小盤 SEC 排雷 ＋ 買入建議 (${elapsedSec}s)...`, '', run.html_url);
      } else if (run.status === 'completed') {
        if (run.conclusion === 'success') {
          phase = 'data_wait';
          completedAtMs = Date.now();
          showSyncBanner(`📦 掃描完成！正在從 live-data 零快取分支秒載最新買入機會 (${elapsedSec}s)...`, '', run.html_url);
        } else {
          clearInterval(CLOUD_POLL_TIMER); CLOUD_POLL_TIMER = null;
          STATE.scanning = false; if (btn) btn.disabled = false;
          showSyncBanner(`❌ 雲端掃描失敗 (${run.conclusion})，請點右側查看日誌。`, 'error', run.html_url);
        }
      }
    } else if (phase === 'data_wait') {
      await loadOverview();
      const curTs = getLatestDataTimestamp();
      const waited = Math.floor((Date.now() - completedAtMs) / 1000);
      if ((curTs && curTs !== prevTs) || waited > 25) {
        clearInterval(CLOUD_POLL_TIMER); CLOUD_POLL_TIMER = null;
        STATE.scanning = false; if (btn) btn.disabled = false;
        showSyncBanner(`✅ 全市場掃描完成！已秒載最新數據與買入建議：${fmtHktTime(curTs)}`, 'done');
        showToast(`✅ 已更新至最新數據（${fmtHktTime(curTs)}）！`, 5000);
      }
    }
  }, 4000);
}

// =========================================================================
// Auto-Refresh Timer (Countdown)
// =========================================================================
function initAutoRefresh() {
  const savedMin = localStorage.getItem(LS_KEYS.refreshMin);
  const savedScope = localStorage.getItem(LS_KEYS.refreshScope);
  const sel = document.getElementById('auto-refresh-select');
  const scopeSel = document.getElementById('auto-refresh-scope');
  if (savedMin !== null && sel) sel.value = savedMin;
  if (savedScope !== null && scopeSel) scopeSel.value = savedScope;
  scheduleAutoRefresh();
}

function onAutoRefreshChange() {
  const mins = document.getElementById('auto-refresh-select').value;
  localStorage.setItem(LS_KEYS.refreshMin, mins);
  scheduleAutoRefresh();
  showToast(mins === '0' ? '已關閉自動刷新' : `已設定每 ${mins} 分鐘自動刷新`);
}

function onAutoRefreshScopeChange() {
  localStorage.setItem(LS_KEYS.refreshScope, document.getElementById('auto-refresh-scope').value);
}

function scheduleAutoRefresh() {
  clearInterval(REFRESH_TIMER);
  const mins = parseInt(document.getElementById('auto-refresh-select').value, 10) || 0;
  const cdEl = document.getElementById('refresh-countdown');
  if (mins <= 0) { cdEl.textContent = 'OFF'; return; }
  REFRESH_REMAINING_SEC = mins * 60;
  updateCountdownLabel();
  REFRESH_TIMER = setInterval(async () => {
    if (STATE.scanning) return;
    REFRESH_REMAINING_SEC -= 1;
    if (REFRESH_REMAINING_SEC <= 0) {
      REFRESH_REMAINING_SEC = mins * 60;
      await triggerAutoRefreshTick();
    }
    updateCountdownLabel();
  }, 1000);
}

function updateCountdownLabel() {
  const m = Math.floor(REFRESH_REMAINING_SEC / 60);
  const s = REFRESH_REMAINING_SEC % 60;
  document.getElementById('refresh-countdown').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function triggerAutoRefreshTick() {
  if (STATE.scanning) return;
  if (STATE.mode === 'cloud') {
    const prevTs = getLatestDataTimestamp();
    await loadOverview();
    await fetchCloudActionsStatus();
    const newTs = getLatestDataTimestamp();
    if (newTs && newTs !== prevTs) {
      showToast(`✅ 自動刷新已載入最新雲端每小時掃描（${fmtHktTime(newTs)}）！`, 4500);
    }
    return;
  }
  const scope = document.getElementById('auto-refresh-scope').value;
  STATE.scanning = true;
  showSyncBanner(scope === 'smallcap' ? '🔄 自動刷新：更新小盤雷達與即時報價...' : '🔄 自動刷新：重掃全市場三引擎與買入建議...');
  try {
    if (scope === 'smallcap') {
      await apiJson('./api/scan/smallcap', { method: 'POST', body: JSON.stringify({ demo: false }) });
    } else {
      await apiJson('./api/scan/all', { method: 'POST', body: JSON.stringify({ demo: false, force_refresh: true, expand_finviz: true }) });
    }
    await loadOverview();
    showSyncBanner(`✅ 自動刷新完成！${fmtHktTime(getLatestDataTimestamp())}`, 'done');
  } catch {
    showSyncBanner('⚠️ 自動刷新暫時失敗，將於下個週期重試。', 'error');
  } finally {
    STATE.scanning = false;
  }
}

// =========================================================================
// Rendering
// =========================================================================
function renderAll() {
  updateMarketSessionBadge();
  renderTopBar();
  renderOpportunitiesBoard();
  renderOverviewTab();
  renderScanHistory();
  renderEtfTable();
  renderVcpTable();
  renderSmallCapCards();
  renderJournalAndAnalytics();
  renderChecklist();
}

function renderTopBar() {
  const latestIso = getLatestDataTimestamp();
  const dataDate = (STATE.etf_scan && STATE.etf_scan.data_as_of) ? ` (美股日線 ${STATE.etf_scan.data_as_of})` : '';
  document.getElementById('last-updated-text').textContent = `數據掃描：${fmtHktTime(latestIso)}${dataDate}`;
  const age = computeAgeInfo(latestIso);
  const ageEl = document.getElementById('data-age-badge');
  ageEl.textContent = age.text;
  ageEl.className = `age-pill ${age.cls}`;
  document.getElementById('last-checked-text').textContent = `上次檢查：${fmtHktClock(STATE.lastCheckedAt)}`;

  const reg = STATE.etf_scan && STATE.etf_scan.regime;
  const pillReg = document.getElementById('pill-regime');
  if (reg) {
    pillReg.textContent = `大盤：${reg.light === 'GREEN' ? '綠燈' : reg.light === 'YELLOW' ? '黃燈' : '紅燈'} ${reg.score}`;
    pillReg.className = `status-text ${reg.light === 'GREEN' ? 'ok' : reg.light === 'YELLOW' ? 'warn' : 'danger'}`;
  }

  const cs = STATE.risk_status && STATE.risk_status.core_swing;
  const sc = STATE.risk_status && STATE.risk_status.smallcap;
  if (cs) {
    const pe = document.getElementById('pill-elder');
    pe.textContent = `ELDER 6%：${cs.elder_heat_pct}%`;
    pe.className = `status-text ${cs.elder_status === 'OK' ? 'ok' : cs.elder_status === 'WARNING' ? 'warn' : 'danger'}`;
    const lvlSel = document.getElementById('calc-level');
    if (lvlSel && !window._userChangedLevel) lvlSel.value = String(cs.effective_exposure_level);
  }
  if (sc) {
    const ps = document.getElementById('pill-smallcap');
    ps.textContent = `小盤：${sc.daily_r > 0 ? '+' : ''}${sc.daily_r}R`;
    ps.className = `status-text ${sc.status === 'OK' ? 'ok' : 'danger'}`;
  }
}

function setOpFilter(f, btn) {
  STATE.opFilter = f;
  document.querySelectorAll('[data-op-filter]').forEach(b => b.classList.remove('active'));
  const target = btn || document.querySelector(`[data-op-filter="${f}"]`);
  if (target) target.classList.add('active');
  renderOpportunitiesBoard();
}

function renderOpportunitiesBoard() {
  const bo = STATE.buy_opportunities;
  const grid = document.getElementById('opportunities-grid');
  if (!bo) {
    grid.innerHTML = '<div class="muted" style="padding:12px">尚未產生買入機會推薦，請等待雲端每小時掃描完成或按右上角「🚀 一鍵立即掃描」。</div>';
    return;
  }

  const pos = bo.posture || {};
  const cnt = bo.counts || {};
  const rawTitle = (pos.title || '每小時買入機會推薦').replace(/^[🔴🟡🟢🎯⚠️\s]+/u, '');
  const dotCls = pos.light === 'GREEN' ? 'green' : pos.light === 'YELLOW' ? 'amber' : 'red';
  document.getElementById('op-posture-title').innerHTML = `<span class="posture-dot ${dotCls}" aria-hidden="true"></span>${rawTitle}`;
  document.getElementById('op-posture-summary').textContent = pos.summary || '';
  const cBadge = document.getElementById('op-count-badge');
  cBadge.textContent = `已掃 ${cnt.stocks_scanned || 0} 股 + 76 ETF ｜ 推薦 ${cnt.total_buy_ideas || 0} ｜ 避雷 ${cnt.avoid_traps || 0}`;
  cBadge.className = `badge ${pos.light === 'GREEN' ? 'badge-green' : pos.light === 'YELLOW' ? 'badge-amber' : 'badge-red'}`;

  document.getElementById('cnt-top').textContent = `(${(bo.top_picks || []).length})`;
  document.getElementById('cnt-vcp').textContent = `(${(bo.vcp_buys || []).length})`;
  document.getElementById('cnt-etf').textContent = `(${(bo.etf_buys || []).length})`;
  document.getElementById('cnt-sc').textContent = `(${(bo.smallcap_buys || []).length})`;
  document.getElementById('cnt-avoid').textContent = `(${(bo.avoid_traps || []).length})`;
  if (bo.disclaimer) document.getElementById('op-disclaimer').textContent = bo.disclaimer;

  const cfg = STATE.config || defaultCloudConfig();
  const effLv = (STATE.risk_status && STATE.risk_status.core_swing) ? STATE.risk_status.core_swing.effective_exposure_level : (pos.recommended_exposure_level ?? 2);
  document.getElementById('op-sizing-note').textContent =
    `股數已依你的資金 (${fmtUsd(cfg.account.total_equity_usd)} · Level ${effLv}) 即時換算`;

  if (STATE.opFilter === 'AVOID') {
    const traps = bo.avoid_traps || [];
    grid.innerHTML = traps.map(t => `
      <div class="op-card trap">
        <div class="op-top">
          <div>
            <span class="op-sym">${t.symbol}</span>
            <span class="badge badge-neutral" style="margin-left:6px">${t.source}</span>
          </div>
          <span class="badge badge-red">${t.trap_type}</span>
        </div>
        <div class="small-note" style="color:#fca5a5">${t.reason}</div>
        <div class="op-footer">
          <span class="muted">參考價 $${Number(t.price || 0).toFixed(2)}</span>
          <button class="btn btn-sm btn-outline" onclick="openLiveChart('${t.symbol}')">CHART</button>
        </div>
      </div>
    `).join('') || '<div class="muted" style="padding:12px">目前無高風險避雷標的。</div>';
    return;
  }

  let items = bo.top_picks || [];
  if (STATE.opFilter === 'VCP') items = bo.vcp_buys || [];
  else if (STATE.opFilter === 'ETF') items = bo.etf_buys || [];
  else if (STATE.opFilter === 'SC') items = bo.smallcap_buys || [];

  if (!items.length) {
    grid.innerHTML = '<div class="muted" style="padding:12px">此策略分類目前沒有符合嚴格風控門檻的買入機會（寧缺勿濫，保持耐心等待！）。</div>';
    return;
  }

  grid.innerHTML = items.map(p => {
    const lq = STATE.liveQuotes[p.symbol];
    const dispPx = lq ? lq.price : Number(p.price);
    const dispChg = (lq && lq.change_pct != null) ? lq.change_pct : Number(p.ret_1d || 0);
    const flashCls = lq ? (lq.dir === 'up' ? 'flash-up' : (lq.dir === 'dn' ? 'flash-dn' : '')) : '';
    const liveCrossPivot = (p.engine_type === 'VCP_SWING' && lq && lq.price >= p.entry_price && p.action_code === 'BUY_STOP_ORDER');

    // Recompute exact suggested shares for user's OWN equity!
    const sz = calcPositionClientSide({
      symbol: p.symbol,
      engine_type: p.engine_type,
      entry_price: p.entry_price,
      stop_price: p.stop_price,
      exposure_level: effLv,
    }, cfg);
    const sh = sz.status === 'ok' ? sz.recommended_shares : (p.suggested_shares_default || 0);
    const riskDollar = sz.status === 'ok' ? fmtUsd(sz.dollar_risk_usd) : '';

    let cardCls = 'stop-order';
    let actBadge = 'badge-blue';
    if (p.action_code === 'BUY_BREAKOUT' || liveCrossPivot) { cardCls = 'breakout'; actBadge = 'badge-green'; }
    else if (p.engine_type === 'ETF_DEEMER') { cardCls = 'etf'; actBadge = 'badge-blue'; }
    else if (p.engine_type === 'SMALLCAP_INTRA' || p.engine_type === 'EP_GAP') { cardCls = 'smallcap'; actBadge = 'badge-amber'; }
    if (p.action_code === 'WATCH_ONLY') actBadge = 'badge-red';

    const actText = liveCrossPivot ? '⚡ 即時剛突破樞紐！' : p.action_zh;
    const reasonsHtml = (p.reasons || []).map(r => `<li>${r}</li>`).join('');

    return `
      <div class="op-card ${cardCls}">
        <div class="op-top">
          <div>
            <div class="op-sym">${p.symbol}</div>
            <div class="op-tags-inline">
              <span class="badge badge-neutral">${p.broker} · ${p.grade}</span>
              ${p.sector_tag ? `<span class="badge badge-neutral">${p.sector_tag}</span>` : ''}
            </div>
            <div class="small-note" style="margin-top:5px">${p.name || ''} · ${p.horizon || ''}</div>
          </div>
          <div style="text-align:right">
            <span class="badge ${actBadge}">${actText}</span>
            <div class="micro-label" style="margin-top:6px">SCORE ${p.confidence}</div>
          </div>
        </div>

        <div class="op-price-row ${flashCls}">
          <span class="op-price">$${dispPx.toFixed(2)}</span>
          <span class="${dispChg >= 0 ? 'pos' : 'neg'}">${fmtPct(dispChg)}</span>
          ${lq ? '<span class="live-pill">LIVE</span>' : ''}
          <span class="small-note" style="margin:0;width:100%">${p.metrics_summary || ''}</span>
        </div>

        <div class="op-levels">
          <div><span>進場 (上限)</span><strong>$${Number(p.entry_price).toFixed(2)}</strong><span>≤ $${Number(p.max_chase_limit).toFixed(2)}</span></div>
          <div><span>硬止損</span><strong class="neg">$${Number(p.stop_price).toFixed(2)}</strong><span class="neg">-${Number(p.stop_dist_pct).toFixed(1)}%</span></div>
          <div><span>+2R 減碼</span><strong class="pos">$${Number(p.target_2r).toFixed(2)}</strong><span>+1R $${Number(p.target_1r).toFixed(2)}</span></div>
          <div><span>+3R 追蹤</span><strong class="pos">$${Number(p.target_3r).toFixed(2)}</strong><span>${sh} 股</span></div>
        </div>

        <ul class="op-reasons">${reasonsHtml}</ul>
        <div class="op-hint">${p.order_hint} ${riskDollar ? `（建議 ${sh} 股 · 風險 ${riskDollar}）` : ''}</div>

        <div class="op-footer">
          <span class="small-note" style="margin:0;max-width:54%">${p.caution || ''}</span>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button class="btn btn-sm btn-outline" onclick="openLiveChart('${p.symbol}')">CHART</button>
            <button class="btn btn-sm btn-solid" onclick="sendToCalc('${p.symbol}', '${p.engine_type}', ${p.entry_price}, ${p.stop_price})">算倉 →</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderScanHistory() {
  const note = document.getElementById('history-source-note');
  if (note) note.textContent = `資料源：${STATE.dataSourceLabel || '--'}`;
  const tbody = document.getElementById('history-tbody');
  const runs = STATE.scan_history || [];
  if (!runs.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="muted">尚無歷史掃描心跳紀錄（雲端每次每小時執行後將自動累加近 72 筆）。</td></tr>';
    return;
  }
  const evLabel = (e) => ({
    schedule: '⏰ 每小時排程',
    workflow_dispatch: '🚀 一鍵/外部觸發',
    repository_dispatch: '⚡ API 排程觸發',
    push: '📦 部署更新',
    local_hourly_push: '💻 本機排程直推',
  }[e] || e || '--');

  tbody.innerHTML = runs.slice(0, 24).map(r => {
    const lCls = r.regime_light === 'GREEN' ? 'badge-green' : r.regime_light === 'YELLOW' ? 'badge-amber' : 'badge-red';
    const spyTxt = r.spy_price ? `$${Number(r.spy_price).toFixed(2)} (${r.spy_1d >= 0 ? '+' : ''}${Number(r.spy_1d || 0).toFixed(2)}%)` : '--';
    return `
      <tr>
        <td><strong>${fmtHktTime(r.scanned_at)}</strong></td>
        <td>${evLabel(r.event)}</td>
        <td><span class="muted">${r.session || '--'}</span></td>
        <td class="${(r.spy_1d || 0) >= 0 ? 'pos' : 'neg'}">${spyTxt}</td>
        <td><span class="badge ${lCls}">${r.regime_light || '--'} ${r.regime_score ?? ''}</span></td>
        <td>${r.stocks_scanned || '--'}</td>
        <td><strong>${r.buy_ideas ?? 0}</strong> <span class="muted">(VCP ${r.vcp_buys ?? 0} / 小盤 ${r.smallcap_buys ?? 0})</span></td>
        <td>${(r.top_sectors || []).join(', ') || '--'}</td>
        <td><strong>${(r.top_picks || []).join(', ') || '--'}</strong></td>
      </tr>
    `;
  }).join('');
}

function renderOverviewTab() {
  const reg = STATE.etf_scan && STATE.etf_scan.regime;
  if (reg) {
    const badge = document.getElementById('ov-regime-badge');
    badge.textContent = reg.light_zh;
    badge.className = `badge ${reg.light === 'GREEN' ? 'badge-green' : reg.light === 'YELLOW' ? 'badge-amber' : 'badge-red'}`;
    document.getElementById('ov-regime-score').textContent = `${reg.score} / 100`;
    document.getElementById('ov-regime-guidance').textContent = reg.guidance;
    document.getElementById('ov-regime-signals').innerHTML = Object.entries(reg.signals || {}).map(([k, v]) =>
      `<div class="${v ? 'sig-chip sig-on' : 'sig-chip sig-off'}">${v ? '✓' : '✕'} ${k}</div>`
    ).join('');
  }

  const cs = STATE.risk_status && STATE.risk_status.core_swing;
  if (cs) {
    document.getElementById('ov-core-broker').textContent = cs.broker;
    document.getElementById('ov-core-equity').textContent = fmtUsd(cs.equity_usd);
    document.getElementById('ov-core-invested').textContent = `${cs.invested_pct}% / 上限 ${cs.allowed_max_invested_pct}% (${cs.open_positions}/${cs.max_positions}檔)`;
    document.getElementById('ov-core-open-risk').textContent = fmtUsd(cs.open_risk_usd);
    const mp = document.getElementById('ov-core-month-pnl');
    mp.textContent = fmtUsd(cs.monthly_realized_pnl_usd);
    mp.className = cs.monthly_realized_pnl_usd >= 0 ? 'pos' : 'neg';

    document.getElementById('ov-pe-badge').textContent = `Level ${cs.effective_exposure_level} (${cs.risk_multiplier}x)`;
    document.getElementById('ov-elder-pct').textContent = `${cs.elder_heat_pct}% / ${cs.elder_limit_pct}% (餘 ${fmtUsd(cs.elder_remaining_usd)})`;
    const bar = document.getElementById('ov-elder-bar');
    bar.style.width = `${Math.min(100, (cs.elder_heat_pct / cs.elder_limit_pct) * 100)}%`;
    bar.className = `progress-fill ${cs.elder_status === 'OK' ? 'green' : cs.elder_status === 'WARNING' ? 'amber' : 'red'}`;
    document.getElementById('ov-elder-msg').textContent = cs.elder_status_zh;

    const ovr = document.getElementById('ov-pe-override');
    if (cs.override_reason) { ovr.textContent = '⚠ ' + cs.override_reason; ovr.classList.remove('hidden'); }
    else { ovr.classList.add('hidden'); }
  }

  const sc = STATE.risk_status && STATE.risk_status.smallcap;
  if (sc) {
    document.getElementById('ov-sc-broker').textContent = sc.broker;
    document.getElementById('ov-sc-equity').textContent = fmtUsd(sc.equity_usd);
    document.getElementById('ov-sc-pos').textContent = `${sc.open_positions} / ${sc.max_positions}`;
    document.getElementById('ov-sc-daily-r').textContent = `${sc.daily_r > 0 ? '+' : ''}${sc.daily_r}R / -${sc.daily_limit_r}R`;
    document.getElementById('ov-sc-weekly-r').textContent = `${sc.weekly_r > 0 ? '+' : ''}${sc.weekly_r}R / -${sc.weekly_limit_r}R`;
    const smp = document.getElementById('ov-sc-month-pnl');
    smp.textContent = fmtUsd(sc.monthly_realized_pnl_usd);
    smp.className = sc.monthly_realized_pnl_usd >= 0 ? 'pos' : 'neg';
    const b = document.getElementById('ov-sc-status-badge');
    b.textContent = sc.status === 'OK' ? '可操作' : '熔斷鎖定';
    b.className = `badge ${sc.status === 'OK' ? 'badge-green' : 'badge-red'}`;
  }

  const topBox = document.getElementById('ov-top-sectors');
  const tops = (STATE.etf_scan && STATE.etf_scan.top_sectors) || [];
  if (tops.length) {
    topBox.innerHTML = tops.map((r, idx) => `
      <div class="mini-item">
        <div>
          <strong>#${idx + 1} ${r.symbol}</strong> <span class="muted">${r.name}</span>
          <div class="small-note">SCTR ${r.sctr_score} ｜ 下跌日超額RS ${fmtPct(r.down_day_rs)} ${r.rs_new_high ? '｜ ★ RS近60高' : ''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <div style="text-align:right">
            <span class="badge badge-green">Deemer ${r.deemer_score}</span>
            <div class="${r.ret_20d >= 0 ? 'pos' : 'neg'}" style="font-size:12px;margin-top:3px">20D ${fmtPct(r.ret_20d)}</div>
          </div>
          <button class="btn btn-sm btn-outline" onclick="openLiveChart('${r.symbol}')">📈</button>
        </div>
      </div>
    `).join('');
  }
}

function renderChecklist() {
  const key = 'daily_checklist_' + new Date().toISOString().slice(0, 10);
  const saved = JSON.parse(localStorage.getItem(key) || '{}');
  document.getElementById('daily-checklist').innerHTML = DAILY_CHECKLIST_ITEMS.map((txt, i) => `
    <label class="check-item ${saved[i] ? 'done' : ''}">
      <input type="checkbox" ${saved[i] ? 'checked' : ''} onchange="toggleCheck(${i}, this.checked)" />
      <span>${txt}</span>
    </label>
  `).join('');
}

function toggleCheck(idx, val) {
  const key = 'daily_checklist_' + new Date().toISOString().slice(0, 10);
  const saved = JSON.parse(localStorage.getItem(key) || '{}');
  saved[idx] = val;
  localStorage.setItem(key, JSON.stringify(saved));
  renderChecklist();
}

function resetChecklist() {
  localStorage.removeItem('daily_checklist_' + new Date().toISOString().slice(0, 10));
  renderChecklist();
}

function renderEtfTable() {
  const scan = STATE.etf_scan;
  const tbody = document.getElementById('etf-tbody');
  const ddBox = document.getElementById('etf-downday-cards');
  if (!scan || !scan.rankings) {
    tbody.innerHTML = '<tr><td colspan="17" class="muted">尚未取得 ETF 掃描數據。</td></tr>';
    return;
  }
  document.getElementById('etf-asof').textContent = `資料日期：${scan.data_as_of || '--'} (${(scan.mode || '').toUpperCase()})`;

  ddBox.innerHTML = (scan.down_day_leaders || []).map(r => `
    <div class="dd-chip" style="cursor:pointer" onclick="openLiveChart('${r.symbol}')">
      <strong>${r.symbol} <span class="${r.down_day_rs >= 0 ? 'pos' : 'neg'}">${fmtPct(r.down_day_rs)}</span></strong>
      <span>${r.name} (Deemer ${r.deemer_score})</span>
    </div>
  `).join('');

  const cat = document.getElementById('etf-cat-filter').value;
  const q = (document.getElementById('etf-search').value || '').trim().toLowerCase();
  const rows = scan.rankings.filter(r => {
    if (cat === 'ALL' && r.tactical) return false;
    if (cat !== 'ALL' && r.category !== cat) return false;
    if (q && !(r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))) return false;
    return true;
  });

  tbody.innerHTML = rows.map((r, i) => `
    <tr>
      <td>${i + 1}</td>
      <td><strong>${r.symbol}</strong></td>
      <td>${r.name}</td>
      <td><span class="muted">${r.category}</span></td>
      <td>$${r.price.toFixed(2)}</td>
      <td><strong>${r.deemer_score}</strong></td>
      <td>${r.sctr_score}</td>
      <td class="${r.ret_1d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_1d)}</td>
      <td class="${r.ret_20d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_20d)}</td>
      <td class="${r.ret_40d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_40d)}</td>
      <td class="${r.ret_80d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_80d)}</td>
      <td class="${r.ret_120d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_120d)}</td>
      <td class="${r.down_day_rs >= 0 ? 'pos' : 'neg'}">${fmtPct(r.down_day_rs)}</td>
      <td>${r.rs_new_high ? '<span class="badge badge-green">新高</span>' : '<span class="muted">-</span>'}</td>
      <td>${r.dual_momentum ? '<span class="badge badge-blue">PASS</span>' : '<span class="muted">-</span>'}</td>
      <td>${r.trend_state}</td>
      <td><button class="btn btn-sm btn-outline" onclick="openLiveChart('${r.symbol}')">📈</button></td>
    </tr>
  `).join('');
}

function setVcpFilter(f, btn) {
  STATE.vcpFilter = f;
  document.querySelectorAll('[data-vcp-filter]').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderVcpTable();
}

function renderVcpTable() {
  const scan = STATE.vcp_scan;
  const tbody = document.getElementById('vcp-tbody');
  if (!scan || !scan.candidates) {
    tbody.innerHTML = '<tr><td colspan="14" class="muted">尚未取得 Minervini VCP 掃描數據。</td></tr>';
    return;
  }
  const disc = scan.dynamic_discovered ? `（含動態發現 +${scan.dynamic_discovered}）` : '';
  document.getElementById('vcp-summary-text').textContent =
    `掃描 ${scan.total_scanned} 檔${disc} → Stage-2 通過 ${scan.stage2_passed} 檔 → 貼近樞紐/突破 ${scan.actionable_count} 檔`;

  const f = STATE.vcpFilter;
  const list = scan.candidates.filter(c => {
    if (f === 'ACTIONABLE') return c.setup_status.startsWith('NEAR_PIVOT') || c.setup_status.startsWith('BREAKING_OUT');
    if (f === 'SECTOR') return c.sector_aligned;
    if (f === 'TIGHT8') return c.stop_within_8pct && c.vol_dryup_ratio <= 0.85;
    return true;
  });

  tbody.innerHTML = list.map(c => {
    const lq = STATE.liveQuotes[c.symbol];
    const px = lq ? lq.price : Number(c.price);
    const chg = (lq && lq.change_pct != null) ? lq.change_pct : Number(c.ret_1d || 0);
    const distPiv = c.pivot_buy > 0 ? ((px / c.pivot_buy) - 1) * 100 : c.dist_to_pivot_pct;
    const gCls = c.grade.startsWith('A+') ? 'badge-green' : c.grade.startsWith('A') ? 'badge-blue' : c.grade.startsWith('B') ? 'badge-amber' : 'badge-neutral';
    const stopCls = c.stop_dist_pct <= 5 ? 'pos' : c.stop_dist_pct <= 8 ? '' : 'neg';
    const alignLabel = c.sector_aligned
      ? (c.aligned_via && c.aligned_via !== c.sector_etf ? `<span class="badge badge-green">★${c.aligned_via}</span>` : '<span class="badge badge-green">★強勢</span>')
      : '';
    const earnTag = c.earnings_warning ? `<div class="small-note" style="color:#A9342C">⏰ ${c.days_to_earnings}天後財報</div>` : '';
    const pRvol = c.projected_rvol != null ? c.projected_rvol : c.today_rvol;

    return `
      <tr>
        <td><strong>${c.symbol}</strong><div class="small-note">${c.theme || ''}</div>${earnTag}</td>
        <td><span class="badge ${gCls}">${c.grade}</span></td>
        <td><strong>${c.vcp_score}</strong></td>
        <td>${c.rs_rank}</td>
        <td>${c.template_score}</td>
        <td>${c.sector_etf} ${alignLabel}</td>
        <td>$${px.toFixed(2)} ${lq ? '<span class="live-pill">LIVE</span>' : ''}<div class="${chg >= 0 ? 'pos' : 'neg'}" style="font-size:11px">${fmtPct(chg)}</div></td>
        <td>${c.setup_status}</td>
        <td>${c.contractions}</td>
        <td><span class="${c.vol_dryup_ratio <= 0.70 ? 'pos' : ''}">${c.vol_dryup_ratio}x</span> <span class="muted">/ ${pRvol}x</span></td>
        <td><strong>$${c.pivot_buy.toFixed(2)}</strong> <span class="muted">(${fmtPct(distPiv)})</span></td>
        <td class="${stopCls}">$${c.suggested_stop.toFixed(2)} (${c.stop_dist_pct}%)</td>
        <td>$${c.target_2r} / $${c.target_3r}</td>
        <td>
          <button class="btn btn-sm btn-outline" onclick="openLiveChart('${c.symbol}')">📈</button>
          <button class="btn btn-sm btn-primary" onclick="sendToCalc('${c.symbol}', 'VCP_SWING', ${c.pivot_buy}, ${c.suggested_stop})">算倉</button>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="14" class="muted">此篩選條件下無候選標的。</td></tr>';
}

function renderSmallCapCards() {
  const scan = STATE.smallcap_scan;
  const box = document.getElementById('smallcap-cards');
  if (!scan || !scan.movers || !scan.movers.length) {
    box.innerHTML = '<div class="card"><p class="muted">目前尚無符合嚴格市值與漲幅門檻的小體量爆升候選股。</p></div>';
    return;
  }

  box.innerHTML = scan.movers.map(m => {
    const dil = m.dilution || {};
    const dCls = dil.risk_level === 'HIGH' ? 'badge-red' : dil.risk_level === 'MEDIUM' ? 'badge-amber' : dil.risk_level === 'LOW' ? 'badge-green' : 'badge-neutral';
    const estStop = (m.day_low && m.day_low < m.price && ((m.price - m.day_low) / m.price) <= 0.1) ? m.day_low.toFixed(2) : (m.price * 0.92).toFixed(2);
    const engineChoice = (m.setup_type || '').startsWith('C2') ? 'EP_GAP' : 'SMALLCAP_INTRA';
    const filingsHtml = (dil.filings || []).slice(0, 3).map(f =>
      `<div>• [${f.form}] ${f.date} (${f.days_ago}天前) — ${f.description}</div>`
    ).join('');
    const newsHtml = (m.news || []).map(n => `<li>${n.title} <span class="muted">(${n.publisher} ${n.published || ''})</span></li>`).join('');
    const warnHtml = (m.checklist_warnings || []).map(w => `<div class="sc-warn">⚠ ${w}</div>`).join('');
    const pRvol = m.projected_rvol != null ? m.projected_rvol : m.rvol;
    const extHtml = m.ext_price ? `<span class="badge badge-blue" style="margin-left:6px">${m.ext_label} $${m.ext_price.toFixed(2)} (${fmtPct(m.ext_change_pct)})</span>` : '';

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3>${m.symbol} <span class="muted" style="font-weight:400">${m.company}</span></h3>
            <span class="badge badge-blue">${m.setup_type}</span>
          </div>
          <span class="badge ${m.readiness_score >= 70 ? 'badge-green' : m.readiness_score >= 50 ? 'badge-amber' : 'badge-red'}">備戰分 ${m.readiness_score}</span>
        </div>
        <div class="sc-card-meta">
          <div class="sc-price">$${Number(m.price).toFixed(2)} <span class="${m.change_pct >= 0 ? 'pos' : 'neg'}">${fmtPct(m.change_pct)}</span>${extHtml}</div>
          <div class="muted">RVOL: <strong>${pRvol}x</strong> ｜ 市值: ${m.market_cap_m ? `$${m.market_cap_m}M` : 'N/A'}</div>
        </div>
        <div style="margin-bottom:8px">
          <span class="badge ${dCls}">SEC 稀釋防線：${dil.risk_level || 'UNKNOWN'}</span>
          <div class="small-note">${dil.label_zh || ''} ${dil.edgar_url ? `<a href="${dil.edgar_url}" target="_blank">查看 EDGAR ↗</a>` : ''}</div>
          ${filingsHtml ? `<div class="small-note" style="color:#A9342C">${filingsHtml}</div>` : ''}
        </div>
        <div class="small-note"><strong>操作建議：</strong>${m.setup_action}</div>
        ${newsHtml ? `<ul class="sc-news">${newsHtml}</ul>` : ''}
        ${warnHtml}
        <div style="margin-top:12px;display:flex;justify-content:flex-end;gap:8px">
          <button class="btn btn-sm btn-outline" onclick="openLiveChart('${m.symbol}')">📈 即時K線</button>
          <button class="btn btn-sm btn-primary" onclick="sendToCalc('${m.symbol}', '${engineChoice}', ${m.price}, ${estStop})">帶入富途專桶算倉 →</button>
        </div>
      </div>
    `;
  }).join('');
}

function sendToCalc(symbol, engine, entry, stop) {
  document.getElementById('calc-symbol').value = symbol;
  document.getElementById('calc-engine').value = engine;
  document.getElementById('calc-entry').value = Number(entry).toFixed(2);
  document.getElementById('calc-stop').value = Number(stop).toFixed(2);
  switchTab('journal');
  runRiskCalc();
}

async function runRiskCalc() {
  const entry = parseFloat(document.getElementById('calc-entry').value);
  const stop = parseFloat(document.getElementById('calc-stop').value);
  const outBox = document.getElementById('calc-output');
  const badge = document.getElementById('calc-status-badge');

  if (!entry || !stop || stop >= entry) {
    outBox.classList.add('hidden');
    badge.textContent = '請輸入有效進場價 (> 止損價)';
    badge.className = 'badge badge-neutral';
    return;
  }

  const payload = {
    symbol: document.getElementById('calc-symbol').value,
    engine_type: document.getElementById('calc-engine').value,
    entry_price: entry,
    stop_price: stop,
    exposure_level: parseInt(document.getElementById('calc-level').value, 10),
    risk_pct_override: document.getElementById('calc-risk-pct').value,
  };

  const res = STATE.mode === 'local'
    ? await apiJson('./api/risk/calc', { method: 'POST', body: JSON.stringify(payload) })
    : calcPositionClientSide(payload, STATE.config || defaultCloudConfig());

  if (res.status !== 'ok') {
    outBox.classList.add('hidden');
    badge.textContent = res.message || '試算失敗';
    badge.className = 'badge badge-red';
    return;
  }

  STATE.lastCalc = res;
  outBox.classList.remove('hidden');
  badge.textContent = res.blocked ? '⛔ 觸發風控紅線 — 不建議下單' : `✓ 風控通過 (${res.broker} 專桶)`;
  badge.className = `badge ${res.blocked ? 'badge-red' : 'badge-green'}`;

  document.getElementById('out-shares').textContent = `${res.recommended_shares} 股`;
  document.getElementById('out-pos').textContent = `${fmtUsd(res.position_usd)} (${res.position_pct_of_bucket}%)`;
  document.getElementById('out-risk').textContent = `${fmtUsd(res.dollar_risk_usd)} (${res.risk_pct_of_bucket}% 桶 / ${res.risk_pct_of_total}% 總)`;
  document.getElementById('out-stop-pct').textContent = `${res.stop_dist_pct}%`;

  document.getElementById('calc-warnings').innerHTML = (res.warnings || []).map(w => {
    const bg = w.level === 'red' ? 'rgba(185,83,74,0.16)' : w.level === 'amber' ? 'rgba(253,228,64,0.35)' : 'rgba(198,191,250,0.4)';
    const col = w.level === 'red' ? '#7C231D' : w.level === 'amber' ? '#2E2909' : '#322B66';
    return `<div style="padding:8px 11px;margin:6px 0;border-radius:8px;background:${bg};color:${col};font-size:12px;font-weight:500">• ${w.text}</div>`;
  }).join('');

  const tk = res.order_ticket;
  document.getElementById('out-broker-title').textContent = `${tk.broker} 掛單範本 (${tk.symbol} × ${tk.quantity}股)`;
  document.getElementById('out-ticket-text').textContent =
    `[進場單]   ${tk.entry_order}\n[硬止損]   ${tk.stop_order}\n[減碼止盈] ${tk.partial_tp_order}`;

  document.getElementById('out-ladder-tbody').innerHTML = (res.exit_ladder || []).map(row => `
    <tr>
      <td><strong>${row.stage}</strong></td>
      <td>$${Number(row.price).toFixed(2)}</td>
      <td class="${row.pct_from_entry >= 0 ? 'pos' : 'neg'}">${fmtPct(row.pct_from_entry)}</td>
      <td>${row.shares}</td>
      <td>${row.action}</td>
    </tr>
  `).join('');
}

function copyOrderTicket() {
  navigator.clipboard.writeText(document.getElementById('out-ticket-text').textContent)
    .then(() => showToast('已複製券商掛單參數到剪貼簿！'));
}

async function logTradeFromCalc() {
  if (!STATE.lastCalc || STATE.lastCalc.recommended_shares <= 0) {
    showToast('請先完成有效的倉位計算！'); return;
  }
  const c = STATE.lastCalc;
  const sym = (document.getElementById('calc-symbol').value || '').trim().toUpperCase();
  if (!sym) { showToast('請輸入股票代號！'); return; }
  const grade = document.getElementById('calc-grade').value;
  const payload = {
    symbol: sym, engine_type: c.engine_type, bucket: c.bucket, broker: c.broker,
    entry_price: c.entry_price, initial_stop: c.stop_price, current_stop: c.stop_price,
    shares: c.recommended_shares, setup_grade: grade, discipline_ok: grade !== 'FOMO',
    notes: document.getElementById('calc-notes').value || '',
  };

  if (STATE.mode === 'local') {
    await apiJson('./api/trades', { method: 'POST', body: JSON.stringify(payload) });
  } else {
    const trades = loadCloudTrades();
    const id = trades.length ? Math.max(...trades.map(t => t.id)) + 1 : 1;
    trades.unshift({
      id, ...payload, status: 'OPEN', entry_date: new Date().toISOString().slice(0, 10),
      exit_date: null, exit_price: null,
      initial_risk_usd: Math.round(Math.abs(payload.entry_price - payload.initial_stop) * payload.shares * 100) / 100,
      realized_pnl: 0, return_pct: 0, r_multiple: 0, rule_violation: '',
    });
    saveCloudTrades(trades);
  }
  showToast(`已寫入開倉日誌：${sym} (${c.recommended_shares}股 @ $${c.entry_price})`);
  document.getElementById('calc-notes').value = '';
  await loadOverview();
}

function renderJournalAndAnalytics() {
  const an = STATE.analytics;
  if (an) {
    const ov = an.overall;
    document.getElementById('an-count').textContent = ov.count;
    document.getElementById('an-wr').textContent = `${ov.win_rate_pct}%`;
    const expEl = document.getElementById('an-exp');
    expEl.textContent = `${ov.expectancy_r >= 0 ? '+' : ''}${ov.expectancy_r}R`;
    expEl.className = ov.expectancy_r >= 0 ? 'pos' : 'neg';
    const pnlEl = document.getElementById('an-pnl');
    pnlEl.textContent = fmtUsd(ov.total_pnl_usd);
    pnlEl.className = ov.total_pnl_usd >= 0 ? 'pos' : 'neg';

    document.getElementById('an-engine-tbody').innerHTML = Object.entries(an.by_engine || {}).map(([name, s]) => `
      <tr>
        <td><strong>${name}</strong></td>
        <td>${s.count}</td>
        <td>${s.win_rate_pct}%</td>
        <td class="pos">+${s.avg_win_r}R</td>
        <td class="neg">-${s.avg_loss_r}R</td>
        <td class="${s.expectancy_r >= 0 ? 'pos' : 'neg'}">${s.expectancy_r >= 0 ? '+' : ''}${s.expectancy_r}R</td>
        <td class="${s.total_pnl_usd >= 0 ? 'pos' : 'neg'}">${fmtUsd(s.total_pnl_usd)}</td>
        <td>${s.discipline_rate_pct}%</td>
      </tr>
    `).join('');

    renderEquityCurve(an.equity_curve || []);
  }

  const openTrades = (STATE.trades || []).filter(t => t.status === 'OPEN');
  const closedTrades = (STATE.trades || []).filter(t => t.status === 'CLOSED');

  document.getElementById('open-trades-tbody').innerHTML = openTrades.map(t => {
    const openRisk = Math.max(0, (t.entry_price - t.current_stop) * t.shares);
    const isBe = t.current_stop >= t.entry_price;
    return `
      <tr>
        <td><strong>${t.symbol}</strong></td>
        <td><span class="badge badge-blue">${t.engine_type}</span></td>
        <td>${t.broker}</td>
        <td>${t.entry_date}</td>
        <td>${t.shares}</td>
        <td>$${Number(t.entry_price).toFixed(2)}</td>
        <td>$${Number(t.initial_stop).toFixed(2)}</td>
        <td class="${isBe ? 'pos' : ''}">$${Number(t.current_stop).toFixed(2)} ${isBe ? '(已保本)' : ''}</td>
        <td class="${openRisk === 0 ? 'pos' : 'neg'}">${fmtUsd(openRisk)}</td>
        <td><span class="badge badge-neutral">${t.setup_grade}</span> ${t.notes || ''}</td>
        <td>
          ${!isBe ? `<button class="btn btn-sm btn-success" onclick="moveToBE(${t.id})">移至保本</button>` : ''}
          <button class="btn btn-sm btn-primary" onclick="openCloseModal(${t.id}, '${t.symbol}', ${t.entry_price})">平倉</button>
          <button class="btn btn-sm btn-danger" onclick="removeTrade(${t.id})">刪</button>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="11" class="muted">目前無未平倉持倉。</td></tr>';

  document.getElementById('closed-trades-tbody').innerHTML = closedTrades.map(t => `
    <tr>
      <td><strong>${t.symbol}</strong></td>
      <td>${t.engine_type}</td>
      <td>${t.entry_date} → ${t.exit_date || ''}</td>
      <td>$${Number(t.entry_price).toFixed(2)} → $${Number(t.exit_price || 0).toFixed(2)}</td>
      <td>${t.shares}</td>
      <td class="${t.realized_pnl >= 0 ? 'pos' : 'neg'}">${fmtUsd(t.realized_pnl)}</td>
      <td class="${t.return_pct >= 0 ? 'pos' : 'neg'}">${fmtPct(t.return_pct)}</td>
      <td class="${t.r_multiple >= 0 ? 'pos' : 'neg'}">${t.r_multiple >= 0 ? '+' : ''}${t.r_multiple}R</td>
      <td>${t.setup_grade}</td>
      <td>${t.discipline_ok ? '<span class="badge badge-green">守紀</span>' : '<span class="badge badge-red">違紀</span>'}</td>
      <td>${t.rule_violation ? `[${t.rule_violation}] ` : ''}${t.notes || ''}</td>
      <td><button class="btn btn-sm btn-outline" onclick="removeTrade(${t.id})">✕</button></td>
    </tr>
  `).join('') || '<tr><td colspan="12" class="muted">尚無已平倉歷史交易。</td></tr>';
}

function renderEquityCurve(points) {
  const svg = document.getElementById('equity-curve-svg');
  if (!points.length) {
    svg.innerHTML = `<text x="280" y="80" text-anchor="middle" fill="#766F6C" font-size="12.5">完成第一筆平倉後，自動繪製累積 R 資金曲線</text>`;
    return;
  }
  const vals = [0, ...points.map(p => p.cum_r)];
  const minV = Math.min(...vals, -1);
  const maxV = Math.max(...vals, 1);
  const span = Math.max(0.5, maxV - minV);
  const W = 560, H = 150, pad = 16;

  const coords = vals.map((v, i) => [
    pad + (i / Math.max(1, vals.length - 1)) * (W - 2 * pad),
    H - pad - ((v - minV) / span) * (H - 2 * pad),
  ]);
  const zeroY = H - pad - ((0 - minV) / span) * (H - 2 * pad);
  const pathD = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const lastVal = vals[vals.length - 1];
  const strokeCol = lastVal >= 0 ? '#156930' : '#A9342C';

  svg.innerHTML = `
    <line x1="${pad}" y1="${zeroY.toFixed(1)}" x2="${W - pad}" y2="${zeroY.toFixed(1)}" stroke="#9E9590" stroke-dasharray="4 4" stroke-width="1" />
    <path d="${pathD}" fill="none" stroke="${strokeCol}" stroke-width="2.2" />
    ${coords.slice(1).map((p, idx) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.2" fill="${strokeCol}"><title>${points[idx].symbol}: ${points[idx].r_multiple}R</title></circle>`).join('')}
    <text x="${W - pad}" y="16" text-anchor="end" fill="${strokeCol}" font-size="12" font-weight="700">累積 ${lastVal >= 0 ? '+' : ''}${lastVal.toFixed(2)}R</text>
  `;
}

async function moveToBE(tradeId) {
  if (STATE.mode === 'local') {
    await apiJson(`./api/trades/${tradeId}`, { method: 'PUT', body: JSON.stringify({ action: 'move_to_breakeven' }) });
  } else {
    const trades = loadCloudTrades();
    const t = trades.find(x => x.id === tradeId);
    if (t) { t.current_stop = t.entry_price; saveCloudTrades(trades); }
  }
  showToast('已將止損上移至成本保本，Elder 6% 未保護風險已釋放！');
  await loadOverview();
}

function openCloseModal(id, sym, entry) {
  document.getElementById('close-trade-id').value = id;
  document.getElementById('close-modal-title').textContent = `平倉結算 — ${sym} (進場價 $${Number(entry).toFixed(2)})`;
  document.getElementById('close-exit-price').value = '';
  document.getElementById('close-exit-date').value = new Date().toISOString().slice(0, 10);
  document.getElementById('close-discipline').value = 'true';
  document.getElementById('close-violation').value = '';
  document.getElementById('close-notes').value = '';
  document.getElementById('modal-close-trade').classList.remove('hidden');
}

async function confirmCloseTrade() {
  const id = parseInt(document.getElementById('close-trade-id').value, 10);
  const exitPrice = parseFloat(document.getElementById('close-exit-price').value);
  if (!exitPrice || exitPrice <= 0) { showToast('請輸入有效的出場價！'); return; }
  const payload = {
    status: 'CLOSED', exit_price: exitPrice,
    exit_date: document.getElementById('close-exit-date').value,
    discipline_ok: document.getElementById('close-discipline').value === 'true',
    rule_violation: document.getElementById('close-violation').value,
    notes: document.getElementById('close-notes').value,
  };
  if (STATE.mode === 'local') {
    await apiJson(`./api/trades/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
  } else {
    const trades = loadCloudTrades();
    const t = trades.find(x => x.id === id);
    if (t) {
      const pnl = Math.round((exitPrice - Number(t.entry_price)) * Number(t.shares) * 100) / 100;
      const ret = Math.round(((exitPrice / Number(t.entry_price)) - 1) * 10000) / 100;
      const rm = Number(t.initial_risk_usd) > 0 ? Math.round((pnl / Number(t.initial_risk_usd)) * 100) / 100 : 0;
      Object.assign(t, payload, { realized_pnl: pnl, return_pct: ret, r_multiple: rm });
      saveCloudTrades(trades);
    }
  }
  closeModal('modal-close-trade');
  showToast('已完成平倉結算並更新 Penfold 期望值！');
  await loadOverview();
}

async function removeTrade(id) {
  if (!confirm('確定刪除此筆交易紀錄？')) return;
  if (STATE.mode === 'local') await apiJson(`./api/trades/${id}`, { method: 'DELETE' });
  else saveCloudTrades(loadCloudTrades().filter(t => t.id !== id));
  await loadOverview();
}

function exportJournalCsvAction() {
  if (STATE.mode === 'local') { window.location.href = './api/export/csv'; return; }
  const fields = ['id','symbol','engine_type','bucket','broker','status','setup_grade','entry_date','exit_date','entry_price','initial_stop','current_stop','exit_price','shares','initial_risk_usd','realized_pnl','return_pct','r_multiple','discipline_ok','rule_violation','notes'];
  const lines = [fields.join(',')].concat(
    (STATE.trades || []).map(t => fields.map(k => `"${String(t[k] ?? '').replace(/"/g, '""')}"`).join(','))
  );
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'trading_journal_cloud.csv';
  a.click();
}

// =========================================================================
// Scanner Triggers
// =========================================================================
async function runAllScans(demo) {
  if (STATE.mode === 'cloud') { onPrimaryScanClick(); return; }
  const b1 = document.getElementById('btn-scan-live');
  const b2 = document.getElementById('btn-scan-demo');
  b1.disabled = b2.disabled = true;
  STATE.scanning = true;
  showSyncBanner(demo ? '⚙️ 正在產生示範數據...' : '🚀 正在掃描 76 ETF ＋ 250+ 全美股 ＋ 小盤 SEC 排雷 ＋ 買入建議（約 20–35 秒）...');
  try {
    const res = await apiJson('./api/scan/all', { method: 'POST', body: JSON.stringify({ demo, force_refresh: !demo, expand_finviz: true }) });
    await loadOverview();
    if (res.etf && res.etf.status !== 'ok') {
      showSyncBanner('⚠️ 即時行情連線失敗，可先用「示範掃描」預覽系統。', 'error');
    } else {
      showSyncBanner(`✅ 掃描完成！最新時間：${fmtHktTime(getLatestDataTimestamp())}`, 'done');
      showToast('全市場掃描與買入機會推薦已更新！');
    }
  } finally {
    STATE.scanning = false;
    b1.disabled = b2.disabled = false;
  }
}

async function runEtfScan(force, demo) {
  if (STATE.mode === 'cloud') { onPrimaryScanClick(); return; }
  showToast('正在掃描 76 檔 ETF...', 12000);
  const res = await apiJson('./api/scan/etf', { method: 'POST', body: JSON.stringify({ force_refresh: force, demo }) });
  await loadOverview();
  showToast(res.status === 'ok' ? 'ETF 掃描完成！' : (res.message || '掃描失敗'));
}

async function runVcpScan(demo) {
  if (STATE.mode === 'cloud') { onPrimaryScanClick(); return; }
  const expand = document.getElementById('vcp-expand-finviz').checked;
  const custom = document.getElementById('vcp-custom-syms').value;
  showToast('正在掃描全市場 Minervini Stage-2 與 VCP...', 15000);
  await apiJson('./api/scan/vcp', { method: 'POST', body: JSON.stringify({ expand_finviz: expand, custom_symbols: custom, demo }) });
  await loadOverview();
  showToast('VCP 掃描完成！');
}

async function runSmallCapScan(demo) {
  if (STATE.mode === 'cloud') { onPrimaryScanClick(); return; }
  showToast('正在掃描爆量小盤股與 SEC 稀釋檔案...', 15000);
  await apiJson('./api/scan/smallcap', { method: 'POST', body: JSON.stringify({ demo }) });
  await loadOverview();
  showToast('小盤爆升雷達更新完成！');
}

async function runSmallCapCustom() {
  const syms = document.getElementById('sc-custom-syms').value.trim();
  if (!syms) { showToast('請輸入至少一個代號！'); return; }
  if (STATE.mode === 'cloud') {
    openLiveChart(syms.split(',')[0].trim().toUpperCase());
    return;
  }
  showToast(`正在深查 ${syms} 報價、新聞與 SEC 稀釋檔案...`, 15000);
  await apiJson('./api/scan/smallcap', { method: 'POST', body: JSON.stringify({ custom_symbols: syms, demo: false }) });
  await loadOverview();
  showToast('指定小盤股深查完成！');
}

async function runSingleSecCheck() {
  const sym = (document.getElementById('sec-ticker-input').value || '').trim().toUpperCase();
  if (!sym) { showToast('請輸入美股代號'); return; }
  const box = document.getElementById('sec-single-result');
  box.classList.remove('hidden');
  if (STATE.mode === 'cloud') {
    const url = `https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(sym)}`;
    box.innerHTML = `雲端靜態模式受瀏覽器 CORS 限制，請點此檢視 <strong>${sym}</strong> 的 <a href="${url}" target="_blank">SEC EDGAR 官方 424B5 / S-3 檔案頁 ↗</a>（每小時自動掃描的雷達卡片均已由雲端伺服器完成自動解析）。`;
    return;
  }
  box.innerHTML = `正在向 SEC EDGAR 查詢 <strong>${sym}</strong> 過去一年增發申報...`;
  const res = await apiJson(`./api/sec-check?symbol=${encodeURIComponent(sym)}`);
  const dCls = res.risk_level === 'HIGH' ? 'badge-red' : res.risk_level === 'MEDIUM' ? 'badge-amber' : res.risk_level === 'LOW' ? 'badge-green' : 'badge-neutral';
  const filings = (res.filings || []).map(f =>
    `<li><strong>${f.form}</strong> (${f.date}, ${f.days_ago}天前) — ${f.description} ${f.url ? `<a href="${f.url}" target="_blank">原文</a>` : ''}</li>`
  ).join('');
  box.innerHTML = `
    <div><strong>${res.symbol}</strong> <span class="badge ${dCls}">${res.risk_level}</span> — ${res.label_zh}</div>
    <div class="small-note"><a href="${res.edgar_url}" target="_blank">開啟 SEC EDGAR 完整檔案頁 ↗</a></div>
    ${filings ? `<ul class="sc-news">${filings}</ul>` : '<div class="small-note">過去 365 天無偵測到 S-3 / 424B5 / S-1 紀錄。</div>'}
  `;
}

function copyTvList(kind) {
  let syms = [];
  if (kind === 'picks' && STATE.buy_opportunities && STATE.buy_opportunities.top_picks) {
    syms = [...new Set(STATE.buy_opportunities.top_picks.map(p => p.symbol))];
  } else if (kind === 'etf' && STATE.etf_scan && STATE.etf_scan.rankings) {
    syms = STATE.etf_scan.rankings.filter(r => !r.tactical).slice(0, 20).map(r => r.symbol);
  } else if (kind === 'vcp' && STATE.vcp_scan && STATE.vcp_scan.candidates) {
    syms = STATE.vcp_scan.candidates.slice(0, 25).map(c => c.symbol);
  }
  if (!syms.length) { showToast('尚無可複製的掃描清單'); return; }
  navigator.clipboard.writeText(syms.join(',')).then(() => showToast(`已複製 ${syms.length} 檔 TradingView Watchlist！`));
}

function openSettingsModal() {
  if (!STATE.config) return;
  const a = STATE.config.account;
  const r = STATE.config.risk_rules;
  document.getElementById('set-total-equity').value = a.total_equity_usd;
  document.getElementById('set-core-pct').value = a.core_swing_allocation_pct;
  document.getElementById('set-core-broker').value = a.core_swing_broker;
  document.getElementById('set-sc-broker').value = a.smallcap_broker;
  document.getElementById('set-core-risk').value = r.core_swing.default_risk_per_trade_pct_of_bucket;
  document.getElementById('set-sc-risk').value = r.smallcap.default_risk_per_trade_pct_of_bucket;
  document.getElementById('modal-settings').classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

async function saveSettings() {
  const payload = {
    total_equity_usd: parseFloat(document.getElementById('set-total-equity').value),
    core_swing_allocation_pct: parseFloat(document.getElementById('set-core-pct').value),
    core_swing_broker: document.getElementById('set-core-broker').value.trim() || 'IBKR',
    smallcap_broker: document.getElementById('set-sc-broker').value.trim() || 'FUTU',
    default_core_risk_pct: parseFloat(document.getElementById('set-core-risk').value),
    default_smallcap_risk_pct: parseFloat(document.getElementById('set-sc-risk').value),
  };
  if (STATE.mode === 'local') {
    await apiJson('./api/config', { method: 'POST', body: JSON.stringify(payload) });
  } else {
    const cfg = STATE.config || defaultCloudConfig();
    cfg.account.total_equity_usd = payload.total_equity_usd;
    cfg.account.core_swing_allocation_pct = payload.core_swing_allocation_pct;
    cfg.account.core_swing_broker = payload.core_swing_broker;
    cfg.account.smallcap_broker = payload.smallcap_broker;
    cfg.risk_rules.core_swing.default_risk_per_trade_pct_of_bucket = payload.default_core_risk_pct;
    cfg.risk_rules.smallcap.default_risk_per_trade_pct_of_bucket = payload.default_smallcap_risk_pct;
    saveCloudConfig(cfg);
  }
  closeModal('modal-settings');
  showToast(STATE.mode === 'cloud' ? '已私密儲存於本機瀏覽器並重新換算推薦股數！' : '已儲存帳戶與風控設定！');
  await loadOverview();
  runRiskCalc();
}

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('calc-level').addEventListener('change', () => { window._userChangedLevel = true; });
  updateMarketSessionBadge();
  initTickerTape();
  await detectMode();
  applyModeUi();
  initAutoRefresh();
  await loadOverview();
  if (STATE.mode === 'cloud') {
    await fetchCloudActionsStatus();
  }
  startLiveQuoteLoop();

  // Keep relative data-age badge & US market session clock alive every 15 seconds
  setInterval(() => {
    updateMarketSessionBadge();
    const age = computeAgeInfo(getLatestDataTimestamp());
    const ageEl = document.getElementById('data-age-badge');
    if (ageEl) {
      ageEl.textContent = age.text;
      ageEl.className = `age-pill ${age.cls}`;
    }
  }, 15000);
});
