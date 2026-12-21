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
  macro_desk: null,
  signal_ledger: null,
  portfolio_technicals: null,
  scan_history: [],
  trades: [],
  liveQuotes: {}, // { SYM: { price, change_pct, ts, overnight_price, pre_price, after_price } }
  liveQuoteMeta: null,
  cryptoPrices: [], // [{ symbol, name, tv_symbol, price, change_24h }]
  lang: 'zh',
  opFilter: 'TOP',
  opShowAll: false,
  catalystTab: null,
  scCatalystTab: null,
  overnightMin2: null,
  vcpFilter: 'ALL',
  rrgFilter: 'sector',
  heatmapMetric: 'ret_20d',
  auditFilter: 'ALL',
  watchlistTab: 'watchlist',
  xraySym: '',
  lastCalc: null,
  scanning: false,
};
window.STATE = STATE;

let REFRESH_TIMER = null;
let REFRESH_REMAINING_SEC = 0;
let CLOUD_POLL_TIMER = null;
let LIVE_QUOTE_TIMER = null;
let LAST_LIVE_DATA_SHA = null;
let LAST_LIVE_QUOTES_SHA = null;
let LAST_LIVE_QUOTES_SHA_AT = 0;
let LAST_ACTIONS_STATUS_AT = 0;
const PUBLIC_QUOTE_INTERVAL_MS = 20000;
const PUBLIC_QUOTE_SHA_MIN_INTERVAL_MS = 20000;
const PUBLIC_QUOTE_SLOT_SEC = 20;

const DEFAULT_CLOUD_REFRESH_MIN = '2';
const DEFAULT_LOCAL_REFRESH_MIN = '5';
const VALID_REFRESH_MINS = new Set(['0', '2', '5', '15', '30', '60']);
const ACTIONS_STATUS_MIN_INTERVAL_MS = 10 * 60 * 1000;

const LS_KEYS = {
  config: 'us_stock_sys_cloud_config_v1',
  trades: 'us_stock_sys_cloud_trades_v1',
  refreshMin: 'us_stock_sys_refresh_min_v2',
  refreshScope: 'us_stock_sys_refresh_scope_v1',
  ghPat: 'us_stock_sys_gh_pat_v1',
  finnhubKey: 'us_stock_sys_finnhub_key_v1',
  workerUrl: 'us_stock_sys_worker_url_v1',
  showTape: 'ev_capital_show_tape_v2',
  lang: 'ev_capital_lang_v1',
  watchlist: 'ev_capital_watchlist_v1',
  alerts: 'ev_capital_alerts_v1',
  alertSound: 'ev_capital_alert_sound_v1',
};

const DAILY_CHECKLIST_ITEMS_EN = [
  'T-60m | Check Top 5 Executive Signals, Market Regime & Elder 6% monthly heat',
  'T-30m | Review Top 5 candidate charts; avoid earnings within 5d or SEC high-dilution traps',
  'T-15m | Click Size -> to calculate shares and stage Buy Stop-Limit + GTC hard stop in IBKR',
  'First 2h | Confirm VCP projected RVOL >= 1.5x; Small-Cap 5m ORB/VWAP only, halt at -2R',
  'Closeout | Move stop to breakeven at +1R; no overnight C1 intraday holds; verify all hard stops',
];

function isEn() { return STATE.lang === 'en'; }
function tr(zh, en) { return isEn() ? en : zh; }
function loc(raw) {
  if (raw == null) return '';
  return isEn() && typeof window.evTranslateZhToEn === 'function' ? window.evTranslateZhToEn(raw) : String(raw);
}

function chartIconBtn(symbol) {
  const safeSym = String(symbol || '').replace(/'/g, '');
  const title = isEn() ? `Open ${safeSym} live chart` : `開啟 ${safeSym} 即時 K 線圖`;
  return `<button class="ticker-chart-btn" onclick="openLiveChart('${safeSym}')" title="${title}" aria-label="${title}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="1.5,11.5 5.5,7.5 8.5,10 14.5,4"/><polyline points="10.5,4 14.5,4 14.5,8"/></svg></button>`;
}

function loadWatchlist() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_KEYS.watchlist) || '[]');
    return Array.isArray(arr) ? arr.map(s => String(s).trim().toUpperCase()).filter(Boolean) : [];
  } catch { return []; }
}

function saveWatchlist(arr) {
  const uniq = Array.from(new Set((arr || []).map(s => String(s).trim().toUpperCase()).filter(Boolean)));
  try { localStorage.setItem(LS_KEYS.watchlist, JSON.stringify(uniq)); } catch {}
  return uniq;
}

function isStarred(symbol) {
  const s = String(symbol || '').trim().toUpperCase();
  return loadWatchlist().includes(s);
}

function starIconBtn(symbol) {
  const safeSym = String(symbol || '').trim().toUpperCase().replace(/'/g, '');
  const on = isStarred(safeSym);
  const title = on
    ? tr(`從自選移除 ${safeSym}`, `Remove ${safeSym} from watchlist`)
    : tr(`加入星號自選 ${safeSym}`, `Star ${safeSym} to watchlist`);
  return `<button class="star-btn ${on ? 'starred' : ''}" data-star-sym="${safeSym}" onclick="event.stopPropagation();toggleWatchlist('${safeSym}')" title="${title}" aria-label="${title}">${on ? '★' : '☆'}</button>`;
}

function applyLanguage() {
  const enMap = window.EV_I18N_EN || {};
  const phMap = window.EV_I18N_PLACEHOLDERS_EN || {};
  document.documentElement.lang = isEn() ? 'en' : 'zh-Hant';
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (el.dataset.i18nZh === undefined) el.dataset.i18nZh = el.textContent;
    if (isEn() && enMap[key]) el.textContent = enMap[key];
    else if (!isEn() && el.dataset.i18nZh !== undefined) el.textContent = el.dataset.i18nZh;
  });
  Object.entries(phMap).forEach(([id, enPh]) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.dataset.phZh === undefined) el.dataset.phZh = el.getAttribute('placeholder') || '';
    el.setAttribute('placeholder', isEn() ? enPh : el.dataset.phZh);
  });
  const btnZh = document.getElementById('lang-btn-zh');
  const btnEn = document.getElementById('lang-btn-en');
  if (btnZh) btnZh.classList.toggle('active', !isEn());
  if (btnEn) btnEn.classList.toggle('active', isEn());

  if (typeof applyModeUi === 'function') applyModeUi();
  if (STATE.lastActionsRun && typeof renderCloudActionsBadge === 'function') {
    renderCloudActionsBadge(STATE.lastActionsRun, STATE.cloudRepo);
  } else {
    const cab = document.getElementById('cloud-actions-badge');
    if (cab && STATE.mode === 'cloud') cab.textContent = tr('雲端排程：點此查看 Actions ↗', 'Cloud Cron: View Actions ↗');
  }
  if (typeof renderAll === 'function') renderAll();
  if (typeof renderUsCoreStrip === 'function') renderUsCoreStrip();
  if (typeof renderCryptoBar === 'function') renderCryptoBar();
  const cEntry = document.getElementById('calc-entry');
  const cStop = document.getElementById('calc-stop');
  if (cEntry && cStop && cEntry.value && cStop.value && typeof runRiskCalc === 'function') {
    runRiskCalc();
  }
}

function setLanguage(lang) {
  STATE.lang = lang === 'en' ? 'en' : 'zh';
  try { localStorage.setItem(LS_KEYS.lang, STATE.lang); } catch {}
  applyLanguage();
  initTickerTape(true);
  showToast(isEn() ? 'Switched language to English' : '已切換介面為繁體中文');
}

function initLanguage() {
  let saved = null;
  try { saved = localStorage.getItem(LS_KEYS.lang); } catch {}
  STATE.lang = saved === 'en' ? 'en' : 'zh';
  applyLanguage();
}

const ENGINE_BUCKET_MAP = {
  VCP_SWING: 'core_swing',
  ETF_DEEMER: 'core_swing',
  EP_GAP: 'smallcap',
  SMALLCAP_INTRA: 'smallcap',
};

const DAILY_CHECKLIST_ITEMS = [
  'T-60m｜確認頂部「今日 5 大重點」、大盤燈號與 Elder 6% 剩餘熱度',
  'T-30m｜點開前 5 大候選 K 線，過濾 5 日內財報或 SEC 高稀釋雷股',
  'T-15m｜點「算倉 →」輸入股數，在 IBKR 預掛 Buy Stop-Limit + GTC 硬止損',
  '開盤首 2 小時｜VCP 確認預估量 ≥1.5x；小盤只做 5m ORB / VWAP，觸 -2R 立刻停手',
  '收尾保護｜獲利達 +1R 移至保本；日內 C1 不過夜，確認所有過夜倉皆掛好硬止損',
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
  if (!isoStr) return { text: tr('尚無數據', 'NO DATA'), cls: 'stale' };
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (diffSec < 120) return { text: tr('剛剛更新', 'JUST NOW'), cls: 'fresh' };
  const mins = Math.floor(diffSec / 60);
  if (mins < 75) return { text: tr(`${mins} 分鐘前`, `${mins}m AGO`), cls: 'fresh' };
  const hrs = diffSec / 3600;
  if (hrs < 3) return { text: tr(`${hrs.toFixed(1)} 小時前`, `${hrs.toFixed(1)}h AGO`), cls: 'warm' };
  if (hrs < 24) return { text: tr(`${Math.round(hrs)} 小時前`, `${Math.round(hrs)}h AGO`), cls: 'stale' };
  return { text: tr(`${Math.floor(hrs / 24)} 天前`, `${Math.floor(hrs / 24)}d AGO`), cls: 'stale' };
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
    return { code: 'OVERNIGHT', label: `OVERNIGHT · ${etClock}`, cls: 'post' };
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
  // Public GitHub Pages visitors get published Futu quotes with no browser key.
  if (STATE.mode === 'cloud') return true;
  return !!(localStorage.getItem(LS_KEYS.finnhubKey) || localStorage.getItem(LS_KEYS.workerUrl));
}

function quotedPrice(symbol, fallback) {
  const lq = STATE.liveQuotes[String(symbol || '').toUpperCase()];
  if (lq && Number(lq.price) > 0) return Number(lq.price);
  const n = Number(fallback);
  return isFinite(n) ? n : fallback;
}

function quotedChange(symbol, fallback) {
  const lq = STATE.liveQuotes[String(symbol || '').toUpperCase()];
  if (lq && lq.change_pct != null && isFinite(Number(lq.change_pct))) return Number(lq.change_pct);
  return fallback;
}

function quotedSessionPrice(symbol, kind, fallbackPrice, fallbackChange) {
  const lq = STATE.liveQuotes[String(symbol || '').toUpperCase()];
  if (!lq) return { price: fallbackPrice, change_pct: fallbackChange, live: false };
  let price = null;
  let change = null;
  if (kind === 'overnight' && Number(lq.overnight_price) > 0) {
    price = Number(lq.overnight_price);
    change = lq.overnight_change_pct != null ? Number(lq.overnight_change_pct) : lq.change_pct;
  } else if (kind === 'premarket' && Number(lq.pre_price) > 0) {
    price = Number(lq.pre_price);
    change = lq.pre_change_pct != null ? Number(lq.pre_change_pct) : lq.change_pct;
  } else if (kind === 'afterhours' && Number(lq.after_price) > 0) {
    price = Number(lq.after_price);
    change = lq.after_change_pct != null ? Number(lq.after_change_pct) : lq.change_pct;
  } else if (Number(lq.price) > 0) {
    price = Number(lq.price);
    change = lq.change_pct;
  }
  if (!(price > 0)) return { price: fallbackPrice, change_pct: fallbackChange, live: false };
  return {
    price,
    change_pct: change != null && isFinite(Number(change)) ? Number(change) : fallbackChange,
    live: true,
  };
}

function fmtCompactUsd(v) {
  const n = Number(v);
  if (!isFinite(n)) return '';
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

function futuEnrichmentBadges(p) {
  if (!p) return '';
  const out = [];
  if (p.futu_main_flow_usd != null && isFinite(Number(p.futu_main_flow_usd)) && Math.abs(Number(p.futu_main_flow_usd)) >= 10000) {
    const val = Number(p.futu_main_flow_usd);
    const isPos = val >= 0;
    const lbl = isPos
      ? `${tr('主力', 'Inst.')} +${fmtCompactUsd(Math.abs(val))}`
      : `${tr('派發', 'Dist.')} -${fmtCompactUsd(Math.abs(val))}`;
    const tip = tr('富途盤口特大單＋大單淨流入（僅作輔助參考）', 'Futu institutional super+large net flow (read-only)');
    out.push(`<span class="futu-pill ${isPos ? 'futu-pill-inflow' : 'futu-pill-outflow'}" title="${tip}">${lbl}</span>`);
  }
  if (p.futu_spread_pct != null && isFinite(Number(p.futu_spread_pct))) {
    const sp = Number(p.futu_spread_pct);
    const wide = sp >= 1.5;
    const tip = wide
      ? tr(`富途買賣價差偏寬 (${sp.toFixed(2)}%)，下單請用限價單`, `Wide Futu bid/ask spread (${sp.toFixed(2)}%) — use Limit order`)
      : tr(`富途即時盤口價差 ${sp.toFixed(2)}%`, `Futu live bid/ask spread ${sp.toFixed(2)}%`);
    out.push(`<span class="futu-pill ${wide ? 'futu-pill-spread-warn' : 'futu-pill-spread-ok'}" title="${tip}">${tr('價差', 'Spread')} ${sp.toFixed(2)}%</span>`);
  }
  return out.join('');
}

function toggleGearMenu(evt) {
  if (evt) evt.stopPropagation();
  const pop = document.getElementById('gear-popover');
  const btn = document.getElementById('btn-gear-menu');
  if (!pop) return;
  const willOpen = pop.classList.contains('hidden');
  pop.classList.toggle('hidden', !willOpen);
  if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
}

function closeGearMenu() {
  const pop = document.getElementById('gear-popover');
  const btn = document.getElementById('btn-gear-menu');
  if (pop) pop.classList.add('hidden');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function applyModeUi() {
  const badge = document.getElementById('mode-badge');
  const liveBtn = document.getElementById('btn-scan-live');
  const demoBtn = document.getElementById('btn-scan-demo');
  const scopeSel = document.getElementById('auto-refresh-scope');
  const excelBtn = document.getElementById('btn-export-excel');
  const checkBtn = document.getElementById('btn-check-snapshot');
  const tokBtn = document.getElementById('btn-cloud-token');
  const tokLbl = document.getElementById('btn-cloud-token-label');
  const cloudWrap = document.getElementById('cloud-status-wrap');
  const lqStatus = document.getElementById('live-quote-status');
  const lqBtn = document.getElementById('btn-live-quote-now');

  if (STATE.mode === 'cloud') {
    const hasPat = !!localStorage.getItem(LS_KEYS.ghPat);
    const hasLq = hasLiveQuoteProvider();
    badge.textContent = hasLq ? 'CLOUD · QUOTES' : 'CLOUD · AUTO';
    badge.className = 'tag tag-mint mode-tag cloud';
    liveBtn.textContent = hasPat ? tr('雲端掃描', 'Cloud Scan') : tr('立即掃描', 'Scan Now');
    if (demoBtn) demoBtn.classList.add('hidden');
    if (scopeSel) scopeSel.classList.add('hidden');
    if (checkBtn) checkBtn.classList.remove('hidden');
    if (tokBtn) tokBtn.classList.remove('hidden');
    if (tokLbl) tokLbl.textContent = (hasPat || hasLq) ? tr('即時設定（已授權）', 'Live Setup (Active)') : tr('即時報價與雲端排程', 'Live Quotes & Schedule');
    if (cloudWrap) cloudWrap.classList.remove('hidden');
    if (excelBtn) excelBtn.classList.add('hidden');
    if (lqStatus) lqStatus.classList.toggle('hidden', !hasLq);
    if (lqBtn) lqBtn.classList.toggle('hidden', !hasLq);
  } else {
    badge.textContent = 'LOCAL · LIVE';
    badge.className = 'tag tag-lavender mode-tag';
    liveBtn.textContent = tr('即時全掃', 'Scan All');
    if (demoBtn) demoBtn.classList.remove('hidden');
    if (scopeSel) scopeSel.classList.remove('hidden');
    if (checkBtn) checkBtn.classList.add('hidden');
    if (tokBtn) tokBtn.classList.add('hidden');
    if (cloudWrap) cloudWrap.classList.add('hidden');
    if (excelBtn) excelBtn.classList.remove('hidden');
    if (lqStatus) lqStatus.classList.remove('hidden');
    if (lqBtn) lqBtn.classList.remove('hidden');
  }
  syncTapeToggleBtn(localStorage.getItem(LS_KEYS.showTape) !== '1');
}

// =========================================================================
// TradingView Official Free Real-Time Ticker Tape (Opt-In) & Unified Live Bar
// =========================================================================
function syncTapeToggleBtn(isHidden) {
  const lbl = document.getElementById('tape-menu-label');
  if (lbl) {
    lbl.textContent = isHidden
      ? tr('顯示 TradingView 跑馬燈', 'Show TradingView Ticker Tape')
      : tr('隱藏 TradingView 跑馬燈', 'Hide TradingView Ticker Tape');
  }
}

function initTickerTape(forceReload = false) {
  const wrap = document.getElementById('tv-tape-wrap');
  if (!wrap) return;
  const shouldShow = localStorage.getItem(LS_KEYS.showTape) === '1';
  if (!shouldShow) {
    wrap.classList.add('hidden');
    syncTapeToggleBtn(true);
    return;
  }
  wrap.classList.remove('hidden');
  syncTapeToggleBtn(false);
  const container = document.getElementById('tv-ticker-container');
  if (!container) return;
  if (!forceReload && container.dataset.loaded === '1') return;
  container.dataset.loaded = '1';
  container.innerHTML = '<div class="tradingview-widget-container__widget"></div>';
  const script = document.createElement('script');
  script.type = 'text/javascript';
  script.async = true;
  script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js';
  const en = isEn();
  script.textContent = JSON.stringify({
    symbols: [
      { proName: 'AMEX:SPY', title: en ? 'SPY S&P500' : 'SPY 標普' },
      { proName: 'NASDAQ:QQQ', title: en ? 'QQQ Nasdaq' : 'QQQ 納指' },
      { proName: 'AMEX:IWM', title: en ? 'IWM SmallCap' : 'IWM 小盤' },
      { proName: 'NASDAQ:SMH', title: en ? 'SMH Semis' : 'SMH 半導體' },
      { proName: 'AMEX:XLF', title: en ? 'XLF Financials' : 'XLF 金融' },
      { proName: 'AMEX:GLD', title: en ? 'GLD Gold' : 'GLD 黃金' },
      { proName: 'NASDAQ:TLT', title: en ? 'TLT Bonds' : 'TLT 美債' },
      { proName: 'AMEX:VIXY', title: en ? 'VIXY Vol' : 'VIXY 波動率' },
    ],
    showSymbolLogo: false,
    isTransparent: true,
    displayMode: 'compact',
    colorTheme: 'dark',
    locale: en ? 'en' : 'zh_TW',
  });
  container.appendChild(script);
}

function renderUsCoreStrip() {
  const box = document.getElementById('us-strip-items');
  if (!box) return;
  const ranks = (STATE.etf_scan && STATE.etf_scan.rankings) || [];
  const bySym = Object.fromEntries(ranks.map(r => [r.symbol, r]));
  const raw = (STATE.macro_desk && STATE.macro_desk.raw) || {};
  const pos = (STATE.buy_opportunities && STATE.buy_opportunities.posture) || {};

  const items = ['SPY', 'QQQ', 'IWM'].map(sym => {
    const lq = STATE.liveQuotes[sym];
    const row = bySym[sym];
    const px = (lq && lq.price > 0) ? Number(lq.price)
      : (row && row.price != null) ? Number(row.price)
      : (sym === 'SPY' && pos.spy_price != null ? Number(pos.spy_price)
        : (sym === 'QQQ' && pos.qqq_price != null ? Number(pos.qqq_price) : null));
    const chg = (lq && lq.change_pct != null) ? Number(lq.change_pct)
      : (row && row.ret_1d != null) ? Number(row.ret_1d)
      : (sym === 'SPY' && pos.spy_1d != null ? Number(pos.spy_1d)
        : (sym === 'QQQ' && pos.qqq_1d != null ? Number(pos.qqq_1d) : null));
    return { sym, tvSym: sym, px, chg, isVix: false };
  });

  if (raw.vix != null && isFinite(Number(raw.vix))) {
    items.push({ sym: 'VIX', tvSym: 'TVC:VIX', px: Number(raw.vix), chg: raw.vix_1d_pct != null ? Number(raw.vix_1d_pct) : null, isVix: true });
  }

  const valid = items.filter(it => it.px != null);
  if (!valid.length) {
    box.innerHTML = `<span class="small-note">${tr('等待掃描...', 'Loading...')}</span>`;
    return;
  }
  box.innerHTML = valid.map(it => {
    const pxStr = it.isVix ? it.px.toFixed(1) : `$${it.px.toFixed(2)}`;
    const chgHtml = (it.chg != null && isFinite(it.chg))
      ? `<span class="crypto-chg ${(it.isVix ? it.chg <= 0 : it.chg >= 0) ? 'pos' : 'neg'}">${it.chg >= 0 ? '+' : ''}${it.chg.toFixed(2)}%</span>`
      : '';
    return `
      <button class="crypto-chip" onclick="openLiveChart('${it.tvSym}')" title="${tr(`開啟 ${it.sym} 即時 K 線`, `Open ${it.sym} live chart`)}">
        <span class="crypto-sym">${it.sym}</span>
        <span class="crypto-px">${pxStr}</span>
        ${chgHtml}
      </button>
    `;
  }).join('');
}

const CRYPTO_DEFAULTS = [
  { symbol: 'BTC', name: 'Bitcoin', binance: 'BTCUSDT', cg: 'bitcoin', tv_symbol: 'BINANCE:BTCUSDT' },
  { symbol: 'ETH', name: 'Ethereum', binance: 'ETHUSDT', cg: 'ethereum', tv_symbol: 'BINANCE:ETHUSDT' },
  { symbol: 'SOL', name: 'Solana', binance: 'SOLUSDT', cg: 'solana', tv_symbol: 'BINANCE:SOLUSDT' },
  { symbol: 'BNB', name: 'BNB', binance: 'BNBUSDT', cg: 'binancecoin', tv_symbol: 'BINANCE:BNBUSDT' },
  { symbol: 'XRP', name: 'XRP', binance: 'XRPUSDT', cg: 'ripple', tv_symbol: 'BINANCE:XRPUSDT' },
];

function fmtCryptoPrice(px) {
  const n = Number(px);
  if (!isFinite(n)) return '--';
  if (n >= 1000) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (n >= 10) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 })}`;
}

function renderCryptoBar(sourceLabel) {
  const box = document.getElementById('crypto-strip-items');
  const meta = document.getElementById('crypto-strip-meta');
  if (!box) return;
  const list = (STATE.cryptoPrices && STATE.cryptoPrices.length)
    ? STATE.cryptoPrices
    : ((STATE.macro_desk && Array.isArray(STATE.macro_desk.crypto_snapshot)) ? STATE.macro_desk.crypto_snapshot : []);
  if (!list.length) {
    box.innerHTML = `<span class="small-note">${tr('載入即時加密報價中...', 'Loading live crypto quotes...')}</span>`;
    return;
  }
  box.innerHTML = list.map(c => {
    const chg = c.change_24h;
    const chgHtml = (chg != null && !isNaN(chg))
      ? `<span class="crypto-chg ${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : ''}${Number(chg).toFixed(2)}%</span>`
      : '';
    const tvSym = c.tv_symbol || `BINANCE:${c.symbol}USDT`;
    return `
      <button class="crypto-chip" onclick="openLiveChart('${tvSym}')" title="${tr(`開啟 ${c.symbol} 即時 K 線`, `Open ${c.symbol} live chart`)}">
        <span class="crypto-sym">${c.symbol}</span>
        <span class="crypto-px">${fmtCryptoPrice(c.price)}</span>
        ${chgHtml}
      </button>
    `;
  }).join('');
  if (meta && sourceLabel) meta.textContent = sourceLabel;
}

async function fetchCryptoPrices() {
  // 1. Primary: Binance 24/7 public spot ticker (CORS-enabled, ultra-fast)
  try {
    const syms = encodeURIComponent(JSON.stringify(CRYPTO_DEFAULTS.map(c => c.binance)));
    const resp = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${syms}`, { cache: 'no-store' });
    if (resp.ok) {
      const arr = await resp.json();
      if (Array.isArray(arr) && arr.length) {
        const bySym = Object.fromEntries(arr.map(x => [x.symbol, x]));
        STATE.cryptoPrices = CRYPTO_DEFAULTS.map(c => {
          const d = bySym[c.binance];
          return {
            symbol: c.symbol,
            name: c.name,
            tv_symbol: c.tv_symbol,
            price: d ? parseFloat(d.lastPrice) : null,
            change_24h: d ? parseFloat(d.priceChangePercent) : null,
          };
        }).filter(x => x.price != null);
        if (STATE.cryptoPrices.length) {
          renderCryptoBar(`BINANCE · ${fmtHktClock(new Date())}`);
          if (typeof checkPriceAlerts === 'function') checkPriceAlerts();
          return;
        }
      }
    }
  } catch { /* fall through to CoinGecko */ }

  // 2. Secondary: CoinGecko public spot API
  try {
    const ids = CRYPTO_DEFAULTS.map(c => c.cg).join(',');
    const resp = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`, { cache: 'no-store' });
    if (resp.ok) {
      const data = await resp.json();
      STATE.cryptoPrices = CRYPTO_DEFAULTS.map(c => {
        const d = data[c.cg];
        return {
          symbol: c.symbol,
          name: c.name,
          tv_symbol: c.tv_symbol,
          price: d ? Number(d.usd) : null,
          change_24h: d ? Number(d.usd_24h_change) : null,
        };
      }).filter(x => x.price != null);
      if (STATE.cryptoPrices.length) {
        renderCryptoBar(`COINGECKO · ${fmtHktClock(new Date())}`);
        if (typeof checkPriceAlerts === 'function') checkPriceAlerts();
        return;
      }
    }
  } catch { /* fall through to snapshot */ }

  // 3. Fallback: Backend macro_desk crypto_snapshot
  renderCryptoBar('SNAPSHOT');
}

function toggleTickerTape() {
  const wrap = document.getElementById('tv-tape-wrap');
  if (!wrap) return;
  const hidden = wrap.classList.toggle('hidden');
  localStorage.setItem(LS_KEYS.showTape, hidden ? '0' : '1');
  syncTapeToggleBtn(hidden);
  if (!hidden) {
    initTickerTape(false);
    showToast(tr('已顯示 TradingView 跑馬燈', 'TradingView ticker tape enabled'));
  } else {
    showToast(tr('已隱藏跑馬燈，可隨時在「⚙ 設定」內重新開啟', 'Ticker hidden — toggle anytime inside ⚙ Settings'));
  }
}

function openLiveChart(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) return;
  const isCrypto = sym.includes(':');
  const displaySym = isCrypto ? sym.split(':')[1] : sym;
  document.getElementById('tv-chart-title').textContent = `${displaySym} — ${tr('即時互動 K 線圖', 'Live Interactive Chart')}`;
  const finvizEl = document.getElementById('tv-link-finviz');
  const secEl = document.getElementById('tv-link-sec');
  if (finvizEl) {
    finvizEl.classList.toggle('hidden', isCrypto);
    if (!isCrypto) finvizEl.href = `https://finviz.com/quote.ashx?t=${encodeURIComponent(sym)}`;
  }
  if (secEl) {
    secEl.classList.toggle('hidden', isCrypto);
    if (!isCrypto) secEl.href = `https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(sym)}`;
  }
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
    locale: isEn() ? 'en' : 'zh_TW',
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
      if (sha && /^[0-9a-f]{40}$/i.test(sha)) {
        LAST_LIVE_DATA_SHA = sha;
        return sha;
      }
    }
  } catch {}
  return LAST_LIVE_DATA_SHA || 'live-data';
}

function defaultRefreshMin() {
  return STATE.mode === 'cloud' ? DEFAULT_CLOUD_REFRESH_MIN : DEFAULT_LOCAL_REFRESH_MIN;
}

function resolvedRefreshMin(savedMin) {
  if (savedMin !== null && VALID_REFRESH_MINS.has(String(savedMin))) return String(savedMin);
  return defaultRefreshMin();
}

async function loadOverview(opts = {}) {
  try {
    if (STATE.mode === 'local') {
      const data = await apiJson('./api/overview');
      STATE = { ...STATE, ...data, dataSourceLabel: '本機即時伺服器 (SQLite + Yahoo/SEC)' };
    } else {
      const skipUnchanged = !!opts.skipUnchanged;
      const bust = `?t=${Date.now()}`;
      const repo = detectCloudRepoFromLocation();
      const prevSha = LAST_LIVE_DATA_SHA;
      const refOrSha = await resolveLiveDataRef(repo);
      const isSha = /^[0-9a-f]{40}$/i.test(refOrSha);
      if (skipUnchanged && isSha && prevSha && prevSha === refOrSha && STATE.manifest && STATE.buy_opportunities) {
        STATE.lastCheckedAt = new Date();
        renderTopBar();
        return { unchanged: true, sha: refOrSha };
      }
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

      const [cfgDef, etf, vcp, sc, buyOps, hist, macroDesk, sigLedger, portTech] = await Promise.all([
        fetchJsonOpt(base + 'config.default.json' + qSuffix),
        fetchJsonOpt(base + 'deemer_etf_latest.json' + qSuffix),
        fetchJsonOpt(base + 'minervini_vcp_latest.json' + qSuffix),
        fetchJsonOpt(base + 'smallcap_radar_latest.json' + qSuffix),
        fetchJsonOpt(base + 'buy_opportunities_latest.json' + qSuffix),
        fetchJsonOpt(base + 'scan_history.json' + qSuffix),
        fetchJsonOpt(base + 'macro_desk_latest.json' + qSuffix),
        fetchJsonOpt(base + 'signal_ledger.json' + qSuffix),
        fetchJsonOpt(base + 'portfolio_technicals_latest.json' + qSuffix),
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
      STATE.macro_desk = macroDesk;
      STATE.signal_ledger = sigLedger;
      STATE.portfolio_technicals = portTech;
      STATE.scan_history = (hist && Array.isArray(hist.runs)) ? hist.runs : [];
      STATE.trades = trades;
      STATE.risk_status = evaluateRiskClientSide(trades, cfg, regLv);
      STATE.analytics = computeAnalyticsClientSide(trades);
    }
    STATE.lastCheckedAt = new Date();
    renderAll();
    return { unchanged: false };
  } catch (err) {
    showToast('載入系統狀態失敗：' + err.message);
    return { unchanged: false, error: err };
  }
}

// =========================================================================
// Live Streaming Quote Updater (Local / Finnhub Free / Cloudflare Worker)
// =========================================================================
function collectPrioritySymbols() {
  const syms = new Set(['SPY', 'QQQ', 'IWM']);
  (STATE.trades || []).filter(t => t.status === 'OPEN').forEach(t => syms.add(t.symbol));
  loadWatchlist().filter(s => !CRYPTO_DEFAULTS.some(c => c.symbol === s)).forEach(s => syms.add(s));
  if (typeof loadPriceAlerts === 'function') {
    loadPriceAlerts().filter(a => !a.triggeredAt && !CRYPTO_DEFAULTS.some(c => c.symbol === a.symbol)).forEach(a => syms.add(a.symbol));
  }
  const bo = STATE.buy_opportunities;
  if (bo) {
    (bo.top_picks || []).forEach(p => syms.add(p.symbol));
    (bo.vcp_buys || []).slice(0, 8).forEach(p => syms.add(p.symbol));
    (bo.smallcap_buys || []).slice(0, 6).forEach(p => syms.add(p.symbol));
  }
  return Array.from(syms).slice(0, 26);
}

function applyIncomingQuotes(incoming) {
  const nowMs = Date.now();
  let updatedCount = 0;
  Object.entries(incoming || {}).forEach(([sym, q]) => {
    const key = String(sym || '').toUpperCase();
    const px = q && q.price != null ? Number(q.price) : NaN;
    if (!key || !(px > 0)) return;
    const prev = STATE.liveQuotes[key] ? STATE.liveQuotes[key].price : null;
    STATE.liveQuotes[key] = {
      price: px,
      change_pct: q.change_pct != null && isFinite(Number(q.change_pct)) ? Number(q.change_pct) : null,
      pre_price: q.pre_price != null && Number(q.pre_price) > 0 ? Number(q.pre_price) : (STATE.liveQuotes[key] && STATE.liveQuotes[key].pre_price) || null,
      pre_change_pct: q.pre_change_pct != null ? Number(q.pre_change_pct) : (STATE.liveQuotes[key] && STATE.liveQuotes[key].pre_change_pct),
      after_price: q.after_price != null && Number(q.after_price) > 0 ? Number(q.after_price) : (STATE.liveQuotes[key] && STATE.liveQuotes[key].after_price) || null,
      after_change_pct: q.after_change_pct != null ? Number(q.after_change_pct) : (STATE.liveQuotes[key] && STATE.liveQuotes[key].after_change_pct),
      overnight_price: q.overnight_price != null && Number(q.overnight_price) > 0 ? Number(q.overnight_price) : (STATE.liveQuotes[key] && STATE.liveQuotes[key].overnight_price) || null,
      overnight_change_pct: q.overnight_change_pct != null ? Number(q.overnight_change_pct) : (STATE.liveQuotes[key] && STATE.liveQuotes[key].overnight_change_pct),
      dir: prev == null ? '' : (px > prev ? 'up' : (px < prev ? 'dn' : '')),
      ts: nowMs,
    };
    updatedCount += 1;
  });
  return updatedCount;
}

function renderLiveQuoteSurfaces() {
  renderUsCoreStrip();
  renderTop5Briefing();
  renderFreshScans();
  renderOpportunitiesBoard();
  renderEtfTable();
  renderVcpTable();
  renderSmallCapCards();
  if (typeof checkPriceAlerts === 'function') checkPriceAlerts();
  const wlMod = document.getElementById('modal-watchlist');
  if (wlMod && !wlMod.classList.contains('hidden')) renderWatchlistModal();
  const xrMod = document.getElementById('modal-xray');
  if (xrMod && !xrMod.classList.contains('hidden') && STATE.xraySym) inspectXrayTicker(STATE.xraySym);
}

async function resolveLiveQuotesRef(repo) {
  const now = Date.now();
  if (LAST_LIVE_QUOTES_SHA && (now - LAST_LIVE_QUOTES_SHA_AT) < PUBLIC_QUOTE_SHA_MIN_INTERVAL_MS) {
    return LAST_LIVE_QUOTES_SHA;
  }
  try {
    const url = `https://api.github.com/repos/${repo}/git/ref/heads/live-quotes?_=${now}`;
    let r = await fetch(url, { headers: getGhHeaders(true), cache: 'no-store' });
    if (r.status === 401) r = await fetch(url, { headers: getGhHeaders(false), cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      const sha = j && j.object && j.object.sha;
      if (sha && /^[0-9a-f]{40}$/i.test(sha)) {
        LAST_LIVE_QUOTES_SHA = sha;
        LAST_LIVE_QUOTES_SHA_AT = now;
        return sha;
      }
    }
  } catch {}
  return LAST_LIVE_QUOTES_SHA;
}

function newestQuotePayload(payloads) {
  let best = null;
  (payloads || []).forEach(payload => {
    if (!payload || !payload.quotes || typeof payload.quotes !== 'object') return;
    if (!best) { best = payload; return; }
    const nextMs = payload.quoted_at ? new Date(payload.quoted_at).getTime() : 0;
    const bestMs = best.quoted_at ? new Date(best.quoted_at).getTime() : 0;
    if (nextMs >= bestMs) best = payload;
  });
  return best;
}

async function fetchPublishedPublicQuotes() {
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const slotNow = Math.floor(Date.now() / 1000 / PUBLIC_QUOTE_SLOT_SEC) * PUBLIC_QUOTE_SLOT_SEC;
  const slotIds = Array.from({ length: 9 }, (_, idx) => slotNow - idx * PUBLIC_QUOTE_SLOT_SEC);
  const slotPayloads = await Promise.all(slotIds.map(slot =>
    fetchJsonOpt(`https://cdn.jsdelivr.net/gh/${repo}@live-quotes/slots/${slot}.json`)
  ));
  const slotBest = newestQuotePayload(slotPayloads);
  if (slotBest) {
    const quotedMs = slotBest.quoted_at ? new Date(slotBest.quoted_at).getTime() : 0;
    if (!quotedMs || (Date.now() - quotedMs) < 90000) return slotBest;
  }

  const sha = await resolveLiveQuotesRef(repo);
  if (sha) {
    const bySha = await fetchJsonOpt(`https://cdn.jsdelivr.net/gh/${repo}@${sha}/quotes.json`);
    if (bySha && bySha.quotes && typeof bySha.quotes === 'object') return bySha;
    const raw = await fetchJsonOpt(`https://raw.githubusercontent.com/${repo}/${sha}/quotes.json`);
    if (raw && raw.quotes && typeof raw.quotes === 'object') return raw;
  }
  return slotBest;
}

async function refreshLiveQuotes(manual = false) {
  const txtEl = document.getElementById('live-quote-text');

  try {
    let incoming = {};
    let meta = null;
    if (STATE.mode === 'local') {
      const syms = collectPrioritySymbols();
      if (!syms.length) return;
      const r = await fetchJsonOpt(`./api/quotes?symbols=${encodeURIComponent(syms.join(','))}`);
      if (r && r.quotes) incoming = r.quotes;
    } else {
      const published = await fetchPublishedPublicQuotes();
      if (published && published.quotes) {
        incoming = published.quotes;
        meta = published;
      }
      const worker = (localStorage.getItem(LS_KEYS.workerUrl) || '').trim().replace(/\/+$/, '');
      const fkey = (localStorage.getItem(LS_KEYS.finnhubKey) || '').trim();
      if ((!incoming || !Object.keys(incoming).length) && worker) {
        const syms = collectPrioritySymbols();
        const r = await fetchJsonOpt(`${worker}/quotes?symbols=${encodeURIComponent(syms.join(','))}`);
        if (r && r.quotes) incoming = r.quotes;
      } else if ((!incoming || !Object.keys(incoming).length) && fkey) {
        const batch = collectPrioritySymbols().slice(0, 15);
        await Promise.all(batch.map(async s => {
          const q = await fetchJsonOpt(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(s)}&token=${encodeURIComponent(fkey)}`);
          if (q && q.c && q.c > 0) {
            incoming[s] = { price: Number(q.c), change_pct: Number(q.dp || 0) };
          }
        }));
      }
    }

    const updatedCount = applyIncomingQuotes(incoming);
    if (updatedCount > 0) {
      STATE.liveQuoteMeta = meta;
      const stamp = meta && meta.quoted_at ? fmtHktClock(new Date(meta.quoted_at)) : fmtHktClock(new Date());
      if (txtEl) txtEl.textContent = tr(`報價更新 ${updatedCount} 檔 · 約20秒 (${stamp})`, `Quotes ${updatedCount} · ~20s (${stamp})`);
      renderLiveQuoteSurfaces();
      if (manual) showToast(tr(`⚡ 已更新 ${updatedCount} 檔報價！`, `⚡ Updated ${updatedCount} quotes!`));
    } else if (manual) {
      showToast(tr('暫未取得新報價，畫面維持上次價格。', 'No new quotes; keeping the last known prices.'));
    } else if (txtEl && Object.keys(STATE.liveQuotes).length) {
      txtEl.textContent = tr('報價暫未更新，維持上次價格', 'Quote refresh missed; last prices kept');
    }
  } catch (e) {
    if (manual) showToast(tr('報價連線失敗，維持上次價格。', 'Quote request failed; last prices kept.'));
  }
}

function startLiveQuoteLoop() {
  clearInterval(LIVE_QUOTE_TIMER);
  if (!hasLiveQuoteProvider()) return;
  const intervalMs = STATE.mode === 'local' ? 30000 : PUBLIC_QUOTE_INTERVAL_MS;
  refreshLiveQuotes(false);
  LIVE_QUOTE_TIMER = setInterval(() => {
    if (document.hidden) return;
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
      badge.textContent = tr('雲端排程：點此查看 Actions ↗', 'Cloud Cron: View Actions ↗');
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
    badge.textContent = tr('雲端排程：點此查看 Actions ↗', 'Cloud Cron: View Actions ↗');
    badge.href = `https://github.com/${repo}/actions`;
    badge.className = 'actions-link';
    return null;
  }
}

function renderCloudActionsBadge(run, repo) {
  const badge = document.getElementById('cloud-actions-badge');
  if (!badge) return;
  if (!run) {
    badge.textContent = tr('雲端排程：尚無執行紀錄', 'Cloud Cron: No runs yet');
    badge.href = `https://github.com/${repo}/actions`;
    badge.className = 'actions-link';
    return;
  }
  badge.href = run.html_url || `https://github.com/${repo}/actions`;
  if (run.status === 'in_progress' || run.status === 'queued') {
    const sec = Math.max(0, Math.floor((Date.now() - new Date(run.created_at).getTime()) / 1000));
    badge.textContent = run.status === 'queued'
      ? tr(`⏳ 雲端排隊中 (${sec}s)`, `⏳ Cloud queued (${sec}s)`)
      : tr(`🔄 雲端掃描中 (${sec}s)...`, `🔄 Cloud scanning (${sec}s)...`);
    badge.className = 'actions-link running';
  } else if (run.conclusion === 'success') {
    badge.textContent = tr(`🟢 雲端上次掃描：成功 (${fmtHktShort(run.updated_at)} HKT)`, `🟢 Last Cloud Scan: OK (${fmtHktShort(run.updated_at)} HKT)`);
    badge.className = 'actions-link ok';
  } else {
    badge.textContent = tr(`🔴 雲端上次掃描：${run.conclusion || run.status} ↗`, `🔴 Last Cloud Scan: ${run.conclusion || run.status} ↗`);
    badge.className = 'actions-link fail';
  }
}

async function checkCloudNow(userInitiated = false) {
  const prevTs = getLatestDataTimestamp();
  const btn = document.getElementById('btn-check-snapshot');
  if (btn && userInitiated) { btn.disabled = true; }
  try {
    const result = await loadOverview({ skipUnchanged: !userInitiated });
    const shouldFetchActions = userInitiated
      || !(result && result.unchanged)
      || (Date.now() - LAST_ACTIONS_STATUS_AT >= ACTIONS_STATUS_MIN_INTERVAL_MS);
    if (shouldFetchActions) {
      await fetchCloudActionsStatus();
      LAST_ACTIONS_STATUS_AT = Date.now();
    }
    if (hasLiveQuoteProvider()) await refreshLiveQuotes(false);
    const newTs = getLatestDataTimestamp();
    if (userInitiated) {
      if (newTs && newTs !== prevTs) {
        showToast(tr(`✅ 已從 live-data 載入最新掃描（${fmtHktTime(newTs)}）！`, `✅ Loaded latest scan from live-data (${fmtHktTime(newTs)})!`), 4500);
      } else {
        showToast(tr(`已於 ${fmtHktClock(STATE.lastCheckedAt)} 檢查：目前為 ${fmtHktTime(newTs)}。`, `Checked at ${fmtHktClock(STATE.lastCheckedAt)}: currently ${fmtHktTime(newTs)}.`), 4500);
      }
    }
    return { prevTs, newTs, unchanged: !!(result && result.unchanged) };
  } finally {
    if (btn && userInitiated) { btn.disabled = false; }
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
    .then(() => showToast('已複製 cron-job.org 排程設定（選填，PAT 只放在你自己的排程服務）！'));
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
  applyModeUi();
  startLiveQuoteLoop();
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
  if (sel) sel.value = resolvedRefreshMin(savedMin);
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
  const bar = document.getElementById('auto-progress-bar');
  const sel = document.getElementById('auto-refresh-select');
  if (bar && sel) {
    const totalSec = Math.max(1, (parseInt(sel.value, 10) || 0) * 60);
    const pct = totalSec > 1 ? Math.max(4, Math.min(100, (REFRESH_REMAINING_SEC / totalSec) * 100)) : 0;
    bar.style.width = `${pct.toFixed(1)}%`;
  }
}

async function triggerAutoRefreshTick() {
  if (STATE.scanning) return;
  if (document.hidden) return;
  if (STATE.mode === 'cloud') {
    const result = await checkCloudNow(false);
    const newTs = result && result.newTs;
    const prevTs = result && result.prevTs;
    if (newTs && newTs !== prevTs) {
      showToast(`✅ 自動刷新已載入最新雲端掃描（${fmtHktTime(newTs)}）！`, 4500);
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
  renderUsCoreStrip();
  renderTop5Briefing();
  renderFreshScans();
  renderOpportunitiesBoard();
  renderOverviewTab();
  renderMacroDesk();
  renderScanHistory();
  renderRegimeTrendCharts();
  renderSignalAudit();
  renderRrgChart();
  renderSectorHeatmap();
  renderEtfTable();
  renderVcpTable();
  renderSmallCapCards();
  renderJournalAndAnalytics();
  renderChecklist();
  updateWatchlistBadge();
  checkPriceAlerts();
  const wlMod = document.getElementById('modal-watchlist');
  if (wlMod && !wlMod.classList.contains('hidden')) renderWatchlistModal();
  const xrMod = document.getElementById('modal-xray');
  if (xrMod && !xrMod.classList.contains('hidden') && STATE.xraySym) inspectXrayTicker(STATE.xraySym);
}

function renderTopBar() {
  const latestIso = getLatestDataTimestamp();
  const dataDate = (STATE.etf_scan && STATE.etf_scan.data_as_of)
    ? tr(` (美股日線 ${STATE.etf_scan.data_as_of})`, ` (US Daily ${STATE.etf_scan.data_as_of})`)
    : '';
  document.getElementById('last-updated-text').textContent = `${tr('數據掃描：', 'Scan: ')}${fmtHktTime(latestIso)}${dataDate}`;
  const age = computeAgeInfo(latestIso);
  const ageEl = document.getElementById('data-age-badge');
  ageEl.textContent = age.text;
  ageEl.className = `age-pill ${age.cls}`;
  document.getElementById('last-checked-text').textContent = `${tr('上次檢查：', 'Checked: ')}${fmtHktClock(STATE.lastCheckedAt)}`;

  const reg = STATE.etf_scan && STATE.etf_scan.regime;
  const pillReg = document.getElementById('pill-regime');
  if (reg) {
    const lt = reg.light === 'GREEN' ? tr('綠燈', 'GREEN') : reg.light === 'YELLOW' ? tr('黃燈', 'YELLOW') : tr('紅燈', 'RED');
    pillReg.textContent = `${tr('大盤：', 'REGIME: ')}${lt} ${reg.score}`;
    pillReg.className = `status-text ${reg.light === 'GREEN' ? 'ok' : reg.light === 'YELLOW' ? 'warn' : 'danger'}`;
  }

  const cs = STATE.risk_status && STATE.risk_status.core_swing;
  const sc = STATE.risk_status && STATE.risk_status.smallcap;
  if (cs) {
    const pe = document.getElementById('pill-elder');
    pe.textContent = `ELDER 6%: ${cs.elder_heat_pct}%`;
    pe.className = `status-text ${cs.elder_status === 'OK' ? 'ok' : cs.elder_status === 'WARNING' ? 'warn' : 'danger'}`;
    const lvlSel = document.getElementById('calc-level');
    if (lvlSel && !window._userChangedLevel) lvlSel.value = String(cs.effective_exposure_level);
  }
  if (sc) {
    const ps = document.getElementById('pill-smallcap');
    ps.textContent = `${tr('小盤：', 'SMALL-CAP: ')}${sc.daily_r > 0 ? '+' : ''}${sc.daily_r}R`;
    ps.className = `status-text ${sc.status === 'OK' ? 'ok' : 'danger'}`;
  }
}

function setOpFilter(f, btn) {
  STATE.opFilter = f;
  STATE.opShowAll = false;
  document.querySelectorAll('[data-op-filter]').forEach(b => b.classList.remove('active'));
  const target = btn || document.querySelector(`[data-op-filter="${f}"]`);
  if (target) target.classList.add('active');
  renderOpportunitiesBoard();
}

function toggleOpShowAll() {
  STATE.opShowAll = !STATE.opShowAll;
  renderOpportunitiesBoard();
}

function renderTop5Briefing() {
  const box = document.getElementById('top5-briefing-grid');
  if (!box) return;
  const reg = STATE.etf_scan && STATE.etf_scan.regime;
  const mac = STATE.macro_desk || {};
  const dfSpy = (mac.distribution_ftd && mac.distribution_ftd.SPY) || {};
  const cal = mac.calendar || {};
  const bo = STATE.buy_opportunities || {};
  const openTrades = (STATE.trades || []).filter(t => t.status === 'OPEN');

  // Collect urgent Exit Desk alerts (if user has open trades needing action)
  const urgentExits = [];
  openTrades.forEach(t => {
    const ex = evaluateTradeExitSignals(t);
    ex.alerts.filter(a => a.urgent).forEach(a => urgentExits.push({ sym: t.symbol, label: a.label, r: ex.unrlR }));
  });

  // Card 01: Market Regime & Exposure Limit
  const lightTxt = !reg ? tr('載入中', 'Loading') : (reg.light === 'GREEN' ? tr('綠燈多頭', 'Bull Offense') : reg.light === 'YELLOW' ? tr('黃燈震盪', 'Selective') : tr('紅燈防守', 'Red Defense'));
  const lightBadge = !reg ? 'badge-neutral' : (reg.light === 'GREEN' ? 'badge-green' : reg.light === 'YELLOW' ? 'badge-amber' : 'badge-red');
  const ftdTxt = dfSpy.ftd_state === 'FTD_CONFIRMED' ? tr(' · FTD 確認', ' · FTD Confirmed') : '';
  const spyDdTxt = dfSpy.distribution_count != null
    ? tr(`SPY 派發 ${dfSpy.distribution_count} 日${ftdTxt}`, `SPY ${dfSpy.distribution_count} D-Days${ftdTxt}`)
    : tr('檢視大盤廣度', 'View Breadth');
  const c1 = {
    idx: '01',
    tag: tr('市場姿態', 'MARKET REGIME'),
    tagCls: lightBadge,
    tone: reg && reg.light === 'RED' ? 'tone-alert' : '',
    headline: reg ? `${lightTxt} ${reg.score}` : '--',
    metric: reg ? `${tr('建議', 'Rec.')} Level ${reg.recommended_exposure_level} · ${spyDdTxt}` : tr('等待掃描快照', 'Awaiting snapshot'),
    cta: tr('看派發日與廣度 →', 'D-Days & Breadth →'),
    action: "switchTab('macro')",
    gaugeScore: reg ? Number(reg.score || 0) : null,
    gaugeColor: reg ? (reg.light === 'GREEN' ? '#34D399' : reg.light === 'YELLOW' ? '#FBBF24' : '#FB7185') : '#64748B',
    gaugeLvl: reg ? `L${reg.recommended_exposure_level}` : '--',
  };

  // Card 02: Urgent Exit Desk Alert OR Next Major Macro Event
  let c2;
  if (urgentExits.length) {
    const u = urgentExits[0];
    c2 = {
      idx: '02',
      tag: tr(`持倉動作 (${urgentExits.length})`, `EXIT ALERT (${urgentExits.length})`),
      tagCls: 'badge-red',
      tone: 'tone-alert',
      headline: `${u.sym} ${u.r != null ? `${u.r >= 0 ? '+' : ''}${u.r.toFixed(1)}R` : ''}`,
      metric: u.label,
      cta: tr('前往 Exit Desk →', 'Open Exit Desk →'),
      action: "switchTab('journal')",
    };
  } else if (cal.next_high_event) {
    const ev = cal.next_high_event;
    const isHot = cal.risk_flag === 'IMMINENT';
    const isWarn = cal.risk_flag === 'CAUTION';
    const eta = ev.hours_away <= 0
      ? tr('剛公布', 'Just Released')
      : (ev.hours_away < 48 ? tr(`${Math.round(ev.hours_away)} 小時後`, `in ${Math.round(ev.hours_away)}h`) : tr(`${ev.days_away.toFixed(1)} 天後`, `in ${ev.days_away.toFixed(1)}d`));
    c2 = {
      idx: '02',
      tag: tr('重磅宏觀日曆', 'MACRO EVENT'),
      tagCls: isHot ? 'badge-red' : (isWarn ? 'badge-amber' : 'badge-blue'),
      tone: isHot ? 'tone-alert' : (isWarn ? 'tone-caution' : ''),
      headline: `${ev.code} · ${eta}`,
      metric: `${ev.datetime_hkt}${ev.overnight_hkt ? tr(' (凌晨)', ' (Overnight)') : ''}`,
      cta: tr('查看完整日曆 →', 'Full Calendar →'),
      action: "switchTab('macro')",
    };
  } else {
    c2 = {
      idx: '02',
      tag: tr('宏觀事件風險', 'MACRO RISK'),
      tagCls: 'badge-green',
      tone: '',
      headline: tr('近 72h 無雷區', 'Clear Next 72h'),
      metric: tr('無 FOMC / CPI / NFP 干擾', 'No FOMC / CPI / NFP ahead'),
      cta: tr('查看宏觀台 →', 'Macro Desk →'),
      action: "switchTab('macro')",
    };
  }

  // Pick #1 and #2 distinct top opportunities for Cards 03 & 04
  const picks = bo.top_picks || [];
  const p1 = picks[0] || null;
  let p2 = picks.find(p => p1 && p.symbol !== p1.symbol && p.engine_type !== p1.engine_type) || picks[1] || null;
  if (!p2 && (bo.rs_early_leaders || []).length) p2 = bo.rs_early_leaders[0];

  const makePickCard = (idx, label, item) => {
    if (!item) {
      return {
        idx, tag: label, tagCls: 'badge-neutral', tone: '',
        headline: tr('目前空倉觀望', 'Standing Aside'), metric: tr('暫無符合風控條件之標的', 'No setups meet strict risk criteria'), cta: tr('檢視掃描池 →', 'Inspect Scanner →'), action: "switchTab('vcp')",
      };
    }
    const isScTp = item.target_1_5r != null;
    const tpLbl = isScTp ? '1.5R' : '2R';
    const tpVal = isScTp ? Number(item.target_1_5r) : Number(item.target_2r);
    return {
      idx,
      tag: `${label} · ${item.broker || 'IBKR'}`,
      tagCls: item.engine_type === 'ETF_DEEMER' ? 'badge-blue' : (item.engine_type === 'VCP_SWING' ? 'badge-green' : 'badge-amber'),
      tone: '',
      headline: `${item.symbol} · $${Number(quotedPrice(item.symbol, item.price || item.entry_price)).toFixed(2)}`,
      metric: `${tr('進', 'In')} $${Number(item.entry_price).toFixed(2)} · ${tr('損', 'Stop')} -${Number(item.stop_dist_pct).toFixed(1)}% · ${tpLbl} $${tpVal.toFixed(2)}`,
      cta: tr('開啟 K 線圖 →', 'Open Live Chart →'),
      action: `openLiveChart('${item.symbol}')`,
    };
  };
  const c3 = makePickCard('03', tr('首選機會 #1', 'TOP SETUP #1'), p1);
  const c4 = makePickCard('04', p2 && p2.engine_type !== (p1 && p1.engine_type) ? tr('跨引擎機會 #2', 'CROSS-ENGINE #2') : tr('強勢機會 #2', 'TOP SETUP #2'), p2);

  // Card 05: Top Sector Rotation + Trap Shield
  const topSecs = ((STATE.etf_scan && STATE.etf_scan.top_sectors) || []).slice(0, 3).map(s => s.symbol);
  const trapsCnt = (bo.avoid_traps || []).length;
  const rsCnt = (bo.rs_early_leaders || []).length;
  const c5 = {
    idx: '05',
    tag: tr('資金輪動與避雷', 'ROTATION & SHIELD'),
    tagCls: 'badge-green',
    tone: 'tone-putty',
    headline: topSecs.length ? topSecs.join(' · ') : tr('板塊掃描中', 'Scanning Sectors'),
    metric: tr(`已濾除 ${trapsCnt} 檔避雷 · ${rsCnt} 檔 RS 先行創高`, `Filtered ${trapsCnt} traps · ${rsCnt} RS Early Highs`),
    cta: tr('看 RRG 輪動圖 →', 'Open RRG Radar →'),
    action: "switchTab('deemer')",
  };

  box.innerHTML = [c1, c2, c3, c4, c5].map(c => {
    const miniGauge = c.gaugeScore != null ? (() => {
      const circ = 2 * Math.PI * 15;
      const fill = Math.max(0, Math.min(100, c.gaugeScore)) / 100 * circ;
      return `<svg width="38" height="38" viewBox="0 0 38 38" style="flex-shrink:0"><circle cx="19" cy="19" r="15" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="3.5"/><circle cx="19" cy="19" r="15" fill="none" stroke="${c.gaugeColor}" stroke-width="3.5" stroke-dasharray="${fill.toFixed(1)} ${circ.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 19 19)"/><text x="19" y="22.5" text-anchor="middle" fill="#F3F5FA" font-family="JetBrains Mono,monospace" font-size="9.5" font-weight="700">${c.gaugeLvl}</text></svg>`;
    })() : '';
    return `
      <div class="top5-card ${c.tone}" onclick="${c.action}" role="button" tabindex="0">
        <div class="top5-top">
          <span class="top5-idx">${c.idx}</span>
          <span class="badge ${c.tagCls}">${c.tag}</span>
        </div>
        <div class="top5-headline-row">
          <div class="top5-headline">${c.headline}</div>
          ${miniGauge}
        </div>
        <div class="top5-metric">${c.metric}</div>
        <div class="top5-cta">${c.cta}</div>
      </div>
    `;
  }).join('');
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
  const rawTitle = loc((pos.title || tr('每小時買入機會推薦', 'Hourly Buy Opportunities')).replace(/^[🔴🟡🟢🎯⚠️\s]+/u, ''));
  const dotCls = pos.light === 'GREEN' ? 'green' : pos.light === 'YELLOW' ? 'amber' : 'red';
  document.getElementById('op-posture-title').innerHTML = `<span class="posture-dot ${dotCls}" aria-hidden="true"></span>${rawTitle}`;
  document.getElementById('op-posture-summary').textContent = loc(pos.summary || '');
  const cBadge = document.getElementById('op-count-badge');
  cBadge.textContent = tr(
    `已掃 ${cnt.stocks_scanned || 0} 股 + 76 ETF ｜ 推薦 ${cnt.total_buy_ideas || 0} ｜ 避雷 ${cnt.avoid_traps || 0}`,
    `SCANNED ${cnt.stocks_scanned || 0} STOCKS + 76 ETFs | IDEAS ${cnt.total_buy_ideas || 0} | TRAPS ${cnt.avoid_traps || 0}`
  );
  cBadge.className = `badge ${pos.light === 'GREEN' ? 'badge-green' : pos.light === 'YELLOW' ? 'badge-amber' : 'badge-red'}`;

  const topTot = (bo.top_picks || []).length;
  document.getElementById('cnt-top').textContent = topTot > 5 ? `(5/${topTot})` : `(${topTot})`;
  document.getElementById('cnt-vcp').textContent = `(${(bo.vcp_buys || []).length})`;
  document.getElementById('cnt-etf').textContent = `(${(bo.etf_buys || []).length})`;
  document.getElementById('cnt-sc').textContent = `(${(bo.smallcap_buys || []).length})`;
  const rsEl = document.getElementById('cnt-rs');
  if (rsEl) rsEl.textContent = `(${(bo.rs_early_leaders || []).length})`;
  document.getElementById('cnt-avoid').textContent = `(${(bo.avoid_traps || []).length})`;
  if (bo.disclaimer) document.getElementById('op-disclaimer').textContent = loc(bo.disclaimer);

  const cfg = STATE.config || defaultCloudConfig();
  const effLv = (STATE.risk_status && STATE.risk_status.core_swing) ? STATE.risk_status.core_swing.effective_exposure_level : (pos.recommended_exposure_level ?? 2);
  document.getElementById('op-sizing-note').textContent = tr(
    `股數已依你的資金 (${fmtUsd(cfg.account.total_equity_usd)} · Level ${effLv}) 即時換算`,
    `Shares auto-sized to your equity (${fmtUsd(cfg.account.total_equity_usd)} · Level ${effLv})`
  );

  const showMoreWrap = document.getElementById('op-show-more-wrap');
  const showMoreBtn = document.getElementById('op-show-more-btn');

  if (STATE.opFilter === 'AVOID') {
    const traps = bo.avoid_traps || [];
    const limit = STATE.opShowAll ? traps.length : 6;
    const shownTraps = traps.slice(0, limit);
    if (showMoreWrap && showMoreBtn) {
      if (traps.length > 6) {
        showMoreWrap.classList.remove('hidden');
        showMoreBtn.textContent = STATE.opShowAll ? tr('收合清單 ↑', 'Collapse ↑') : tr(`顯示全部避雷（${traps.length} 檔）↓`, `Show All Traps (${traps.length}) ↓`);
      } else {
        showMoreWrap.classList.add('hidden');
      }
    }
    grid.innerHTML = shownTraps.map(t => `
      <div class="op-card trap slim">
        <div class="op-top">
          <div>
            <span class="op-sym">${t.symbol}</span>
            <span class="badge badge-neutral" style="margin-left:6px">${t.source}</span>
          </div>
          <span class="badge badge-red">${loc(t.trap_type)}</span>
        </div>
        <div class="small-note" style="color:#fca5a5">${loc(t.reason)}</div>
        <div class="op-footer">
          <span class="muted">${tr('參考價', 'Ref Price')} $${Number(quotedPrice(t.symbol, t.price || 0)).toFixed(2)}</span>
          <button class="btn btn-sm btn-outline" onclick="openLiveChart('${t.symbol}')">CHART</button>
        </div>
      </div>
    `).join('') || `<div class="muted" style="padding:12px">${tr('目前無高風險避雷標的。', 'No high-risk traps flagged.')}</div>`;
    return;
  }

  let items = bo.top_picks || [];
  if (STATE.opFilter === 'VCP') items = bo.vcp_buys || [];
  else if (STATE.opFilter === 'ETF') items = bo.etf_buys || [];
  else if (STATE.opFilter === 'SC') items = bo.smallcap_buys || [];
  else if (STATE.opFilter === 'RS_EARLY') items = bo.rs_early_leaders || [];

  if (!items.length) {
    if (showMoreWrap) showMoreWrap.classList.add('hidden');
    grid.innerHTML = `<div class="muted" style="padding:12px">${tr('此分類目前無符合嚴格風控條件之候選標的（寧缺勿濫）。', 'No candidates meet strict risk criteria in this filter.')}</div>`;
    return;
  }

  // Default to Top 5 on TOP tab (6 on category tabs) to eliminate visual walls
  const defaultCap = STATE.opFilter === 'TOP' ? 5 : 6;
  const shown = STATE.opShowAll ? items : items.slice(0, defaultCap);
  if (showMoreWrap && showMoreBtn) {
    if (items.length > defaultCap) {
      showMoreWrap.classList.remove('hidden');
      showMoreBtn.textContent = STATE.opShowAll
        ? tr('只看精選前 5 ↑', 'Show Top 5 Only ↑')
        : tr(`展開其餘 ${items.length - defaultCap} 檔（共 ${items.length} 檔）↓`, `Show Remaining ${items.length - defaultCap} (Total ${items.length}) ↓`);
    } else {
      showMoreWrap.classList.add('hidden');
    }
  }

  grid.innerHTML = shown.map((p, idx) => {
    const lq = STATE.liveQuotes[p.symbol];
    const dispPx = quotedPrice(p.symbol, p.price);
    const dispChg = quotedChange(p.symbol, Number(p.ret_1d || 0));
    const flashCls = lq ? (lq.dir === 'up' ? 'flash-up' : (lq.dir === 'dn' ? 'flash-dn' : '')) : '';
    const liveCrossPivot = (p.engine_type === 'VCP_SWING' && lq && lq.price >= p.entry_price && p.action_code === 'BUY_STOP_ORDER');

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
    if (p.action_code === 'RS_EARLY_LEADER') actBadge = 'badge-blue';

    const extVal = p.ext_21ema_atr;
    const extBadge = (extVal != null && !isNaN(extVal))
      ? `<span class="ext-pill ${extVal > 2.8 ? 'hot' : (extVal <= 1.5 ? 'tight' : 'ok')}">21E ${extVal >= 0 ? '+' : ''}${Number(extVal).toFixed(1)}×ATR</span>`
      : '';
    const betaBadge = (p.beta_spy != null && !isNaN(p.beta_spy))
      ? `<span class="badge badge-neutral" style="text-transform:none">β ${Number(p.beta_spy).toFixed(2)}</span>`
      : '';

    const rawAct = liveCrossPivot
      ? tr('即時突破樞紐', 'LIVE PIVOT BREAKOUT')
      : loc(String(p.action_zh || '').replace(/^[🔵⚡🎯👀🔥⏳\s]+/u, ''));
    const coreThesis = loc((p.reasons && p.reasons[0]) || p.metrics_summary || '');
    const reasonsHtml = (p.reasons || []).map(r => `<li>${loc(r)}</li>`).join('');
    const futuBadgesHtml = futuEnrichmentBadges(p);
    const futuTurnoverTxt = (p.futu_turnover_usd != null && Number(p.futu_turnover_usd) > 0)
      ? ` · ${tr('富途額', 'Futu Vol$')} ${fmtCompactUsd(p.futu_turnover_usd)}`
      : '';

    return `
      <div class="op-card slim ${cardCls}">
        <div class="op-top">
          <div>
            <div class="op-sym"><span class="op-rank-num">#${idx + 1}</span><span class="ticker-inline">${p.symbol}${starIconBtn(p.symbol)}</span></div>
            <div class="op-tags-inline">
              <span class="badge badge-neutral">${p.broker} · ${loc(p.grade)}</span>
              ${extBadge}${betaBadge}${futuBadgesHtml}
            </div>
            <div class="small-note" style="margin-top:4px">${loc(p.name || '')}</div>
          </div>
          <div style="text-align:right">
            <span class="badge ${actBadge}">${rawAct}</span>
            <div class="micro-label" style="margin-top:5px">SCORE ${p.confidence}</div>
          </div>
        </div>

        <div class="op-price-row ${flashCls}">
          <span class="op-price">$${dispPx.toFixed(2)}</span>
          <span class="${dispChg >= 0 ? 'pos' : 'neg'}">${fmtPct(dispChg)}</span>
          ${lq ? '<span class="live-pill">LIVE</span>' : ''}
        </div>

        <div class="op-levels">
          <div><span>${tr('進場', 'Entry')}</span><strong>$${Number(p.entry_price).toFixed(2)}</strong><span>${tr('上限', 'Cap')} $${Number(p.max_chase_limit).toFixed(2)}</span></div>
          <div><span>${tr('硬止損', 'Hard Stop')}</span><strong class="neg">$${Number(p.stop_price).toFixed(2)}</strong><span class="neg">-${Number(p.stop_dist_pct).toFixed(1)}%</span></div>
          ${p.target_1_5r != null
            ? `<div><span>${tr('+1.5R 減半', '+1.5R Trim')}</span><strong class="pos">$${Number(p.target_1_5r).toFixed(2)}</strong><span>2R $${Number(p.target_2r).toFixed(2)} · 3R $${Number(p.target_3r).toFixed(2)}</span></div>`
            : `<div><span>${tr('+2R 目標', '+2R Target')}</span><strong class="pos">$${Number(p.target_2r).toFixed(2)}</strong><span>+3R $${Number(p.target_3r).toFixed(2)}</span></div>`
          }
          <div><span>${tr('建議倉位', 'Size')}</span><strong>${sh} ${tr('股', 'sh')}</strong><span>${riskDollar || '1R'}</span></div>
        </div>

        <div class="op-thesis">${coreThesis}</div>

        <details class="op-details">
          <summary>${tr('展開完整理由、掛單指引與風控備註', 'Expand full thesis, order guide & risk notes')}</summary>
          <div class="op-details-body">
            <div class="small-note">${loc(p.metrics_summary || '')}${futuTurnoverTxt} · ${loc(p.horizon || '')}</div>
            <ul class="op-reasons">${reasonsHtml}</ul>
            <div class="op-hint">${loc(p.order_hint)} ${riskDollar ? tr(`（建議 ${sh} 股 · 風險 ${riskDollar}）`, `(Rec. ${sh} sh · Risk ${riskDollar})`) : ''}</div>
            <div class="small-note">${loc(p.caution || '')}</div>
          </div>
        </details>

        <div class="op-footer">
          <span class="small-note" style="margin:0">${loc(p.sector_tag || p.horizon || '')}</span>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button class="btn btn-sm btn-outline" onclick="openAlertPreset('${p.symbol}', 'above', ${Number(p.entry_price).toFixed(2)}, '${p.engine_type} Pivot')" title="${tr('設突破提醒', 'Set Pivot Alert')}">🔔</button>
            <button class="btn btn-sm btn-outline" onclick="openLiveChart('${p.symbol}')">${tr('K 線', 'Chart')}</button>
            <button class="btn btn-sm btn-solid" onclick="sendToCalc('${p.symbol}', '${p.engine_type}', ${p.entry_price}, ${p.stop_price})">${tr('算倉 →', 'Size →')}</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderScanHistory() {
  const note = document.getElementById('history-source-note');
  if (note) note.textContent = `${tr('資料源：', 'Source: ')}${loc(STATE.dataSourceLabel) || '--'}`;
  const tbody = document.getElementById('history-tbody');
  const runs = STATE.scan_history || [];
  if (!runs.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="muted">${tr('尚無歷史掃描心跳紀錄（雲端每次每小時執行後將自動累加近 72 筆）。', 'No scan heartbeat entries yet (auto-retains last 72 cloud runs).')}</td></tr>`;
    return;
  }
  const evLabel = (e) => ({
    schedule: tr('⏰ 排程掃描', '⏰ Scheduled'),
    workflow_dispatch: tr('🚀 一鍵/外部觸發', '🚀 Manual / API'),
    repository_dispatch: tr('⚡ API 排程觸發', '⚡ Dispatch'),
    push: tr('📦 部署更新', '📦 Deploy Push'),
    local_hourly_push: tr('💻 本機排程直推', '💻 Local Push'),
  }[e] || e || '--');

  tbody.innerHTML = runs.slice(0, 24).map(r => {
    const lCls = r.regime_light === 'GREEN' ? 'badge-green' : r.regime_light === 'YELLOW' ? 'badge-amber' : 'badge-red';
    const spyTxt = r.spy_price ? `$${Number(r.spy_price).toFixed(2)} (${r.spy_1d >= 0 ? '+' : ''}${Number(r.spy_1d || 0).toFixed(2)}%)` : '--';
    return `
      <tr>
        <td><strong>${fmtHktTime(r.scanned_at)}</strong></td>
        <td>${evLabel(r.event)}</td>
        <td><span class="muted">${loc(r.session || '--')}</span></td>
        <td class="${(r.spy_1d || 0) >= 0 ? 'pos' : 'neg'}">${spyTxt}</td>
        <td><span class="badge ${lCls}">${r.regime_light || '--'} ${r.regime_score ?? ''}</span></td>
        <td>${r.stocks_scanned || '--'}</td>
        <td><strong>${r.buy_ideas ?? 0}</strong> <span class="muted">(VCP ${r.vcp_buys ?? 0} / ${tr('小盤', 'SC')} ${r.smallcap_buys ?? 0})</span></td>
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
    if (badge) {
      badge.textContent = loc(reg.light_zh);
      badge.className = `badge ${reg.light === 'GREEN' ? 'badge-green' : reg.light === 'YELLOW' ? 'badge-amber' : 'badge-red'}`;
    }
    const scEl = document.getElementById('ov-regime-score');
    if (scEl) scEl.textContent = `${reg.score} / 100`;
    const gSvg = document.getElementById('ov-regime-gauge-svg');
    if (gSvg) {
      const scVal = Math.max(0, Math.min(100, Number(reg.score || 0)));
      const col = reg.light === 'GREEN' ? '#34D399' : (reg.light === 'YELLOW' ? '#FBBF24' : '#FB7185');
      const r = 27; const circ = 2 * Math.PI * r;
      const dash = (scVal / 100) * circ;
      gSvg.innerHTML = `
        <circle cx="36" cy="36" r="${r}" fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="6" />
        <circle cx="36" cy="36" r="${r}" fill="none" stroke="${col}" stroke-width="6" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 36 36)" style="filter:drop-shadow(0 0 6px ${col}88)" />
        <text x="36" y="39.5" text-anchor="middle" fill="#F3F5FA" font-family="JetBrains Mono,monospace" font-size="13" font-weight="700">L${reg.recommended_exposure_level}</text>
      `;
    }
    const guidEl = document.getElementById('ov-regime-guidance');
    if (guidEl) guidEl.textContent = loc(reg.guidance);
    const miniBox = document.getElementById('ov-macro-mini-kpis');
    if (miniBox) {
      const df = (STATE.macro_desk && STATE.macro_desk.distribution_ftd) || {};
      const spyDd = df.SPY && df.SPY.distribution_count != null ? `${df.SPY.distribution_count}${tr(' 日', 'd')}` : '--';
      const qqqDd = df.QQQ && df.QQQ.distribution_count != null ? `${df.QQQ.distribution_count}${tr(' 日', 'd')}` : '--';
      const br50 = (reg.breadth && reg.breadth.etfs_above_50sma_pct != null) ? `${reg.breadth.etfs_above_50sma_pct}%` : '--';
      miniBox.innerHTML = `
        <div><span>${tr('SPY 派發日', 'SPY D-Days')}</span><strong class="${(df.SPY && df.SPY.distribution_count >= 5) ? 'neg' : ''}">${spyDd}</strong></div>
        <div><span>${tr('QQQ 派發日', 'QQQ D-Days')}</span><strong class="${(df.QQQ && df.QQQ.distribution_count >= 5) ? 'neg' : ''}">${qqqDd}</strong></div>
        <div><span>ETF > 50MA</span><strong>${br50}</strong></div>
      `;
    }
    const sigEl = document.getElementById('ov-regime-signals');
    if (sigEl) {
      sigEl.innerHTML = Object.entries(reg.signals || {}).map(([k, v]) =>
        `<div class="${v ? 'sig-chip sig-on' : 'sig-chip sig-off'}">${v ? '✓' : '✕'} ${loc(k)}</div>`
      ).join('');
    }
  }

  const cs = STATE.risk_status && STATE.risk_status.core_swing;
  if (cs) {
    document.getElementById('ov-core-broker').textContent = cs.broker;
    document.getElementById('ov-core-equity').textContent = fmtUsd(cs.equity_usd);
    document.getElementById('ov-core-invested').textContent = tr(
      `${cs.invested_pct}% / 上限 ${cs.allowed_max_invested_pct}% (${cs.open_positions}/${cs.max_positions}檔)`,
      `${cs.invested_pct}% / Cap ${cs.allowed_max_invested_pct}% (${cs.open_positions}/${cs.max_positions} pos)`
    );
    document.getElementById('ov-core-open-risk').textContent = fmtUsd(cs.open_risk_usd);
    const mp = document.getElementById('ov-core-month-pnl');
    mp.textContent = fmtUsd(cs.monthly_realized_pnl_usd);
    mp.className = cs.monthly_realized_pnl_usd >= 0 ? 'pos' : 'neg';

    document.getElementById('ov-pe-badge').textContent = `Level ${cs.effective_exposure_level} (${cs.risk_multiplier}x)`;
    document.getElementById('ov-elder-pct').textContent = tr(
      `${cs.elder_heat_pct}% / ${cs.elder_limit_pct}% (餘 ${fmtUsd(cs.elder_remaining_usd)})`,
      `${cs.elder_heat_pct}% / ${cs.elder_limit_pct}% (${fmtUsd(cs.elder_remaining_usd)} left)`
    );
    const bar = document.getElementById('ov-elder-bar');
    bar.style.width = `${Math.min(100, (cs.elder_heat_pct / cs.elder_limit_pct) * 100)}%`;
    bar.className = `progress-fill ${cs.elder_status === 'OK' ? 'green' : cs.elder_status === 'WARNING' ? 'amber' : 'red'}`;
    document.getElementById('ov-elder-msg').textContent = loc(cs.elder_status_zh);

    const ovr = document.getElementById('ov-pe-override');
    if (cs.override_reason) { ovr.textContent = '⚠ ' + loc(cs.override_reason); ovr.classList.remove('hidden'); }
    else { ovr.classList.add('hidden'); }
  }

  const sc = STATE.risk_status && STATE.risk_status.smallcap;
  if (sc) {
    document.getElementById('ov-sc-broker').textContent = sc.broker;
    document.getElementById('ov-sc-equity').textContent = fmtUsd(sc.equity_usd);
    document.getElementById('ov-sc-pos').textContent = `${sc.open_positions} / ${sc.max_positions}`;
    document.getElementById('ov-sc-daily-r').textContent = `${tr('今', '1D')} ${sc.daily_r > 0 ? '+' : ''}${sc.daily_r}R`;
    document.getElementById('ov-sc-weekly-r').textContent = `${tr('週', '1W')} ${sc.weekly_r > 0 ? '+' : ''}${sc.weekly_r}R`;
    const smp = document.getElementById('ov-sc-month-pnl');
    smp.textContent = fmtUsd(sc.monthly_realized_pnl_usd);
    smp.className = sc.monthly_realized_pnl_usd >= 0 ? 'pos' : 'neg';
    const b = document.getElementById('ov-sc-status-badge');
    b.textContent = sc.status === 'OK' ? tr('可操作', 'ACTIVE') : tr('熔斷鎖定', 'HALTED');
    b.className = `badge ${sc.status === 'OK' ? 'badge-green' : 'badge-red'}`;
  }

  const topBox = document.getElementById('ov-top-sectors');
  const tops = (STATE.etf_scan && STATE.etf_scan.top_sectors) || [];
  if (topBox && tops.length) {
    topBox.innerHTML = tops.map((r, idx) => `
      <div class="mini-item">
        <div>
          <span class="ticker-inline"><strong>#${idx + 1} ${r.symbol}</strong>${chartIconBtn(r.symbol)}</span> <span class="muted">${loc(r.name)}</span>
          <div class="small-note">SCTR ${r.sctr_score} | ${tr('下跌日超額RS', 'Down-Day RS')} ${fmtPct(r.down_day_rs)} ${r.rs_new_high ? (isEn() ? '| ★ RS 60D High' : '| ★ RS近60高') : ''}</div>
        </div>
        <div style="text-align:right">
          <span class="badge badge-green">Deemer ${r.deemer_score}</span>
          <div class="${r.ret_20d >= 0 ? 'pos' : 'neg'}" style="font-size:12px;margin-top:3px">20D ${fmtPct(r.ret_20d)}</div>
        </div>
      </div>
    `).join('');
  }
}

function renderChecklist() {
  const key = 'daily_checklist_' + new Date().toISOString().slice(0, 10);
  const saved = JSON.parse(localStorage.getItem(key) || '{}');
  const items = isEn() ? DAILY_CHECKLIST_ITEMS_EN : DAILY_CHECKLIST_ITEMS;
  const doneCnt = items.filter((_, i) => !!saved[i]).length;
  const tag = document.getElementById('checklist-progress-tag');
  if (tag) tag.textContent = `DAILY 5 STEPS · ${doneCnt}/${items.length} DONE`;
  document.getElementById('daily-checklist').innerHTML = items.map((txt, i) => `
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
    tbody.innerHTML = `<tr><td colspan="16" class="muted">${tr('尚未取得 ETF 掃描數據。', 'No ETF scan data yet.')}</td></tr>`;
    return;
  }
  document.getElementById('etf-asof').textContent = `${tr('資料日期：', 'As of: ')}${scan.data_as_of || '--'} (${(scan.mode || '').toUpperCase()})`;

  ddBox.innerHTML = (scan.down_day_leaders || []).map(r => `
    <div class="dd-chip" style="cursor:pointer" onclick="openLiveChart('${r.symbol}')">
      <strong>${r.symbol} <span class="${r.down_day_rs >= 0 ? 'pos' : 'neg'}">${fmtPct(r.down_day_rs)}</span></strong>
      <span>${loc(r.name)} (Deemer ${r.deemer_score})</span>
    </div>
  `).join('');

  const cat = document.getElementById('etf-cat-filter').value;
  const q = (document.getElementById('etf-search').value || '').trim().toLowerCase();
  const rows = scan.rankings.filter(r => {
    if (cat === 'ALL' && r.tactical) return false;
    if (cat !== 'ALL' && r.category !== cat) return false;
    if (q && !(r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || loc(r.name).toLowerCase().includes(q))) return false;
    return true;
  });

  tbody.innerHTML = rows.map((r, i) => `
    <tr>
      <td>${i + 1}</td>
      <td><span class="ticker-inline"><strong>${r.symbol}</strong>${chartIconBtn(r.symbol)}${starIconBtn(r.symbol)}</span></td>
      <td>${loc(r.name)}</td>
      <td><span class="muted">${r.category}</span></td>
      <td>$${Number(quotedPrice(r.symbol, r.price)).toFixed(2)}${STATE.liveQuotes[r.symbol] ? ' <span class="live-pill">LIVE</span>' : ''}</td>
      <td><strong>${r.deemer_score}</strong></td>
      <td>${r.sctr_score}</td>
      <td class="${quotedChange(r.symbol, r.ret_1d) >= 0 ? 'pos' : 'neg'}">${fmtPct(quotedChange(r.symbol, r.ret_1d))}</td>
      <td class="${r.ret_20d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_20d)}</td>
      <td class="${r.ret_40d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_40d)}</td>
      <td class="${r.ret_80d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_80d)}</td>
      <td class="${r.ret_120d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.ret_120d)}</td>
      <td class="${r.down_day_rs >= 0 ? 'pos' : 'neg'}">${fmtPct(r.down_day_rs)}</td>
      <td>${r.rs_new_high ? `<span class="badge badge-green">${tr('新高', 'HIGH')}</span>` : '<span class="muted">-</span>'}</td>
      <td>${r.dual_momentum ? '<span class="badge badge-blue">PASS</span>' : '<span class="muted">-</span>'}</td>
      <td>${loc(r.trend_state)}</td>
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
    tbody.innerHTML = `<tr><td colspan="14" class="muted">${tr('尚未取得 Minervini VCP 掃描數據。', 'No Minervini VCP scan data yet.')}</td></tr>`;
    return;
  }
  const disc = scan.dynamic_discovered ? tr(`（含動態發現 +${scan.dynamic_discovered}）`, ` (+${scan.dynamic_discovered} dynamic)`) : '';
  document.getElementById('vcp-summary-text').textContent = tr(
    `掃描 ${scan.total_scanned} 檔${disc} → Stage-2 通過 ${scan.stage2_passed} 檔 → 貼近樞紐/突破 ${scan.actionable_count} 檔`,
    `Scanned ${scan.total_scanned}${disc} → ${scan.stage2_passed} Stage-2 → ${scan.actionable_count} Actionable`
  );

  const f = STATE.vcpFilter;
  const list = scan.candidates.filter(c => {
    if (f === 'ACTIONABLE') return c.setup_status.startsWith('NEAR_PIVOT') || c.setup_status.startsWith('BREAKING_OUT');
    if (f === 'SECTOR') return c.sector_aligned;
    if (f === 'RS_EARLY') return !!(c.rs_new_high_before_price || c.rs_line_60d_high);
    if (f === 'TIGHT8') return c.stop_within_8pct && c.vol_dryup_ratio <= 0.85;
    return true;
  });

  tbody.innerHTML = list.map(c => {
    const lq = STATE.liveQuotes[c.symbol];
    const px = quotedPrice(c.symbol, c.price);
    const chg = quotedChange(c.symbol, Number(c.ret_1d || 0));
    const distPiv = c.pivot_buy > 0 ? ((px / c.pivot_buy) - 1) * 100 : c.dist_to_pivot_pct;
    const gCls = c.grade.startsWith('A+') ? 'badge-green' : c.grade.startsWith('A') ? 'badge-blue' : c.grade.startsWith('B') ? 'badge-amber' : 'badge-neutral';
    const stopCls = c.stop_dist_pct <= 5 ? 'pos' : c.stop_dist_pct <= 8 ? '' : 'neg';
    const alignLabel = c.sector_aligned
      ? (c.aligned_via && c.aligned_via !== c.sector_etf ? `<span class="badge badge-green">★${c.aligned_via}</span>` : `<span class="badge badge-green">${tr('★強勢', '★TOP')}</span>`)
      : '';
    const earnTag = c.earnings_warning ? `<div class="small-note" style="color:#FB7185">⏰ ${tr(`${c.days_to_earnings}天後財報`, `Earnings in ${c.days_to_earnings}d`)}</div>` : '';
    const rsEarlyTag = c.rs_new_high_before_price
      ? `<div style="margin-top:2px"><span class="badge badge-blue">${tr('RS先行創高', 'RS Early High')}</span></div>`
      : (c.rs_line_60d_high ? '<div style="margin-top:2px"><span class="badge badge-neutral">RS 60H</span></div>' : '');
    const extV = c.ext_21ema_atr;
    const extTag = (extV != null && !isNaN(extV))
      ? `<div style="margin-top:2px"><span class="ext-pill ${extV > 3.0 ? 'hot' : (extV <= 1.5 ? 'tight' : 'ok')}">21E ${extV >= 0 ? '+' : ''}${Number(extV).toFixed(1)}ATR</span></div>`
      : '';
    const pRvol = c.projected_rvol != null ? c.projected_rvol : c.today_rvol;

    return `
      <tr>
        <td><span class="ticker-inline"><strong>${c.symbol}</strong>${chartIconBtn(c.symbol)}${starIconBtn(c.symbol)}</span><div class="small-note">${loc(c.theme || '')}</div>${earnTag}</td>
        <td><span class="badge ${gCls}">${loc(c.grade)}</span></td>
        <td><strong>${c.vcp_score}</strong></td>
        <td>${c.rs_rank}${rsEarlyTag}</td>
        <td>${c.template_score}</td>
        <td>${c.sector_etf} ${alignLabel}</td>
        <td>$${px.toFixed(2)} ${lq ? '<span class="live-pill">LIVE</span>' : ''}<div class="${chg >= 0 ? 'pos' : 'neg'}" style="font-size:11px">${fmtPct(chg)}</div>${extTag}</td>
        <td>${loc(c.setup_status)}</td>
        <td>${c.contractions}</td>
        <td><span class="${c.vol_dryup_ratio <= 0.70 ? 'pos' : ''}">${c.vol_dryup_ratio}x</span> <span class="muted">/ ${pRvol}x</span></td>
        <td><strong>$${c.pivot_buy.toFixed(2)}</strong> <span class="muted">(${fmtPct(distPiv)})</span></td>
        <td class="${stopCls}">$${c.suggested_stop.toFixed(2)} (${c.stop_dist_pct}%)</td>
        <td>$${c.target_2r} / $${c.target_3r}</td>
        <td>
          <button class="btn btn-sm btn-primary" onclick="sendToCalc('${c.symbol}', 'VCP_SWING', ${c.pivot_buy}, ${c.suggested_stop})">${tr('算倉', 'Size')}</button>
        </td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="14" class="muted">${tr('此篩選條件下無候選標的。', 'No candidates match this filter.')}</td></tr>`;
}

function freshKindLabel(kind) {
  const map = {
    news: tr('新聞', 'News'),
    premarket: tr('盤前', 'Pre-market'),
    afterhours: tr('盤後', 'After-hours'),
    overnight: tr('隔夜', 'Overnight'),
    x: tr('X討論', 'X discussion'),
  };
  return map[kind] || kind || '';
}

function setCatalystTab(name, isSmallCapPane = false) {
  if (isSmallCapPane) STATE.scCatalystTab = name;
  else STATE.catalystTab = name;
  renderFreshScans();
}

function toggleOvernightMin2() {
  const cur = getEffectiveOvernightMin2(STATE.smallcap_scan && STATE.smallcap_scan.fresh_scans);
  STATE.overnightMin2 = !cur;
  renderFreshScans();
}

function getEffectiveOvernightMin2(fresh) {
  if (STATE.overnightMin2 !== null) return !!STATE.overnightMin2;
  const items = (fresh && fresh.overnight && Array.isArray(fresh.overnight.items)) ? fresh.overnight.items : [];
  const ge2 = items.filter(it => Number(it.overnight_price ?? it.price ?? 0) >= 2).length;
  return ge2 >= 3;
}

function _preferredFreshTabOrder() {
  const code = computeUsMarketSession().code;
  if (code === 'OVERNIGHT') return ['overnight', 'premarket', 'afterhours', 'news', 'x_discussion'];
  if (code === 'PRE') return ['premarket', 'overnight', 'afterhours', 'news', 'x_discussion'];
  if (code === 'POST') return ['afterhours', 'news', 'premarket', 'overnight', 'x_discussion'];
  return ['overnight', 'premarket', 'afterhours', 'news', 'x_discussion'];
}

function renderFreshScanBlock(block, emptyText, maxRows = 6, applyMin2 = false) {
  if (!block) {
    return `<div class="fresh-unavailable">${tr('無法取得：', 'Unavailable: ')}${emptyText}</div>`;
  }
  const rawItems = block.items || [];
  if (!rawItems.length) {
    return `<p class="small-note">${tr(block.note_zh || emptyText, block.note_en || emptyText)}</p>`;
  }
  const items = (block.kind === 'overnight' && applyMin2)
    ? rawItems.filter(it => Number(it.overnight_price ?? it.price ?? 0) >= 2)
    : rawItems;
  if (!items.length) {
    return `<p class="small-note">${tr('目前無股價 ≥ $2 的隔夜標的，可點上方「≥ $2 主力」切換顯示全部。', 'No overnight movers ≥ $2 right now — toggle "≥ $2 Filter" above to view all.')}</p>`;
  }
  const picked = [];
  const seenPrimary = new Set();
  for (const item of items) {
    const primary = item.symbol || ((item.tickers || [])[0]) || item.title;
    if (block.kind === 'news' && primary && seenPrimary.has(primary) && picked.length < maxRows) continue;
    if (primary) seenPrimary.add(primary);
    picked.push(item);
    if (picked.length >= maxRows) break;
  }
  const rows = picked.map(item => {
    const tickers = item.symbol ? [item.symbol] : (item.tickers || []);
    const primarySym = tickers[0] || '';
    const tickerHtml = tickers.length
      ? (primarySym
        ? `<span class="ticker-inline"><strong>${tickers.slice(0, 2).join(', ')}</strong>${tickers.length > 2 ? tr(' 等', ' +') : ''}${chartIconBtn(primarySym)}${starIconBtn(primarySym)}</span>`
        : tickers.slice(0, 3).join(', '))
      : '--';
    const time = item.time_label || item.published || item.scanned_at || '--';
    const source = item.publisher || item.source || block.source || '--';
    const headline = item.title || item.name || item.company || item.text || item.snippet || '';
    const itemKind = item.kind || block.kind;
    const rawPx = itemKind === 'overnight' && item.overnight_price != null ? item.overnight_price : item.price;
    const rawChg = itemKind === 'overnight' && item.overnight_change_ratio != null ? item.overnight_change_ratio : item.change_pct;
    const liveMove = primarySym ? quotedSessionPrice(primarySym, itemKind, rawPx, rawChg) : { price: rawPx, change_pct: rawChg, live: false };
    const showPx = liveMove.price != null ? liveMove.price : rawPx;
    const showChg = liveMove.change_pct != null ? liveMove.change_pct : rawChg;
    const chgCls = showChg != null ? (Number(showChg) >= 0 ? 'pos' : 'neg') : '';
    const move = (showChg != null && showPx != null)
      ? `<strong>$${Number(showPx || 0).toFixed(2)}</strong> <span class="${chgCls}">(${fmtPct(showChg)})</span>${liveMove.live ? ' <span class="live-pill">LIVE</span>' : ''}`
      : '';
    const rawVol = itemKind === 'overnight' ? (item.overnight_volume != null ? item.overnight_volume : item.volume) : item.volume;
    const rawTurn = itemKind === 'overnight' ? (item.overnight_turnover != null ? item.overnight_turnover : item.turnover) : item.turnover;
    const turnTxt = (itemKind === 'overnight' && rawTurn != null && Number(rawTurn) > 0)
      ? `<span class="muted">${tr('額', 'Val')} ${fmtCompactUsd(rawTurn)}</span>`
      : '';
    const volTxt = (itemKind === 'overnight' && rawVol != null && !isNaN(Number(rawVol)))
      ? `<span class="muted">${tr('量', 'Vol')} ${Number(rawVol).toLocaleString('en-US')}</span>`
      : '';
    const detail = [move, turnTxt, volTxt, headline].filter(Boolean).join(' · ');
    const link = item.link ? ` <a href="${item.link}" target="_blank" rel="noopener">${tr('原文 ↗', 'Link ↗')}</a>` : '';
    return `<tr>
      <td class="fresh-ticker" data-label="${tr('代號', 'Ticker')}">${tickerHtml}</td>
      <td data-label="${tr('行情或標題', 'Move / Headline')}">${detail}${link}</td>
      <td data-label="${tr('來源', 'Source')}"><span class="muted">${source}</span></td>
      <td data-label="${tr('時間', 'Time')}"><span class="muted">${time}</span></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="fresh-scan-table">
    <thead><tr>
      <th>${tr('代號', 'Ticker')}</th>
      <th>${tr('行情或標題', 'Move / Headline')}</th>
      <th>${tr('來源', 'Source')}</th>
      <th>${tr('時間', 'Time')}</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function freshSectionHasData(block) {
  return !!(block && Array.isArray(block.items) && block.items.length);
}

function visibleFreshScanSections(fresh) {
  const order = _preferredFreshTabOrder();
  const base = (fresh && Array.isArray(fresh.display_sections) && fresh.display_sections.length)
    ? fresh.display_sections.filter(name => freshSectionHasData(fresh[name]))
    : ['news', 'premarket', 'afterhours', 'overnight', 'x_discussion'].filter(name => freshSectionHasData(fresh && fresh[name]));
  return order.filter(name => base.includes(name));
}

function _buildFreshTabbedCard(fresh, scan, opts) {
  const { isSmallCapPane, maxRows } = opts;
  const visible = visibleFreshScanSections(fresh);
  if (!visible.length) {
    return `<div class="sheet sheet-paper"><p class="small-note">${tr('目前沒有可顯示的盤別催化資料。', 'No fresh session catalyst rows available right now.')}</p></div>`;
  }
  const tabLabels = {
    overnight: tr('隔夜', 'Overnight'),
    premarket: tr('盤前', 'Pre-Mkt'),
    afterhours: tr('盤後', 'After-Hrs'),
    news: tr('24h 新聞', '24h News'),
    x_discussion: tr('X討論', 'X Posts'),
  };
  let activeTab = isSmallCapPane ? STATE.scCatalystTab : STATE.catalystTab;
  const allowedTabs = isSmallCapPane ? [...visible, 'all'] : visible;
  if (!activeTab || !allowedTabs.includes(activeTab)) {
    activeTab = visible[0];
  }

  const min2On = getEffectiveOvernightMin2(fresh);
  const ovItems = (fresh.overnight && fresh.overnight.items) || [];
  const ovGe2Cnt = ovItems.filter(it => Number(it.overnight_price ?? it.price ?? 0) >= 2).length;
  const showMin2Toggle = (activeTab === 'overnight' || activeTab === 'all') && ovItems.length > 0;

  const tabsHtml = visible.map(name => {
    const cnt = ((fresh[name] && fresh[name].items) || []).length;
    return `<button class="cat-tab-btn ${activeTab === name ? 'active' : ''}" data-cat-tab="${name}" onclick="setCatalystTab('${name}', ${isSmallCapPane})">
      <span>${tabLabels[name] || name}</span><span class="cat-tab-cnt">${cnt}</span>
    </button>`;
  }).join('') + (isSmallCapPane && visible.length > 1
    ? `<button class="cat-tab-btn ${activeTab === 'all' ? 'active' : ''}" data-cat-tab="all" onclick="setCatalystTab('all', true)"><span>${tr('全部展開', 'Show All')}</span></button>`
    : '');

  const min2Html = showMin2Toggle
    ? `<button class="cat-filter-pill ${min2On ? 'active' : ''}" onclick="toggleOvernightMin2()" title="${tr('過濾掉股價低於 $2 的仙股雜訊', 'Filter out sub-$2 penny stock noise')}">${min2On ? '✓ ' : ''}${tr(`≥ $2 主力 (${ovGe2Cnt}/${ovItems.length})`, `≥ $2 Only (${ovGe2Cnt}/${ovItems.length})`)}</button>`
    : '';

  let bodyHtml = '';
  if (activeTab === 'all') {
    bodyHtml = visible.map(name => `
      <div class="fresh-scan-block">
        <h3>${tabLabels[name] || name} (${((fresh[name] && fresh[name].items) || []).length})</h3>
        ${renderFreshScanBlock(fresh[name], '', maxRows, name === 'overnight' && min2On)}
      </div>
    `).join('');
  } else {
    bodyHtml = renderFreshScanBlock(fresh[activeTab], '', maxRows, activeTab === 'overnight' && min2On);
  }

  return `
    <div class="sheet sheet-paper">
      <div class="catalyst-head-row">
        <div class="catalyst-tabs">${tabsHtml}</div>
        <div class="catalyst-right-tools">
          ${min2Html}
          <span class="micro-label">${scan.generated_at ? fmtHktShort(scan.generated_at) + ' HKT' : '--'}</span>
        </div>
      </div>
      ${bodyHtml}
    </div>`;
}

function renderFreshScans() {
  const scan = STATE.smallcap_scan || {};
  const fresh = scan.fresh_scans || {};
  const ovEl = document.getElementById('ov-fresh-scans');
  if (ovEl) {
    ovEl.innerHTML = _buildFreshTabbedCard(fresh, scan, { isSmallCapPane: false, maxRows: 5 });
  }
  const scEl = document.getElementById('sc-fresh-scans');
  if (scEl) {
    scEl.innerHTML = _buildFreshTabbedCard(fresh, scan, { isSmallCapPane: true, maxRows: 20 });
  }
}

function renderSmallCapCards() {
  const scan = STATE.smallcap_scan;
  const box = document.getElementById('smallcap-cards');
  renderFreshScans();
  if (!scan || !scan.movers || !scan.movers.length) {
    box.innerHTML = `<div class="card"><p class="muted">${tr('目前尚無符合嚴格市值與漲幅門檻的小體量爆升候選股。', 'No small-cap movers meet strict market-cap and momentum criteria.')}</p></div>`;
    return;
  }

  box.innerHTML = scan.movers.map(m => {
    const dil = m.dilution || {};
    const dCls = dil.risk_level === 'HIGH' ? 'badge-red' : dil.risk_level === 'MEDIUM' ? 'badge-amber' : dil.risk_level === 'LOW' ? 'badge-green' : 'badge-neutral';
    const estStop = (m.day_low && m.day_low < m.price && ((m.price - m.day_low) / m.price) <= 0.1) ? m.day_low.toFixed(2) : (m.price * 0.92).toFixed(2);
    const engineChoice = (m.setup_type || '').startsWith('C2') ? 'EP_GAP' : 'SMALLCAP_INTRA';
    const filingsHtml = (dil.filings || []).slice(0, 3).map(f =>
      `<div>• [${f.form}] ${f.date} (${f.days_ago}${tr('天前', 'd ago')}) — ${f.description}</div>`
    ).join('');
    const newsHtml = (m.news || []).map(n => `<li>${n.title} <span class="muted">(${n.publisher} ${n.published || ''})</span></li>`).join('');
    const warnHtml = (m.checklist_warnings || []).map(w => `<div class="sc-warn">⚠ ${loc(w)}</div>`).join('');
    const pRvol = m.projected_rvol != null ? m.projected_rvol : m.rvol;
    const extHtml = m.ext_price ? `<span class="badge badge-blue" style="margin-left:6px">${loc(m.ext_label)} $${m.ext_price.toFixed(2)} (${fmtPct(m.ext_change_pct)})</span>` : '';

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3><span class="ticker-inline">${m.symbol}${chartIconBtn(m.symbol)}${starIconBtn(m.symbol)}</span> <span class="muted" style="font-weight:400">${m.company}</span></h3>
            <span class="badge badge-blue">${loc(m.setup_type)}</span>
          </div>
          <span class="badge ${m.readiness_score >= 70 ? 'badge-green' : m.readiness_score >= 50 ? 'badge-amber' : 'badge-red'}">${tr('備戰分', 'Score')} ${m.readiness_score}</span>
        </div>
        <div class="sc-card-meta">
          <div class="sc-price">$${Number(quotedPrice(m.symbol, m.price)).toFixed(2)} <span class="${quotedChange(m.symbol, m.change_pct) >= 0 ? 'pos' : 'neg'}">${fmtPct(quotedChange(m.symbol, m.change_pct))}</span>${STATE.liveQuotes[m.symbol] ? ' <span class="live-pill">LIVE</span>' : ''}${extHtml}</div>
          <div class="muted">RVOL: <strong>${pRvol}x</strong> | ${tr('市值', 'Mkt Cap')}: ${m.market_cap_m ? `$${m.market_cap_m}M` : 'N/A'}</div>
        </div>
        <div style="margin-bottom:8px">
          <span class="badge ${dCls}">${tr('SEC 稀釋防線：', 'SEC Dilution Shield: ')}${dil.risk_level || 'UNKNOWN'}</span>
          <div class="small-note">${loc(dil.label_zh || '')} ${dil.edgar_url ? `<a href="${dil.edgar_url}" target="_blank">${tr('查看 EDGAR ↗', 'EDGAR ↗')}</a>` : ''}</div>
          ${filingsHtml ? `<div class="small-note" style="color:#FB7185">${filingsHtml}</div>` : ''}
        </div>
        <div class="small-note"><strong>${tr('策略：', 'Plan: ')}</strong>${loc(m.setup_action)}</div>
        ${(newsHtml || filingsHtml || warnHtml) ? `
          <details class="inline-drawer" style="margin-top:8px">
            <summary>${tr(`新聞催化與 SEC 申報詳情 (${(m.news || []).length} 新聞 · ${(dil.filings || []).length} 申報)`, `Catalyst News & SEC Filings (${(m.news || []).length} news · ${(dil.filings || []).length} filings)`)}</summary>
            <div style="margin-top:8px">
              ${filingsHtml ? `<div class="small-note" style="color:#FB7185;margin-bottom:6px">${filingsHtml}</div>` : ''}
              ${newsHtml ? `<ul class="sc-news">${newsHtml}</ul>` : ''}
              ${warnHtml}
            </div>
          </details>
        ` : ''}
        <div style="margin-top:12px;display:flex;justify-content:flex-end;gap:8px">
          <button class="btn btn-sm btn-outline" onclick="openLiveChart('${m.symbol}')">${tr('K 線', 'Chart')}</button>
          <button class="btn btn-sm btn-solid" onclick="sendToCalc('${m.symbol}', '${engineChoice}', ${m.price}, ${estStop})">${tr('算倉 →', 'Size →')}</button>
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
    badge.textContent = tr('請輸入有效進場價 (> 止損價)', 'Enter valid entry (> stop)');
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
    badge.textContent = loc(res.message) || tr('試算失敗', 'Calculation failed');
    badge.className = 'badge badge-red';
    return;
  }

  STATE.lastCalc = res;
  outBox.classList.remove('hidden');
  badge.textContent = res.blocked
    ? tr('⛔ 觸發風控紅線 — 不建議下單', '⛔ RISK RULE BLOCKED — DO NOT ENTER')
    : tr(`✓ 風控通過 (${res.broker} 專桶)`, `✓ RISK PASSED (${res.broker} Bucket)`);
  badge.className = `badge ${res.blocked ? 'badge-red' : 'badge-green'}`;

  document.getElementById('out-shares').textContent = `${res.recommended_shares} ${tr('股', 'sh')}`;
  document.getElementById('out-pos').textContent = `${fmtUsd(res.position_usd)} (${res.position_pct_of_bucket}%)`;
  document.getElementById('out-risk').textContent = tr(
    `${fmtUsd(res.dollar_risk_usd)} (${res.risk_pct_of_bucket}% 桶 / ${res.risk_pct_of_total}% 總)`,
    `${fmtUsd(res.dollar_risk_usd)} (${res.risk_pct_of_bucket}% bkt / ${res.risk_pct_of_total}% tot)`
  );
  document.getElementById('out-stop-pct').textContent = `${res.stop_dist_pct}%`;

  const extraWarnings = buildPreTradeInstitutionalWarnings(payload.symbol, res);
  const allWarnings = [...(res.warnings || []), ...extraWarnings];
  document.getElementById('calc-warnings').innerHTML = allWarnings.map(w => {
    const bg = w.level === 'red' ? 'rgba(244,63,94,0.16)' : w.level === 'amber' ? 'rgba(245,158,11,0.16)' : 'rgba(168,85,247,0.18)';
    const bd = w.level === 'red' ? 'rgba(251,113,133,0.4)' : w.level === 'amber' ? 'rgba(251,191,36,0.38)' : 'rgba(196,181,253,0.38)';
    const col = w.level === 'red' ? '#FDA4AF' : w.level === 'amber' ? '#FDE68A' : '#DDD6FE';
    return `<div style="padding:8px 11px;margin:6px 0;border-radius:10px;background:${bg};border:1px solid ${bd};color:${col};font-size:12px;font-weight:500">• ${loc(w.text)}</div>`;
  }).join('');

  const tk = res.order_ticket;
  document.getElementById('out-broker-title').textContent = tr(
    `${tk.broker} 掛單範本 (${tk.symbol} × ${tk.quantity}股)`,
    `${tk.broker} Order Ticket (${tk.symbol} × ${tk.quantity} sh)`
  );
  document.getElementById('out-ticket-text').textContent = tr(
    `[進場單]   ${tk.entry_order}\n[硬止損]   ${tk.stop_order}\n[減碼止盈] ${tk.partial_tp_order}`,
    `[ENTRY]    ${tk.entry_order}\n[STOP]     ${tk.stop_order}\n[TAKE TP]  ${tk.partial_tp_order}`
  );

  document.getElementById('out-ladder-tbody').innerHTML = (res.exit_ladder || []).map(row => `
    <tr>
      <td><strong>${loc(row.stage)}</strong></td>
      <td>$${Number(row.price).toFixed(2)}</td>
      <td class="${row.pct_from_entry >= 0 ? 'pos' : 'neg'}">${fmtPct(row.pct_from_entry)}</td>
      <td>${row.shares}</td>
      <td>${loc(row.action)}</td>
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
  const globalExitAlerts = [];

  document.getElementById('open-trades-tbody').innerHTML = openTrades.map(t => {
    const openRisk = Math.max(0, (t.entry_price - t.current_stop) * t.shares);
    const isBe = t.current_stop >= t.entry_price;
    const ex = evaluateTradeExitSignals(t);
    ex.alerts.filter(a => a.urgent).forEach(a => globalExitAlerts.push(`${t.symbol}: ${a.label}`));

    const pnlCls = ex.unrlPnl >= 0 ? 'pos' : 'neg';
    const pxHtml = ex.livePx != null
      ? `<div class="small-note">${tr('現', 'Last')} $${ex.livePx.toFixed(2)}${ex.isLive ? ' <span class="live-pill">LIVE</span>' : ''}</div>`
      : `<div class="small-note muted">${tr('無最新價', 'No quote')}</div>`;
    const unrlHtml = ex.unrlR != null
      ? `<strong class="${pnlCls}">${ex.unrlR >= 0 ? '+' : ''}${ex.unrlR.toFixed(2)}R</strong><div class="small-note ${pnlCls}">${ex.unrlPnl >= 0 ? '+' : ''}${fmtUsd(ex.unrlPnl)} (${fmtPct(ex.unrlPct)})</div>`
      : '<span class="muted">--</span>';
    const trailHtml = ex.tech
      ? `<div class="small-note">21E $${ex.tech.e21.toFixed(2)} · 50M $${ex.tech.s50.toFixed(2)}</div><div class="small-note">Chandelier $${ex.chandelier.toFixed(2)}</div>`
      : '<span class="small-note muted">--</span>';
    const sigHtml = ex.alerts.length
      ? `<div class="exit-sig-stack">${ex.alerts.map(a => `<span class="badge ${a.cls}">${a.label}</span>`).join('')}</div>`
      : `<span class="badge badge-neutral">${tr('趨勢續抱', 'Hold Trend')}</span>`;

    return `
      <tr>
        <td><span class="ticker-inline"><strong>${t.symbol}</strong>${chartIconBtn(t.symbol)}</span>${ex.betaTxt ? `<div class="small-note">${ex.betaTxt}</div>` : ''}</td>
        <td><span class="badge badge-blue">${t.engine_type}</span><div class="small-note">${t.broker}</div></td>
        <td>${t.entry_date}<div class="small-note">${tr(`持有 ${ex.daysHeld} 天`, `Held ${ex.daysHeld}d`)}</div></td>
        <td><strong>${t.shares}</strong> ${tr('股', 'sh')}${pxHtml}</td>
        <td>${unrlHtml}</td>
        <td>${tr('進', 'In')} $${Number(t.entry_price).toFixed(2)}<div class="small-note ${isBe ? 'pos' : ''}">${tr('損', 'Stop')} $${Number(t.current_stop).toFixed(2)} ${isBe ? '(BE)' : ''}</div></td>
        <td>${trailHtml}</td>
        <td class="${openRisk === 0 ? 'pos' : 'neg'}">${fmtUsd(openRisk)}</td>
        <td>${sigHtml}</td>
        <td><span class="badge badge-neutral">${t.setup_grade}</span><div class="small-note">${t.notes || ''}</div></td>
        <td>
          <div style="display:flex;gap:4px;flex-wrap:wrap">
            ${!isBe ? `<button class="btn btn-sm btn-success" onclick="moveToBE(${t.id})">${tr('移至保本', 'Move BE')}</button>` : ''}
            <button class="btn btn-sm btn-primary" onclick="openCloseModal(${t.id}, '${t.symbol}', ${t.entry_price})">${tr('平倉', 'Close')}</button>
            <button class="btn btn-sm btn-danger" onclick="removeTrade(${t.id})">${tr('刪', 'Del')}</button>
          </div>
        </td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="11" class="muted">${tr('目前無未平倉持倉。', 'No open positions.')}</td></tr>`;

  // Overview top Exit Desk urgent alert banner
  const strip = document.getElementById('ov-exit-alert-strip');
  const stripTxt = document.getElementById('ov-exit-alert-text');
  if (strip && stripTxt) {
    if (globalExitAlerts.length) {
      stripTxt.innerHTML = `<strong>${tr(`EXIT DESK 持倉動作提醒（${globalExitAlerts.length}）`, `EXIT DESK ALERTS (${globalExitAlerts.length})`)}</strong>: ${globalExitAlerts.slice(0, 4).join(' | ')}`;
      strip.classList.remove('hidden');
    } else {
      strip.classList.add('hidden');
    }
  }

  renderPortfolioStressDesk(openTrades);
  renderTop5Briefing();

  document.getElementById('closed-trades-tbody').innerHTML = closedTrades.map(t => `
    <tr>
      <td><span class="ticker-inline"><strong>${t.symbol}</strong>${chartIconBtn(t.symbol)}</span></td>
      <td>${t.engine_type}</td>
      <td>${t.entry_date} → ${t.exit_date || ''}</td>
      <td>$${Number(t.entry_price).toFixed(2)} → $${Number(t.exit_price || 0).toFixed(2)}</td>
      <td>${t.shares}</td>
      <td class="${t.realized_pnl >= 0 ? 'pos' : 'neg'}">${fmtUsd(t.realized_pnl)}</td>
      <td class="${t.return_pct >= 0 ? 'pos' : 'neg'}">${fmtPct(t.return_pct)}</td>
      <td class="${t.r_multiple >= 0 ? 'pos' : 'neg'}">${t.r_multiple >= 0 ? '+' : ''}${t.r_multiple}R</td>
      <td>${t.setup_grade}</td>
      <td>${t.discipline_ok ? `<span class="badge badge-green">${tr('守紀', 'OK')}</span>` : `<span class="badge badge-red">${tr('違紀', 'VIOL')}</span>`}</td>
      <td>${t.rule_violation ? `[${t.rule_violation}] ` : ''}${t.notes || ''}</td>
      <td><button class="btn btn-sm btn-outline" onclick="removeTrade(${t.id})">✕</button></td>
    </tr>
  `).join('') || `<tr><td colspan="12" class="muted">${tr('尚無已平倉歷史交易。', 'No closed trade history yet.')}</td></tr>`;
}

function renderEquityCurve(points) {
  const svg = document.getElementById('equity-curve-svg');
  if (!points.length) {
    svg.innerHTML = `<text x="280" y="80" text-anchor="middle" fill="#64748B" font-size="12.5" font-family="Inter,Noto Sans TC,sans-serif">${tr('完成第一筆平倉後，自動繪製累積 R 資金曲線', 'Cumulative R equity curve renders after your first closed trade')}</text>`;
    return;
  }
  const vals = [0, ...points.map(p => p.cum_r)];
  const minV = Math.min(...vals, -1);
  const maxV = Math.max(...vals, 1);
  const span = Math.max(0.5, maxV - minV);
  const W = 560, H = 155, padX = 16, padT = 28, padB = 16;

  const coords = vals.map((v, i) => [
    padX + (i / Math.max(1, vals.length - 1)) * (W - 2 * padX),
    H - padB - ((v - minV) / span) * (H - padT - padB),
  ]);
  const zeroY = H - padB - ((0 - minV) / span) * (H - padT - padB);
  const pathD = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const areaD = `${pathD} L${coords[coords.length - 1][0].toFixed(1)},${zeroY.toFixed(1)} L${coords[0][0].toFixed(1)},${zeroY.toFixed(1)} Z`;
  const lastVal = vals[vals.length - 1];
  const strokeCol = lastVal >= 0 ? '#34D399' : '#FB7185';
  const lastPt = coords[coords.length - 1];

  svg.innerHTML = `
    <defs>
      <linearGradient id="eqNeonGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${strokeCol}" stop-opacity="0.34" />
        <stop offset="100%" stop-color="${strokeCol}" stop-opacity="0.02" />
      </linearGradient>
    </defs>
    <line x1="${padX}" y1="${zeroY.toFixed(1)}" x2="${W - padX}" y2="${zeroY.toFixed(1)}" stroke="rgba(148,163,184,0.3)" stroke-dasharray="4 4" stroke-width="1" />
    <path d="${areaD}" fill="url(#eqNeonGrad)" />
    <path d="${pathD}" fill="none" stroke="${strokeCol}" stroke-width="2.4" style="filter:drop-shadow(0 0 6px ${strokeCol}88)" />
    ${coords.slice(1).map((p, idx) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4" fill="${strokeCol}" stroke="#08080F" stroke-width="1.2"><title>${points[idx].symbol}: ${points[idx].r_multiple}R</title></circle>`).join('')}
    <circle cx="${lastPt[0].toFixed(1)}" cy="${lastPt[1].toFixed(1)}" r="6" fill="none" stroke="${strokeCol}" stroke-opacity="0.45" stroke-width="1.5" />
    <text x="${padX}" y="15" text-anchor="start" fill="${strokeCol}" font-family="JetBrains Mono,monospace" font-size="12" font-weight="700">${tr('累積', 'Cum.')} ${lastVal >= 0 ? '+' : ''}${lastVal.toFixed(2)}R</text>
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

// =========================================================================
// Institutional Desk Modules (Macro, RRG, Signal Audit, Correlation, Exit, Backup)
// =========================================================================

function getSymbolTech(symbol) {
  const sym = (symbol || '').trim().toUpperCase();
  const map = STATE.portfolio_technicals && STATE.portfolio_technicals.symbols;
  return (map && sym && map[sym]) ? map[sym] : null;
}

function computePearson60(symA, symB) {
  const ta = getSymbolTech(symA);
  const tb = getSymbolTech(symB);
  if (!ta || !tb || !Array.isArray(ta.r60) || !Array.isArray(tb.r60)) return null;
  const xs = [];
  const ys = [];
  const len = Math.min(ta.r60.length, tb.r60.length);
  for (let i = 0; i < len; i++) {
    const a = ta.r60[i];
    const b = tb.r60[i];
    if (a != null && b != null && !isNaN(a) && !isNaN(b)) {
      xs.push(a);
      ys.push(b);
    }
  }
  if (xs.length < 20) return null;
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0; let da = 0; let db = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    da += dx * dx;
    db += dy * dy;
  }
  const den = Math.sqrt(da * db);
  if (den <= 1e-9) return null;
  return num / den;
}

function buildPreTradeInstitutionalWarnings(rawSymbol, calcRes) {
  const out = [];
  const sym = (rawSymbol || '').trim().toUpperCase();
  if (!sym) return out;

  const tech = getSymbolTech(sym);
  const openTrades = (STATE.trades || []).filter(t => t.status === 'OPEN' && t.symbol !== sym);

  // 1. Macro Event Pre-Trade De-Risk Check
  const cal = STATE.macro_desk && STATE.macro_desk.calendar;
  if (cal && cal.risk_flag === 'IMMINENT') {
    out.push({ level: 'red', text: tr(`宏觀事件警戒：${cal.flag_zh}（24h 內易跳空穿損，建議減半或觀望）`, `Macro Event Alert: ${loc(cal.flag_zh)} (high gap risk within 24h; halve size or wait)`) });
  } else if (cal && cal.risk_flag === 'CAUTION') {
    out.push({ level: 'amber', text: tr(`宏觀事件提醒：${cal.flag_zh}，新倉宜保留安全緩衝。`, `Macro Event Caution: ${loc(cal.flag_zh)} — keep safety cushion on new positions.`) });
  }

  // 2. ATR Extension Check (anti-chase vs 21 EMA)
  if (tech && tech.ext != null) {
    if (tech.ext > 3.0) {
      out.push({ level: 'red', text: tr(`乖離過熱警示：${sym} 現價距 21EMA 已達 +${tech.ext.toFixed(1)}× ATR（> 3× 勿追高，等回踩）`, `Overextended: ${sym} is +${tech.ext.toFixed(1)}× ATR above 21EMA (>3× — do not chase)`) });
    } else if (tech.ext >= 2.2) {
      out.push({ level: 'amber', text: tr(`乖離偏高：${sym} 距 21EMA +${tech.ext.toFixed(1)}× ATR，注意短線震盪回測。`, `Extended: ${sym} is +${tech.ext.toFixed(1)}× ATR above 21EMA — watch for pullback.`) });
    }
  }

  // 3. Earnings Proximity Check
  if (tech && tech.dte != null && tech.dte >= 0 && tech.dte <= 6) {
    out.push({ level: 'red', text: tr(`財報防雷：${sym} 預計 ${tech.dte} 天後公布財報，無厚利緩衝禁賭財報跳空！`, `Earnings Shield: ${sym} reports in ${tech.dte}d — do not gamble into earnings without profit cushion!`) });
  }

  // 4. 60-Day Pearson Correlation vs Every Open Trade
  const hiCorrs = [];
  const modCorrs = [];
  for (const ot of openTrades) {
    const r = computePearson60(sym, ot.symbol);
    if (r == null) continue;
    if (r >= 0.75) hiCorrs.push(`${ot.symbol} (r=${r.toFixed(2)})`);
    else if (r >= 0.60) modCorrs.push(`${ot.symbol} (r=${r.toFixed(2)})`);
  }
  if (hiCorrs.length) {
    out.push({ level: 'red', text: tr(`高相關假分散警告：${sym} 與現有持倉 ${hiCorrs.join('、')} 近 60 日相關性 ≥ 0.75，實際等於加倍單押！`, `High Correlation Warning: ${sym} has 60D r ≥ 0.75 with ${hiCorrs.join(', ')} — doubles single-bet risk!`) });
  } else if (modCorrs.length) {
    out.push({ level: 'amber', text: tr(`中度相關提醒：${sym} 與 ${modCorrs.join('、')} 相關係數 0.60–0.74。`, `Moderate Correlation: ${sym} vs ${modCorrs.join(', ')} (r = 0.60–0.74).`) });
  }

  // 5. Sector Concentration Check (IBKR 85% bucket > 35%)
  if (tech && tech.sec && calcRes && calcRes.position_usd && ENGINE_BUCKET_MAP[calcRes.engine_type] === 'core_swing') {
    const cfg = STATE.config || defaultCloudConfig();
    const coreEq = Math.max(1, Number(cfg.account.core_swing_equity_usd || 85000));
    let existingSecUsd = 0;
    for (const ot of openTrades) {
      const otTech = getSymbolTech(ot.symbol);
      if (otTech && (otTech.grp === tech.grp || otTech.sec === tech.sec)) {
        existingSecUsd += Number(ot.entry_price) * Number(ot.shares);
      }
    }
    const newSecPct = ((existingSecUsd + Number(calcRes.position_usd)) / coreEq) * 100;
    if (existingSecUsd > 0 && newSecPct > 35) {
      out.push({ level: 'red', text: tr(`板塊集中度超標：計入 ${sym} 後 [${tech.grp || tech.sec}] 將佔主帳戶 ${newSecPct.toFixed(1)}%（上限 35%）`, `Sector Cap Exceeded: adding ${sym} lifts [${tech.grp || tech.sec}] to ${newSecPct.toFixed(1)}% of Core Bucket (cap 35%)`) });
    }
  }
  return out;
}

function evaluateTradeExitSignals(t) {
  const sym = (t.symbol || '').toUpperCase();
  const tech = getSymbolTech(sym);
  const lq = STATE.liveQuotes[sym];
  let livePx = null;
  let isLive = false;
  if (lq && lq.price > 0) {
    livePx = Number(lq.price);
    isLive = true;
  } else if (tech && tech.p > 0) {
    livePx = Number(tech.p);
  }

  const entry = Number(t.entry_price || 0);
  const initStop = Number(t.initial_stop || 0);
  const curStop = Number(t.current_stop || 0);
  const shares = Number(t.shares || 0);
  const rUnit = Math.max(0.0001, entry - initStop);
  const isBe = curStop >= entry;

  // Approximate calendar -> trading days held
  let daysHeld = 0;
  if (t.entry_date) {
    const dt = new Date(t.entry_date);
    if (!isNaN(dt.getTime())) {
      const calDays = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 86400000));
      daysHeld = Math.round(calDays * 5 / 7);
    }
  }

  let unrlPnl = 0; let unrlPct = 0; let unrlR = null;
  if (livePx != null && entry > 0) {
    unrlPnl = (livePx - entry) * shares;
    unrlPct = ((livePx / entry) - 1) * 100;
    unrlR = (livePx - entry) / rUnit;
  }

  const chandelier = tech
    ? Math.max(0, Math.max(entry, tech.h20 || livePx || entry) - 2.5 * (tech.atr || 0))
    : 0;

  const alerts = [];
  if (livePx != null && curStop > 0 && livePx <= curStop) {
    alerts.push({ label: tr('⛔ 觸及止損價', '⛔ Stop Breached'), cls: 'badge-red', urgent: true });
  }
  if (unrlR != null) {
    if (unrlR >= 3.0) {
      alerts.push({ label: tr('🏆 達 +3R 移動追蹤', '🏆 +3R Trail Runner'), cls: 'badge-green', urgent: true });
    } else if (unrlR >= 2.0) {
      alerts.push({ label: tr('💰 達 +2R → 減碼 1/3', '💰 +2R -> Trim 1/3'), cls: 'badge-green', urgent: true });
    } else if (unrlR >= 1.0 && !isBe) {
      alerts.push({ label: tr('🟢 達 +1R → 移至保本', '🟢 +1R -> Move to BE'), cls: 'badge-green', urgent: true });
    }
  }
  if (tech && livePx != null) {
    if (tech.s50 > 0 && livePx < tech.s50) {
      alerts.push({ label: tr('⚠️ 跌破 50 SMA', '⚠️ Below 50 SMA'), cls: 'badge-red', urgent: true });
    } else if (tech.e21 > 0 && livePx < tech.e21) {
      alerts.push({ label: tr('⚠️ 跌破 21 EMA', '⚠️ Below 21 EMA'), cls: 'badge-amber', urgent: true });
    }
    if (chandelier > curStop && livePx < chandelier && unrlR > 0.5) {
      alerts.push({ label: tr('📉 破 Chandelier', '📉 Below Chandelier'), cls: 'badge-amber', urgent: false });
    }
    if (tech.s50 > 0 && ((livePx / tech.s50) - 1) * 100 >= 35) {
      alerts.push({ label: tr('🔥 高潮乖離 >35%', '🔥 Climax Ext >35%'), cls: 'badge-amber', urgent: true });
    }
    if (tech.dte != null && tech.dte >= 0 && tech.dte <= 5 && unrlPct < 12) {
      alerts.push({ label: tr(`📅 ${tech.dte}日財報·緩衝不足`, `📅 Earnings ${tech.dte}d · Thin Cushion`), cls: 'badge-red', urgent: true });
    }
  }
  if (daysHeld >= 10 && unrlR != null && unrlR < 0.5) {
    alerts.push({ label: tr(`⏳ 時間止損 (${daysHeld}D)`, `⏳ Time Stop (${daysHeld}D)`), cls: 'badge-amber', urgent: false });
  }

  return {
    tech,
    livePx,
    isLive,
    daysHeld,
    unrlPnl,
    unrlPct,
    unrlR,
    chandelier,
    betaTxt: (tech && tech.beta != null) ? `β ${tech.beta.toFixed(2)}` : '',
    alerts,
  };
}

function renderPortfolioStressDesk(openTrades) {
  const betaEl = document.getElementById('st-beta-exp');
  if (!betaEl) return;
  const cfg = STATE.config || defaultCloudConfig();
  const totalEq = Math.max(1, Number(cfg.account.total_equity_usd || 100000));
  const coreEq = Math.max(1, Number(cfg.account.core_swing_equity_usd || 85000));

  if (!openTrades || !openTrades.length) {
    betaEl.textContent = '0.0%';
    betaEl.className = 'num';
    document.getElementById('st-beta-sub').textContent = tr('目前空倉 · 等效 $0 SPY', 'Flat · Eqv. $0 SPY');
    document.getElementById('st-top-sec').textContent = '--';
    document.getElementById('st-top-sec').className = 'num';
    document.getElementById('st-top-sec-sub').textContent = tr('上限 ≤ 35% 桶資金', 'Cap ≤ 35% bucket');
    document.getElementById('st-gap-spy').textContent = '$0';
    document.getElementById('st-gap-spy').className = 'num';
    document.getElementById('st-gap-spy-sub').textContent = tr('0.00% 總資金', '0.00% total equity');
    document.getElementById('st-gap-atr').textContent = '$0';
    document.getElementById('st-gap-atr').className = 'num';
    document.getElementById('st-gap-atr-sub').textContent = tr('開倉後自動估算穿損風險', 'Auto-estimated once positions open');
    document.getElementById('st-corr-alerts').innerHTML = `<span>${tr('尚無未平倉部位。開倉後此區會即時計算兩兩 60 日相關性、板塊集中度與隔夜跳空穿損金額。', 'No open positions. Once logged, pairwise 60D Pearson correlations, sector concentration, and overnight gap risk compute automatically.')}</span>`;
    return;
  }

  let betaWeightedUsd = 0;
  let gapAtrLoss = 0;
  const secBuckets = {};
  for (const t of openTrades) {
    const tech = getSymbolTech(t.symbol);
    const lq = STATE.liveQuotes[t.symbol];
    const px = (lq && lq.price > 0) ? Number(lq.price) : ((tech && tech.p > 0) ? Number(tech.p) : Number(t.entry_price));
    const sh = Number(t.shares || 0);
    const val = px * sh;
    const beta = (tech && tech.beta != null) ? Number(tech.beta) : 1.0;
    betaWeightedUsd += val * beta;

    const atr = (tech && tech.atr > 0) ? Number(tech.atr) : px * 0.035;
    const stopPx = Number(t.current_stop || t.initial_stop || px * 0.94);
    const worstGapPx = Math.min(stopPx, px - 1.5 * atr);
    gapAtrLoss += Math.max(0, (Number(t.entry_price) - worstGapPx) * sh);

    const secKey = (tech && (tech.grp || tech.sec)) ? (tech.grp || tech.sec) : t.engine_type;
    secBuckets[secKey] = (secBuckets[secKey] || 0) + val;
  }

  const betaPct = (betaWeightedUsd / totalEq) * 100;
  betaEl.textContent = `${betaPct.toFixed(1)}%`;
  betaEl.className = `num ${betaPct > 110 ? 'warn-red' : (betaPct > 80 ? 'warn-hi' : '')}`;
  document.getElementById('st-beta-sub').textContent = `${tr('等效', 'Eqv.')} ${fmtUsd(betaWeightedUsd)} SPY`;

  const sortedSec = Object.entries(secBuckets).sort((a, b) => b[1] - a[1]);
  const [topSecName, topSecVal] = sortedSec[0];
  const topSecPct = (topSecVal / coreEq) * 100;
  const secEl = document.getElementById('st-top-sec');
  secEl.textContent = `${topSecPct.toFixed(1)}%`;
  secEl.className = `num ${topSecPct > 35 ? 'warn-red' : (topSecPct > 25 ? 'warn-hi' : '')}`;
  document.getElementById('st-top-sec-sub').textContent = `${topSecName} (${fmtUsd(topSecVal)})`;

  const spyGapLoss = betaWeightedUsd * 0.03;
  const spyGapPct = (spyGapLoss / totalEq) * 100;
  const gSpyEl = document.getElementById('st-gap-spy');
  gSpyEl.textContent = `-${fmtUsd(spyGapLoss)}`;
  gSpyEl.className = `num ${spyGapPct >= 4 ? 'warn-red' : (spyGapPct >= 2 ? 'warn-hi' : '')}`;
  document.getElementById('st-gap-spy-sub').textContent = `-${spyGapPct.toFixed(2)}% ${tr('總資金', 'total equity')}`;

  const atrGapPct = (gapAtrLoss / totalEq) * 100;
  const gAtrEl = document.getElementById('st-gap-atr');
  gAtrEl.textContent = `-${fmtUsd(gapAtrLoss)}`;
  gAtrEl.className = `num ${atrGapPct >= 5 ? 'warn-red' : (atrGapPct >= 2.5 ? 'warn-hi' : '')}`;
  document.getElementById('st-gap-atr-sub').textContent = tr(`-${atrGapPct.toFixed(2)}% 總資金（相對進場價）`, `-${atrGapPct.toFixed(2)}% equity (vs entry)`);

  // Pairwise 60D correlations among distinct open tickers
  const uniqSyms = Array.from(new Set(openTrades.map(t => t.symbol)));
  const pairHtml = [];
  for (let i = 0; i < uniqSyms.length; i++) {
    for (let j = i + 1; j < uniqSyms.length; j++) {
      const r = computePearson60(uniqSyms[i], uniqSyms[j]);
      if (r == null) continue;
      if (r >= 0.75) {
        pairHtml.push(`<span class="badge badge-red">⚠ ${uniqSyms[i]}×${uniqSyms[j]} r=${r.toFixed(2)} (${tr('高相關', 'High Corr')})</span>`);
      } else if (r >= 0.55) {
        pairHtml.push(`<span class="badge badge-amber">${uniqSyms[i]}×${uniqSyms[j]} r=${r.toFixed(2)}</span>`);
      } else {
        pairHtml.push(`<span class="badge badge-green">${uniqSyms[i]}×${uniqSyms[j]} r=${r.toFixed(2)} (${tr('分散佳', 'Diversified')})</span>`);
      }
    }
  }
  const secPills = sortedSec.slice(0, 5).map(([k, v]) =>
    `<span class="badge badge-neutral">${k} ${((v / totalEq) * 100).toFixed(0)}%</span>`
  ).join('');
  document.getElementById('st-corr-alerts').innerHTML =
    secPills + (pairHtml.length ? pairHtml.join('') : `<span style="margin-left:4px">${tr('（需 ≥ 2 檔不同持倉方可顯示兩兩相關係數）', '(Requires ≥ 2 distinct positions to show pairwise correlations)')}</span>`);
}

function renderMacroDesk() {
  const mac = STATE.macro_desk;
  const ddGrid = document.getElementById('macro-dd-grid');
  const crossGrid = document.getElementById('macro-cross-grid');
  const calList = document.getElementById('macro-cal-list');
  const calFlag = document.getElementById('macro-cal-flag');
  const calAdv = document.getElementById('macro-cal-advice');
  const ddBadge = document.getElementById('macro-dd-badge');
  if (!ddGrid || !calList) return;

  if (!mac) {
    ddGrid.innerHTML = `<div class="body-muted">${tr('尚未產生宏觀台數據（下次排程掃描將自動生成）。', 'No macro desk snapshot yet (auto-generated on next scheduled scan).')}</div>`;
    if (crossGrid) crossGrid.innerHTML = '';
    calList.innerHTML = `<div class="small-note light">${tr('尚未載入宏觀事件日曆。', 'Macro calendar not loaded yet.')}</div>`;
    return;
  }

  const df = mac.distribution_ftd || {};
  const maxDd = Math.max(
    Number((df.SPY && df.SPY.distribution_count) || 0),
    Number((df.QQQ && df.QQQ.distribution_count) || 0)
  );
  if (ddBadge) {
    ddBadge.textContent = maxDd >= 5 ? tr(`O'NEIL 派發警戒 (${maxDd}D)`, `O'NEIL D-DAY ALERT (${maxDd}D)`) : `O'NEIL D-DAYS / FTD`;
    ddBadge.className = `tag ${maxDd >= 5 ? 'tag-terracotta' : (maxDd >= 3 ? 'tag-butter' : 'tag-mint')}`;
  }

  ddGrid.innerHTML = ['SPY', 'QQQ'].map(sym => {
    const d = df[sym];
    if (!d || d.error) return `<div class="dd-card"><strong>${sym}</strong> ${tr('數據不足', 'Insufficient data')}</div>`;
    const cls = d.dd_status === 'HIGH_RISK' ? 'badge-red' : (d.dd_status === 'PRESSURE' ? 'badge-amber' : 'badge-green');
    const ftdCls = d.ftd_state === 'FTD_CONFIRMED' || d.ftd_state === 'CONFIRMED_UPTREND'
      ? 'badge-green'
      : (d.ftd_state === 'RALLY_ATTEMPT' ? 'badge-amber' : 'badge-red');
    const datesTxt = (d.active_ddays || []).slice(0, 5).map(x => `${x.date.slice(5)} (${x.pct}%)`).join(' · ');
    return `
      <div class="dd-card">
        <div class="dd-card-top">
          <span class="dd-sym">${sym}</span>
          <span class="badge ${cls}">${tr('派發', 'D-Days')} ${loc(d.dd_label)}</span>
        </div>
        <div class="dd-ftd-line"><span class="badge ${ftdCls}">${loc(d.ftd_label)}</span></div>
        <div class="dd-dates">
          ${datesTxt ? `${tr('近 25 日派發：', 'Last 25D D-Days: ')}${datesTxt}` : tr('近 25 日無有效放量派發日', 'No active distribution days in past 25 sessions')}
          ${d.expired_by_5pct_rally ? tr(` · 已因 +5% 漲幅失效 ${d.expired_by_5pct_rally} 日`, ` · ${d.expired_by_5pct_rally} expired by +5% rally`) : ''}
          <div>${tr('波段低點', 'Swing Low')} $${d.swing_low} (${(d.swing_low_date || '').slice(5)}) | ${tr('距 60D 高', 'vs 60D High')} ${d.off_60d_high_pct >= 0 ? '+' : ''}${d.off_60d_high_pct}%</div>
        </div>
      </div>
    `;
  }).join('');

  if (crossGrid) {
    crossGrid.innerHTML = (mac.cross_asset || []).map(item => `
      <div class="cross-tile tone-${item.tone || 'neutral'}">
        <div class="cross-label">${loc(item.label)}</div>
        <div class="cross-val num">${item.value}</div>
        <div class="cross-sub num">${loc(item.sub)}</div>
        <div class="cross-note">${loc(item.note)}</div>
      </div>
    `).join('');
  }

  const cal = mac.calendar || {};
  if (calFlag) {
    calFlag.textContent = loc(cal.flag_zh) || 'MACRO CALENDAR';
    calFlag.className = `tag ${cal.risk_flag === 'IMMINENT' ? 'tag-terracotta' : (cal.risk_flag === 'CAUTION' ? 'tag-butter' : 'tag-mint')}`;
  }
  if (calAdv) calAdv.textContent = loc(cal.advice || '') || tr('暫無即將公布之重磅事件。', 'No upcoming major macro events.');

  const rows = (cal.upcoming || []).slice(0, 6);
  calList.innerHTML = rows.map(ev => {
    const rCls = ev.hours_away <= 24 ? 'imminent' : (ev.hours_away <= 96 && ev.impact === 'HIGH' ? 'caution' : '');
    const codeBadge = ev.impact === 'HIGH' ? 'badge-red' : 'badge-amber';
    const etaTxt = ev.hours_away <= 0
      ? tr('剛公布', 'Just Released')
      : (ev.hours_away < 48 ? tr(`${Math.round(ev.hours_away)} 小時後`, `in ${Math.round(ev.hours_away)}h`) : tr(`${ev.days_away.toFixed(1)} 天後`, `in ${ev.days_away.toFixed(1)}d`));
    return `
      <div class="cal-row ${rCls}">
        <div class="cal-left">
          <div class="cal-title">
            <span class="badge ${codeBadge}">${ev.code}</span>
            <span>${loc(ev.title)}</span>
            ${ev.overnight_hkt ? `<span class="badge badge-amber">${tr('凌晨公布', 'Overnight HKT')}</span>` : ''}
            ${ev.estimated ? `<span class="badge badge-neutral">${tr('預估日', 'Est.')}</span>` : ''}
          </div>
          <div class="cal-note">${loc(ev.note)}</div>
        </div>
        <div class="cal-right">
          <div class="cal-hkt">${ev.datetime_hkt} (${loc(ev.weekday_hkt)})</div>
          <div class="cal-eta">${etaTxt} · ${ev.time_et}</div>
        </div>
      </div>
    `;
  }).join('') || `<div class="small-note light">${tr('未來 60 日無排定事件。', 'No scheduled events in next 60 days.')}</div>`;
}

function setAuditFilter(f, btn) {
  STATE.auditFilter = f;
  document.querySelectorAll('[data-audit-filter]').forEach(b => b.classList.remove('active'));
  const target = btn || document.querySelector(`[data-audit-filter="${f}"]`);
  if (target) target.classList.add('active');
  renderSignalAudit();
}

function renderSignalAudit() {
  const led = STATE.signal_ledger;
  const kpiBox = document.getElementById('audit-engine-kpis');
  const tbody = document.getElementById('audit-tbody');
  const note = document.getElementById('audit-summary-note');
  if (!tbody || !kpiBox) return;

  if (!led || !Array.isArray(led.signals) || !led.signals.length) {
    kpiBox.innerHTML = '';
    tbody.innerHTML = `<tr><td colspan="13" class="body-muted">${tr('尚無已追蹤訊號（首次實盤掃描後將自動建立滾動驗證帳本，絕不偽造歷史紀錄）。', 'No tracked signals yet (rolling forward ledger starts on first live scan).')}</td></tr>`;
    return;
  }

  if (note) {
    note.textContent = tr(
      `已真實追蹤 ${led.total_signals} 筆訊號 · ${led.trading_days_logged} 個交易日 (${led.first_date} 起) · 每日收盤自動回填`,
      `Tracked ${led.total_signals} signals · ${led.trading_days_logged} trading days (since ${led.first_date}) · Daily close backfill`
    );
  }

  const labelMap = {
    ALL: tr('全部綜合', 'ALL ENGINES'),
    ETF_DEEMER: 'Deemer ETF',
    VCP_SWING: 'VCP Swing',
    EP_GAP: tr('C2 EP 跳空', 'C2 EP Gap'),
    SMALLCAP_INTRA: tr('C1 小盤', 'C1 Small-Cap'),
  };
  const fmtSignedR = (v, d = 2) => {
    const n = Number(v);
    return `${n >= 0 ? '+' : ''}${n.toFixed(d)}R`;
  };
  kpiBox.innerHTML = (led.by_engine || []).map(st => {
    const wrTxt = st.win_rate_t5 != null ? `${st.win_rate_t5}%` : tr('待 T+5', 'Pending T+5');
    const avg5 = st.avg_ret_t5 != null ? `${st.avg_ret_t5 >= 0 ? '+' : ''}${st.avg_ret_t5}%` : '--';
    const mfeTxt = st.avg_mfe_r != null ? `${fmtSignedR(st.avg_mfe_r, 2)} / ${fmtSignedR(st.avg_mae_r, 2)}` : tr('累積中', 'Tracking');
    return `
      <div class="audit-kpi">
        <div class="audit-kpi-head">
          <span>${labelMap[st.engine] || st.engine}</span>
          <span>${st.tracked} ${tr('筆', 'sig')}</span>
        </div>
        <div class="audit-kpi-val num">${wrTxt}</div>
        <div class="audit-kpi-sub">${tr('T+5 均報', 'T+5 Avg')} ${avg5}<br/>MFE/MAE ${mfeTxt} · 2R:${st.hit_2r} / ${tr('損', 'Stop')}:${st.hit_stop}</div>
      </div>
    `;
  }).join('');

  const f = STATE.auditFilter || 'ALL';
  const rows = led.signals.filter(s => f === 'ALL' || s.engine_type === f).slice(0, 30);
  const fmtOptPct = v => v == null ? '<span class="muted">--</span>' : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${Number(v).toFixed(1)}%</span>`;

  tbody.innerHTML = rows.map(s => {
    const outCls = s.outcome === 'TARGET_2R' ? 'badge-green' : (s.outcome === 'STOP_HIT' ? 'badge-red' : 'badge-neutral');
    const outTxt = s.outcome === 'TARGET_2R' ? tr('🎯 達 +2R', '🎯 Hit +2R') : (s.outcome === 'STOP_HIT' ? tr('⛔ 觸止損', '⛔ Stopped') : (s.outcome === 'EXPIRED_20D' ? tr('滿 20D', '20D Exp') : tr('追蹤中', 'Open')));
    const ltCls = s.regime_light === 'GREEN' ? 'badge-green' : (s.regime_light === 'YELLOW' ? 'badge-amber' : 'badge-red');
    const mfeMae = s.mfe_r != null
      ? `<span class="${Number(s.mfe_r) >= 0 ? 'pos' : 'neg'}">${fmtSignedR(s.mfe_r, 1)}</span> / <span class="${Number(s.mae_r) >= 0 ? 'pos' : 'neg'}">${fmtSignedR(s.mae_r, 1)}</span>`
      : `<span class="muted">${tr('待收盤', 'Pending')}</span>`;
    return `
      <tr>
        <td class="num">${s.market_date}</td>
        <td><span class="ticker-inline"><strong>${s.symbol}</strong>${chartIconBtn(s.symbol)}</span></td>
        <td><span class="badge badge-neutral">${s.engine_type}</span></td>
        <td><span class="badge ${ltCls}">${s.regime_light || '-'}</span></td>
        <td class="num">$${Number(s.entry_ref).toFixed(2)}</td>
        <td class="num">$${Number(s.stop_price).toFixed(2)} / <span class="pos">$${Number(s.target_2r).toFixed(2)}</span></td>
        <td class="num">T+${s.days_elapsed || 0}</td>
        <td class="num">${s.days_elapsed > 0 ? fmtOptPct(s.current_ret_pct) : `<span class="muted">${tr('基準日', 'Base Day')}</span>`}</td>
        <td class="num">${fmtOptPct(s.ret_t1)}</td>
        <td class="num">${fmtOptPct(s.ret_t5)}</td>
        <td class="num">${fmtOptPct(s.ret_t10)}</td>
        <td class="num">${mfeMae}</td>
        <td><span class="badge ${outCls}">${outTxt}</span></td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="13" class="muted">${tr('此引擎暫無紀錄。', 'No records for this engine.')}</td></tr>`;
}

function setRrgFilter(f, btn) {
  STATE.rrgFilter = f;
  document.querySelectorAll('[data-rrg-filter]').forEach(b => b.classList.remove('active'));
  const target = btn || document.querySelector(`[data-rrg-filter="${f}"]`);
  if (target) target.classList.add('active');
  renderRrgChart();
}

function renderRrgChart() {
  const svg = document.getElementById('rrg-svg');
  const qBox = document.getElementById('rrg-quad-summary');
  if (!svg) return;
  const ptsAll = (STATE.etf_scan && Array.isArray(STATE.etf_scan.rrg_points)) ? STATE.etf_scan.rrg_points : [];
  if (!ptsAll.length) {
    svg.innerHTML = '<text x="380" y="195" text-anchor="middle" fill="#64748B" font-size="13">尚未計算 RRG 輪動數據（請重新掃描 ETF）</text>';
    if (qBox) qBox.innerHTML = '';
    return;
  }

  const f = STATE.rrgFilter || 'sector';
  const pts = ptsAll.filter(p => f === 'all' || p.bucket === f);

  // Symmetric dynamic bounds around (100, 100)
  let maxDevX = 3.5;
  let maxDevY = 3.5;
  pts.forEach(p => {
    (p.trail || [[p.x, p.y]]).forEach(([tx, ty]) => {
      maxDevX = Math.max(maxDevX, Math.abs(tx - 100) + 0.9);
      maxDevY = Math.max(maxDevY, Math.abs(ty - 100) + 0.9);
    });
  });

  const W = 760; const H = 390;
  const padL = 46; const padR = 24; const padT = 22; const padB = 34;
  const pw = W - padL - padR;
  const ph = H - padT - padB;
  const cx = padL + pw / 2;
  const cy = padT + ph / 2;
  const mapX = x => cx + ((x - 100) / maxDevX) * (pw / 2);
  const mapY = y => cy - ((y - 100) / maxDevY) * (ph / 2);

  const qColors = {
    LEADING: '#34D399',
    IMPROVING: '#22D3EE',
    WEAKENING: '#FBBF24',
    LAGGING: '#FB7185',
  };

  let out = `
    <rect x="${padL}" y="${padT}" width="${pw / 2}" height="${ph / 2}" fill="rgba(34,211,238,0.06)" />
    <rect x="${cx}" y="${padT}" width="${pw / 2}" height="${ph / 2}" fill="rgba(52,211,153,0.07)" />
    <rect x="${padL}" y="${cy}" width="${pw / 2}" height="${ph / 2}" fill="rgba(251,113,133,0.06)" />
    <rect x="${cx}" y="${cy}" width="${pw / 2}" height="${ph / 2}" fill="rgba(251,191,36,0.06)" />
    <circle cx="${cx}" cy="${cy}" r="66" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="1" />
    <circle cx="${cx}" cy="${cy}" r="132" fill="none" stroke="rgba(148,163,184,0.1)" stroke-width="1" />
    <line x1="${cx}" y1="${padT}" x2="${cx}" y2="${padT + ph}" stroke="rgba(148,163,184,0.34)" stroke-dasharray="4 4" stroke-width="1.2" />
    <line x1="${padL}" y1="${cy}" x2="${padL + pw}" y2="${cy}" stroke="rgba(148,163,184,0.34)" stroke-dasharray="4 4" stroke-width="1.2" />
    <rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1" />
    <text x="${padL + 10}" y="${padT + 18}" fill="#22D3EE" font-family="JetBrains Mono,monospace" font-size="10.5" font-weight="700" letter-spacing="1">${tr('IMPROVING · 轉強佈局', 'IMPROVING · ROTATING IN')}</text>
    <text x="${padL + pw - 10}" y="${padT + 18}" text-anchor="end" fill="#34D399" font-family="JetBrains Mono,monospace" font-size="10.5" font-weight="700" letter-spacing="1">${tr('LEADING · 領漲主升', 'LEADING · OUTPERFORMING')}</text>
    <text x="${padL + 10}" y="${padT + ph - 10}" fill="#FB7185" font-family="JetBrains Mono,monospace" font-size="10.5" font-weight="700" letter-spacing="1">${tr('LAGGING · 落後弱勢', 'LAGGING · UNDERPERFORMING')}</text>
    <text x="${padL + pw - 10}" y="${padT + ph - 10}" text-anchor="end" fill="#FBBF24" font-family="JetBrains Mono,monospace" font-size="10.5" font-weight="700" letter-spacing="1">${tr('WEAKENING · 動能趨緩', 'WEAKENING · LOSING MOM.')}</text>
    <text x="${cx}" y="${H - 9}" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono,monospace" font-size="10.5" font-weight="600">${tr('RS-RATIO (相對趨勢強弱 · 基準 SPY = 100) →', 'RS-RATIO (RELATIVE TREND · BENCHMARK SPY = 100) →')}</text>
    <text x="14" y="${cy}" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono,monospace" font-size="10.5" font-weight="600" transform="rotate(-90 14 ${cy})">RS-MOMENTUM →</text>
  `;

  // Draw glowing comet trails first so dots & labels sit cleanly on top
  pts.forEach(p => {
    const col = qColors[p.quadrant] || '#67E8F9';
    const tr = p.trail || [[p.x, p.y]];
    if (tr.length >= 2) {
      const poly = tr.map(([tx, ty]) => `${mapX(tx).toFixed(1)},${mapY(ty).toFixed(1)}`).join(' ');
      out += `<polyline points="${poly}" fill="none" stroke="${col}" stroke-width="1.8" stroke-opacity="0.58" />`;
      tr.slice(0, -1).forEach(([tx, ty], idx) => {
        const op = 0.25 + (idx / tr.length) * 0.45;
        out += `<circle cx="${mapX(tx).toFixed(1)}" cy="${mapY(ty).toFixed(1)}" r="2.2" fill="${col}" fill-opacity="${op.toFixed(2)}" />`;
      });
    }
  });

  // Deterministic label collision avoidance (keeps clustered sector tickers & dots legible)
  const placedBoxes = [];
  const dotBoxes = pts.map(p => ({ x: mapX(p.x) - 7, y: mapY(p.y) - 7, w: 14, h: 14, sym: p.symbol }));
  const labelHits = (bx, by, bw, bh, sym) =>
    placedBoxes.some(b => bx < b.x + b.w && bx + bw > b.x && by < b.y + b.h && by + bh > b.y) ||
    dotBoxes.some(d => d.sym !== sym && bx < d.x + d.w && bx + bw > d.x && by < d.y + d.h && by + bh > d.y);
  const candidateOffsets = [
    [10, 3.5, 'start'],
    [-10, 3.5, 'end'],
    [0, -11, 'middle'],
    [0, 17, 'middle'],
    [12, -11, 'start'],
    [-12, -11, 'end'],
    [12, 17, 'start'],
    [-12, 17, 'end'],
    [0, -19, 'middle'],
    [0, 23, 'middle'],
    [18, -15, 'start'],
    [-18, -15, 'end'],
    [18, 21, 'start'],
    [-18, 21, 'end'],
    [16, -24, 'start'],
    [-16, 26, 'end'],
  ];

  // Sort left-to-right so label placement stays stable
  const sortedPts = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  sortedPts.forEach(p => {
    const col = qColors[p.quadrant] || '#67E8F9';
    const px = mapX(p.x);
    const py = mapY(p.y);
    const lw = Math.max(30, p.symbol.length * 8 + 6);
    const lh = 15;

    let chosen = null;
    for (const [dx, dy, anchor] of candidateOffsets) {
      const lx = px + dx;
      const ly = py + dy;
      const bx = anchor === 'start' ? lx : (anchor === 'end' ? lx - lw : lx - lw / 2);
      const by = ly - 11;
      if (bx < padL + 3 || bx + lw > padL + pw - 3 || by < padT + 20 || by + lh > padT + ph - 16) continue;
      if (!labelHits(bx, by, lw, lh, p.symbol)) {
        chosen = { lx, ly, anchor, bx, by, dist: Math.hypot(dx, dy) };
        break;
      }
    }
    if (!chosen) {
      const flip = px > padL + pw - 58;
      const lx = px + (flip ? -9 : 9);
      const anchor = flip ? 'end' : 'start';
      chosen = { lx, ly: py + 3.5, anchor, bx: flip ? lx - lw : lx, by: py - 6.5, dist: 9 };
    }
    placedBoxes.push({ x: chosen.bx, y: chosen.by, w: lw, h: lh });

    const leader = chosen.dist > 14
      ? `<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${chosen.lx.toFixed(1)}" y2="${(chosen.ly - 3).toFixed(1)}" stroke="rgba(148,163,184,0.6)" stroke-width="0.85" />`
      : '';
    const safeName = String(p.name || p.symbol).replace(/'/g, '');
    out += `
      <g onclick="openLiveChart('${p.symbol}')" onmouseenter="showRrgHover('${p.symbol}','${safeName}',${p.x},${p.y},'${p.quadrant}',${p.deemer_score})" style="cursor:pointer">
        ${leader}
        <circle class="rrg-dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5.5" fill="${col}" stroke="#0A0C16" stroke-width="1.6" style="filter:drop-shadow(0 0 5px ${col}99)" />
        <text x="${chosen.lx.toFixed(1)}" y="${chosen.ly.toFixed(1)}" text-anchor="${chosen.anchor}" fill="#F3F5FA" font-family="JetBrains Mono,monospace" font-size="10.8" font-weight="700" stroke="#0A0C16" stroke-width="3" paint-order="stroke">${p.symbol}</text>
      </g>
    `;
  });

  svg.innerHTML = out;

  if (qBox) {
    const groups = { LEADING: [], IMPROVING: [], WEAKENING: [], LAGGING: [] };
    pts.forEach(p => { if (groups[p.quadrant]) groups[p.quadrant].push(p.symbol); });
    const meta = [
      ['LEADING', tr('Leading 領漲', 'Leading'), '#34D399'],
      ['IMPROVING', tr('Improving 轉強', 'Improving'), '#22D3EE'],
      ['WEAKENING', tr('Weakening 趨緩', 'Weakening'), '#FBBF24'],
      ['LAGGING', tr('Lagging 落後', 'Lagging'), '#FB7185'],
    ];
    qBox.innerHTML = meta.map(([k, lbl, col]) => `
      <div class="rrg-qbox">
        <strong style="color:${col}">${lbl} (${groups[k].length})</strong>
        <span>${groups[k].length ? groups[k].join(' · ') : tr('無', 'None')}</span>
      </div>
    `).join('');
  }
}

function showRrgHover(sym, name, x, y, quad, score) {
  const el = document.getElementById('rrg-hover-info');
  if (!el) return;
  el.innerHTML = tr(
    `<strong>${sym}</strong> ${name} ｜ 象限 <strong>${quad}</strong> ｜ RS-Ratio <strong>${Number(x).toFixed(2)}</strong> · RS-Momentum <strong>${Number(y).toFixed(2)}</strong> ｜ Deemer <strong>${score}</strong>（點擊開啟 K 線）`,
    `<strong>${sym}</strong> ${loc(name)} | Quadrant <strong>${quad}</strong> | RS-Ratio <strong>${Number(x).toFixed(2)}</strong> · RS-Mom <strong>${Number(y).toFixed(2)}</strong> | Deemer <strong>${score}</strong> (Click for chart)`
  );
}

function copyMorningDeskNote() {
  const etf = STATE.etf_scan || {};
  const reg = etf.regime || {};
  const bo = STATE.buy_opportunities || {};
  const mac = STATE.macro_desk || {};
  const dfSpy = (mac.distribution_ftd && mac.distribution_ftd.SPY) || {};
  const dfQqq = (mac.distribution_ftd && mac.distribution_ftd.QQQ) || {};
  const cal = mac.calendar || {};
  const raw = mac.raw || {};
  const picks = (bo.top_picks || []).slice(0, 4);
  const rsEarly = (bo.rs_early_leaders || []).slice(0, 4);

  const lines = [
    tr('【EV Capital｜開盤前晨會簡報】', '[EV Capital | Pre-Market Desk Brief]'),
    `日線基準：${etf.data_as_of || '--'} ｜ 匯出：${fmtHktTime(new Date().toISOString())}`,
    `■ 大盤燈號：${reg.light_zh || '--'} (${reg.score ?? '--'}/100 · Level ${reg.recommended_exposure_level ?? '--'})`,
    `■ SPY 派發日：${dfSpy.distribution_count ?? '--'} 日 (${dfSpy.ftd_label || '--'})`,
    `■ QQQ 派發日：${dfQqq.distribution_count ?? '--'} 日 (${dfQqq.ftd_label || '--'})`,
    `■ 跨資產：VIX ${raw.vix ?? '--'}${raw.vix_ratio ? ` (${raw.vix_ratio}x)` : ''} ｜ US10Y ${raw.us10y != null ? `${raw.us10y.toFixed(2)}% (${raw.us10y_1d_bps >= 0 ? '+' : ''}${raw.us10y_1d_bps}bps)` : '--'}`,
    cal.flag_zh ? `■ 宏觀事件：${cal.flag_zh}` : '',
    '',
    '■ TOP 候選標的（進場 / 止損 / 2R）：',
    ...picks.map(p => `  • ${p.symbol} [${p.grade}] $${Number(p.entry_price).toFixed(2)} / 損 $${Number(p.stop_price).toFixed(2)} (-${Number(p.stop_dist_pct).toFixed(1)}%) / 2R $${Number(p.target_2r).toFixed(2)}`),
    rsEarly.length ? `\n■ 紅燈蓄勢 RS 先行創高：${rsEarly.map(r => `${r.symbol}(RS ${Math.round(r.rs_rank || 0)})`).join(', ')}` : '',
    '',
    `儀表板：${window.location.href.split('#')[0]}`,
  ].filter(Boolean);

  navigator.clipboard.writeText(lines.join('\n')).then(
    () => showToast('已複製今日晨會簡報（可直接貼到 Telegram / Discord / 筆記）！'),
    () => showToast('複製失敗，請允許瀏覽器剪貼簿權限。')
  );
}

function exportJournalJsonBackup() {
  const payload = {
    app: 'EV Capital — Live Terminal',
    schema_version: 1,
    exported_at: new Date().toISOString(),
    config: STATE.config || defaultCloudConfig(),
    trades: STATE.trades || [],
    watchlist: loadWatchlist(),
    alerts: typeof loadPriceAlerts === 'function' ? loadPriceAlerts() : [],
    checklist: (() => {
      try { return JSON.parse(localStorage.getItem('us_stock_sys_checklist_v1') || '{}'); } catch { return {}; }
    })(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  const d = new Date().toISOString().slice(0, 10);
  a.href = URL.createObjectURL(blob);
  a.download = `ev_capital_backup_${d}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
  showToast(`已下載完整 JSON 備份（含 ${payload.trades.length} 筆交易日誌與帳戶設定）！`);
}

function triggerJournalJsonImport() {
  const inp = document.getElementById('journal-import-file');
  if (inp) {
    inp.value = '';
    inp.click();
  }
}

async function handleJournalJsonImport(evt) {
  const file = evt && evt.target && evt.target.files && evt.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.trades)) {
      showToast('無效的備份檔：缺少 trades 陣列。');
      return;
    }
    const existing = STATE.trades || [];
    const ok = window.confirm(
      `偵測到備份檔內含 ${data.trades.length} 筆交易紀錄（目前有 ${existing.length} 筆）。\n` +
      '按「確定」以備份檔完整還原（並同步還原帳戶資金設定）；按「取消」不變動。'
    );
    if (!ok) return;

    if (STATE.mode === 'cloud') {
      saveCloudTrades(data.trades);
      if (data.config && data.config.account) saveCloudConfig(data.config);
      if (Array.isArray(data.watchlist)) saveWatchlist(data.watchlist);
      if (Array.isArray(data.alerts) && typeof savePriceAlerts === 'function') savePriceAlerts(data.alerts);
      if (data.checklist && typeof data.checklist === 'object') {
        localStorage.setItem('us_stock_sys_checklist_v1', JSON.stringify(data.checklist));
      }
      await loadOverview();
      showToast(`已成功還原 ${data.trades.length} 筆交易日誌與設定！`);
    } else {
      showToast('本機模式請直接備份/還原 data/journal.db（雲端網頁版支援一鍵 JSON 還原）。');
    }
  } catch (err) {
    showToast('匯入 JSON 失敗：' + err.message);
  }
}

// =========================================================================
// v18 Feature 1: Global Ticker X-Ray & Command Bar (Ctrl+K)
// =========================================================================
function resolveTickerProfile(rawSym) {
  const sym = String(rawSym || '').trim().toUpperCase();
  if (!sym) return null;

  const cryptoDef = CRYPTO_DEFAULTS.find(c => c.symbol === sym || c.binance === sym || c.tv_symbol === sym);
  const cryptoLive = (STATE.cryptoPrices || []).find(c => c.symbol === (cryptoDef ? cryptoDef.symbol : sym))
    || ((STATE.macro_desk && STATE.macro_desk.crypto_snapshot) || []).find(c => c.symbol === (cryptoDef ? cryptoDef.symbol : sym));

  if (cryptoDef || cryptoLive) {
    const cSym = cryptoDef ? cryptoDef.symbol : cryptoLive.symbol;
    return {
      symbol: cSym,
      tvSymbol: (cryptoDef && cryptoDef.tv_symbol) || `BINANCE:${cSym}USDT`,
      isCrypto: true,
      name: (cryptoDef && cryptoDef.name) || (cryptoLive && cryptoLive.name) || cSym,
      engine: 'CRYPTO_24_7',
      price: cryptoLive ? Number(cryptoLive.price) : null,
      chg1d: cryptoLive && cryptoLive.change_24h != null ? Number(cryptoLive.change_24h) : null,
      isLive: true,
      scoreLabel: '24/7 SPOT',
      scoreVal: 'LIVE',
      rsVal: '--',
      extAtr: null,
      beta: null,
      entry: null,
      stop: null,
      target2r: null,
      secRisk: 'N/A',
      dte: null,
      notes: [],
    };
  }

  const lq = STATE.liveQuotes[sym];
  const etf = ((STATE.etf_scan && STATE.etf_scan.rankings) || []).find(r => r.symbol === sym);
  const vcp = ((STATE.vcp_scan && STATE.vcp_scan.candidates) || []).find(c => c.symbol === sym);
  const sc = ((STATE.smallcap_scan && STATE.smallcap_scan.movers) || []).find(m => m.symbol === sym);
  const bo = STATE.buy_opportunities || {};
  const pick = [...(bo.top_picks || []), ...(bo.vcp_buys || []), ...(bo.etf_buys || []), ...(bo.smallcap_buys || []), ...(bo.rs_early_leaders || [])].find(p => p.symbol === sym);
  const trap = (bo.avoid_traps || []).find(t => t.symbol === sym);
  const tech = getSymbolTech(sym);

  const price = (lq && lq.price > 0) ? Number(lq.price)
    : (pick && pick.price) ? Number(pick.price)
    : (vcp && vcp.price) ? Number(vcp.price)
    : (etf && etf.price) ? Number(etf.price)
    : (sc && sc.price) ? Number(sc.price)
    : (tech && tech.p) ? Number(tech.p) : null;

  const chg1d = (lq && lq.change_pct != null) ? Number(lq.change_pct)
    : (pick && pick.ret_1d != null) ? Number(pick.ret_1d)
    : (vcp && vcp.ret_1d != null) ? Number(vcp.ret_1d)
    : (etf && etf.ret_1d != null) ? Number(etf.ret_1d)
    : (sc && sc.change_pct != null) ? Number(sc.change_pct) : null;

  const engine = pick ? pick.engine_type : (vcp ? 'VCP_SWING' : (etf ? 'ETF_DEEMER' : (sc ? ((sc.setup_type || '').startsWith('C2') ? 'EP_GAP' : 'SMALLCAP_INTRA') : 'CUSTOM')));
  const name = (pick && pick.name) || (etf && etf.name) || (sc && sc.company) || (vcp && vcp.theme) || (tech && tech.grp) || tr('美股標的', 'US Equity');
  const entry = pick ? Number(pick.entry_price) : (vcp ? Number(vcp.pivot_buy) : price);
  const stop = pick ? Number(pick.stop_price) : (vcp ? Number(vcp.suggested_stop) : null);
  const target2r = pick ? Number(pick.target_2r) : (vcp ? Number(vcp.target_2r) : null);
  const extAtr = (pick && pick.ext_21ema_atr != null) ? Number(pick.ext_21ema_atr)
    : (vcp && vcp.ext_21ema_atr != null) ? Number(vcp.ext_21ema_atr)
    : (tech && tech.ext != null) ? Number(tech.ext) : null;
  const beta = (pick && pick.beta_spy != null) ? Number(pick.beta_spy) : (tech && tech.beta != null ? Number(tech.beta) : null);
  const dte = (vcp && vcp.days_to_earnings != null) ? vcp.days_to_earnings : (tech && tech.dte != null ? tech.dte : null);
  const secRisk = (sc && sc.dilution && sc.dilution.risk_level) || (trap && trap.trap_type ? 'TRAP' : null);
  const ovMatch = ((STATE.smallcap_scan && STATE.smallcap_scan.fresh_scans && STATE.smallcap_scan.fresh_scans.overnight && STATE.smallcap_scan.fresh_scans.overnight.items) || []).find(it => it.symbol === sym);
  const futuSpread = (pick && pick.futu_spread_pct != null) ? Number(pick.futu_spread_pct) : null;
  const futuTurnover = (pick && pick.futu_turnover_usd != null) ? Number(pick.futu_turnover_usd)
    : (ovMatch && ovMatch.overnight_turnover != null ? Number(ovMatch.overnight_turnover) : null);
  const futuMainFlow = (pick && pick.futu_main_flow_usd != null) ? Number(pick.futu_main_flow_usd) : null;

  // Pairwise 60D correlation vs open trades
  const openTrades = (STATE.trades || []).filter(t => t.status === 'OPEN' && t.symbol !== sym);
  let maxCorr = null;
  let maxCorrSym = '';
  for (const ot of openTrades) {
    const r = computePearson60(sym, ot.symbol);
    if (r != null && (maxCorr == null || r > maxCorr)) {
      maxCorr = r;
      maxCorrSym = ot.symbol;
    }
  }

  const notes = [];
  if (pick && Array.isArray(pick.reasons)) pick.reasons.forEach(r => notes.push(loc(r)));
  else if (etf) notes.push(`Deemer ${etf.deemer_score} · SCTR ${etf.sctr_score} · 20D ${fmtPct(etf.ret_20d)} · ${loc(etf.trend_state)}`);
  else if (vcp) notes.push(`${loc(vcp.grade)} · ${loc(vcp.setup_status)} · ${vcp.contractions}`);
  else if (sc) notes.push(`${loc(sc.setup_type)} · RVOL ${sc.projected_rvol || sc.rvol}x · ${loc(sc.setup_action)}`);
  if (trap) notes.push(`⚠ ${loc(trap.trap_type)}: ${loc(trap.reason)}`);

  return {
    symbol: sym,
    tvSymbol: sym,
    isCrypto: false,
    name: loc(name),
    engine,
    price,
    chg1d,
    isLive: !!lq,
    scoreLabel: vcp ? 'VCP Score' : (etf ? 'Deemer' : (sc ? tr('備戰分', 'Readiness') : 'Score')),
    scoreVal: pick ? pick.confidence : (vcp ? vcp.vcp_score : (etf ? etf.deemer_score : (sc ? sc.readiness_score : '--'))),
    rsVal: vcp ? `RS ${vcp.rs_rank}` : (etf ? `20D ${fmtPct(etf.ret_20d)}` : (sc ? `RVOL ${sc.projected_rvol || sc.rvol}x` : '--')),
    extAtr,
    beta,
    maxCorr,
    maxCorrSym,
    entry,
    stop,
    target2r,
    secRisk,
    dte,
    futuSpread,
    futuTurnover,
    futuMainFlow,
    notes,
  };
}

function collectAllSearchCandidates() {
  const map = new Map();
  const add = (sym, tag) => {
    const s = String(sym || '').trim().toUpperCase();
    if (s && !map.has(s)) map.set(s, tag);
  };
  loadWatchlist().forEach(s => add(s, '★'));
  ((STATE.buy_opportunities && STATE.buy_opportunities.top_picks) || []).slice(0, 8).forEach(p => add(p.symbol, p.engine_type));
  ((STATE.vcp_scan && STATE.vcp_scan.candidates) || []).slice(0, 30).forEach(c => add(c.symbol, 'VCP'));
  ((STATE.etf_scan && STATE.etf_scan.rankings) || []).slice(0, 76).forEach(r => add(r.symbol, 'ETF'));
  ((STATE.smallcap_scan && STATE.smallcap_scan.movers) || []).forEach(m => add(m.symbol, 'SC'));
  CRYPTO_DEFAULTS.forEach(c => add(c.symbol, 'CRYPTO'));
  return Array.from(map.entries()).map(([symbol, tag]) => ({ symbol, tag }));
}

function openXrayModal(initialSym = '') {
  const modal = document.getElementById('modal-xray');
  const inp = document.getElementById('xray-input');
  if (!modal || !inp) return;
  modal.classList.remove('hidden');
  inp.value = initialSym ? String(initialSym).toUpperCase() : (STATE.xraySym || '');
  onXrayInput();
  if (inp.value) inspectXrayTicker(inp.value);
  else {
    const firstPick = (STATE.buy_opportunities && STATE.buy_opportunities.top_picks && STATE.buy_opportunities.top_picks[0]);
    if (firstPick) inspectXrayTicker(firstPick.symbol);
  }
  setTimeout(() => { inp.focus(); inp.select(); }, 30);
}

function onXrayInput() {
  const inp = document.getElementById('xray-input');
  const box = document.getElementById('xray-suggest-list');
  if (!inp || !box) return;
  const q = inp.value.trim().toUpperCase();
  const all = collectAllSearchCandidates();
  const matches = q
    ? all.filter(x => x.symbol.includes(q)).slice(0, 10)
    : all.slice(0, 10);
  box.innerHTML = matches.map(m =>
    `<button class="xray-pill" onclick="document.getElementById('xray-input').value='${m.symbol}';inspectXrayTicker('${m.symbol}')"><strong>${m.symbol}</strong><span class="muted">${m.tag}</span></button>`
  ).join('') + (q && !matches.some(m => m.symbol === q)
    ? `<button class="xray-pill" onclick="inspectXrayTicker('${q}')"><strong>${q}</strong><span class="muted">${tr('直接透視', 'Inspect')}</span></button>`
    : '');
}

function inspectXrayTicker(rawSym) {
  const sym = String(rawSym || '').trim().toUpperCase();
  const box = document.getElementById('xray-result-box');
  if (!box) return;
  if (!sym) {
    box.innerHTML = `<div class="small-note">${tr('輸入任一代號（如 NVDA、HALO、XLC、BTC）立即檢視整合量化數據。', 'Enter any symbol (e.g. NVDA, HALO, XLC, BTC) for an instant X-Ray breakdown.')}</div>`;
    return;
  }
  STATE.xraySym = sym;
  const p = resolveTickerProfile(sym);
  if (!p) return;

  const pxTxt = p.price != null ? (p.isCrypto ? fmtCryptoPrice(p.price) : `$${p.price.toFixed(2)}`) : tr('查無快照（可直接開圖）', 'No snapshot (Open chart)');
  const chgTxt = p.chg1d != null ? `<span class="${p.chg1d >= 0 ? 'pos' : 'neg'}">${fmtPct(p.chg1d)}</span>` : '';
  const extTxt = p.extAtr != null ? `${p.extAtr >= 0 ? '+' : ''}${p.extAtr.toFixed(1)}× ATR` : '--';
  const extCls = p.extAtr != null ? (p.extAtr > 2.8 ? 'neg' : (p.extAtr <= 1.5 ? 'pos' : '')) : '';
  const betaCorrTxt = p.beta != null
    ? `β ${p.beta.toFixed(2)}${p.maxCorr != null ? ` · r=${p.maxCorr.toFixed(2)} (${p.maxCorrSym})` : ''}`
    : (p.maxCorr != null ? `r=${p.maxCorr.toFixed(2)} (${p.maxCorrSym})` : '--');
  const lvlTxt = (p.entry && p.stop)
    ? `$${p.entry.toFixed(2)} / $${p.stop.toFixed(2)}`
    : (p.entry ? `$${p.entry.toFixed(2)}` : '--');
  const guardTxt = p.dte != null && p.dte >= 0
    ? tr(`${p.dte} 天後財報`, `Earnings in ${p.dte}d`)
    : (p.secRisk ? `SEC: ${p.secRisk}` : tr('無即時警示', 'Clear'));
  const futuXrayBadges = futuEnrichmentBadges({
    futu_spread_pct: p.futuSpread,
    futu_main_flow_usd: p.futuMainFlow,
  });
  const futuTurnPill = (p.futuTurnover != null && p.futuTurnover > 0)
    ? `<span class="futu-pill futu-pill-spread-ok">${tr('成交額', 'Turnover')} ${fmtCompactUsd(p.futuTurnover)}</span>`
    : '';

  const canCalc = !p.isCrypto && p.entry && p.stop && p.entry > p.stop;
  const defaultAlertPx = p.entry || p.price || '';

  box.innerHTML = `
    <div class="xray-card">
      <div class="xray-head">
        <div>
          <div class="xray-sym-big">${p.symbol} ${starIconBtn(p.symbol)} <span class="badge badge-blue">${p.engine}</span></div>
          <div class="small-note" style="margin-top:4px">${p.name}</div>
          ${(futuXrayBadges || futuTurnPill) ? `<div class="op-tags-inline" style="margin-top:6px">${futuXrayBadges}${futuTurnPill}</div>` : ''}
        </div>
        <div style="text-align:right">
          <div class="op-price">${pxTxt}</div>
          <div>${chgTxt} ${p.isLive ? '<span class="live-pill">LIVE</span>' : ''}</div>
        </div>
      </div>

      <div class="xray-kpi-grid">
        <div class="xray-kpi"><span>${p.scoreLabel}</span><strong>${p.scoreVal}</strong></div>
        <div class="xray-kpi"><span>${tr('動能 / RS', 'MOMENTUM / RS')}</span><strong>${p.rsVal}</strong></div>
        <div class="xray-kpi"><span>${tr('距 21EMA 乖離', '21EMA EXTENSION')}</span><strong class="${extCls}">${extTxt}</strong></div>
        <div class="xray-kpi"><span>${tr('Beta 與持倉相關性', 'BETA & CORR')}</span><strong>${betaCorrTxt}</strong></div>
        <div class="xray-kpi"><span>${tr('進場 / 硬止損', 'ENTRY / STOP')}</span><strong>${lvlTxt}</strong></div>
        <div class="xray-kpi"><span>${tr('財報 / SEC 防線', 'EARNINGS / SEC')}</span><strong>${guardTxt}</strong></div>
      </div>

      ${p.notes.length ? `<ul class="op-reasons" style="margin-bottom:6px">${p.notes.slice(0, 4).map(n => `<li>${n}</li>`).join('')}</ul>` : ''}

      <div class="xray-actions">
        <button class="btn btn-sm btn-solid" onclick="closeModal('modal-xray');openLiveChart('${p.tvSymbol}')">${tr('📈 開啟即時 K 線', '📈 Open Live Chart')}</button>
        ${canCalc ? `<button class="btn btn-sm btn-outline" onclick="closeModal('modal-xray');sendToCalc('${p.symbol}', '${p.engine === 'CUSTOM' ? 'VCP_SWING' : p.engine}', ${p.entry}, ${p.stop})">${tr('🧮 送入算倉', '🧮 Send to Calc')}</button>` : ''}
        <button class="btn btn-sm btn-outline" onclick="closeModal('modal-xray');openAlertPreset('${p.symbol}', 'above', '${defaultAlertPx ? Number(defaultAlertPx).toFixed(2) : ''}', 'X-Ray Alert')">${tr('🔔 設到價提醒', '🔔 Set Alert')}</button>
        ${!p.isCrypto ? `<a class="btn btn-sm btn-outline" target="_blank" href="https://finviz.com/quote.ashx?t=${encodeURIComponent(p.symbol)}">FINVIZ ↗</a>` : ''}
        ${!p.isCrypto ? `<a class="btn btn-sm btn-outline" target="_blank" href="https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(p.symbol)}">SEC EDGAR ↗</a>` : ''}
      </div>
    </div>
  `;
}

// =========================================================================
// v18 Feature 2: Personal Watchlist & Live Price Alerts (Audio + Browser Push)
// =========================================================================
function loadPriceAlerts() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_KEYS.alerts) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function savePriceAlerts(arr) {
  try { localStorage.setItem(LS_KEYS.alerts, JSON.stringify(arr || [])); } catch {}
}

function isAlertSoundOn() {
  return localStorage.getItem(LS_KEYS.alertSound) !== '0';
}

function toggleAlertSound() {
  const next = !isAlertSoundOn();
  try { localStorage.setItem(LS_KEYS.alertSound, next ? '1' : '0'); } catch {}
  updateAlertControlsUi();
  if (next) playCyberChime();
  showToast(next ? tr('已開啟到價提示音', 'Alert chime enabled') : tr('已靜音到價提示音', 'Alert chime muted'));
}

function updateAlertControlsUi() {
  const sBtn = document.getElementById('btn-alert-sound');
  if (sBtn) sBtn.textContent = isAlertSoundOn() ? '🔊' : '🔇';
  const nBtn = document.getElementById('btn-notify-perm');
  if (nBtn && typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') nBtn.textContent = tr('✓ 通知已開', '✓ Alerts On');
    else if (Notification.permission === 'denied') nBtn.textContent = tr('通知已封鎖', 'Blocked');
    else nBtn.textContent = tr('啟用通知', 'Enable Alerts');
  }
}

async function requestAlertNotificationPerm() {
  if (typeof Notification === 'undefined') {
    showToast(tr('此瀏覽器不支援系統通知，將改用頁面彈窗與提示音。', 'Browser notifications unavailable; using in-page alerts & chime.'));
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    updateAlertControlsUi();
    if (perm === 'granted') {
      playCyberChime();
      showToast(tr('已啟用瀏覽器到價通知！', 'Browser price notifications enabled!'));
    } else {
      showToast(tr('未授權系統通知，觸發時仍會響提示音與彈窗。', 'Notification permission not granted; chime & banner remain active.'));
    }
  } catch {}
}

function playCyberChime() {
  if (!isAlertSoundOn()) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [880, 1318.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      gain.gain.setValueAtTime(0.001, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.12 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.3);
    });
    setTimeout(() => { try { ctx.close(); } catch {} }, 800);
  } catch {}
}

function updateWatchlistBadge() {
  const wl = loadWatchlist();
  const alerts = loadPriceAlerts();
  const triggered = alerts.filter(a => !!a.triggeredAt).length;
  const active = alerts.filter(a => !a.triggeredAt).length;
  const badge = document.getElementById('wl-badge-count');
  if (badge) {
    badge.textContent = triggered > 0 ? `!${triggered}` : String(wl.length + active);
    badge.classList.toggle('ringing', triggered > 0);
  }
  const sCnt = document.getElementById('wl-star-cnt');
  const aCnt = document.getElementById('wl-alert-cnt');
  if (sCnt) sCnt.textContent = String(wl.length);
  if (aCnt) aCnt.textContent = String(alerts.length);
}

function toggleWatchlist(rawSym) {
  const sym = String(rawSym || '').trim().toUpperCase();
  if (!sym) return;
  let wl = loadWatchlist();
  const exists = wl.includes(sym);
  if (exists) wl = wl.filter(x => x !== sym);
  else wl.unshift(sym);
  saveWatchlist(wl);

  // Sync all visible star buttons immediately
  document.querySelectorAll(`[data-star-sym="${sym}"]`).forEach(btn => {
    const on = !exists;
    btn.classList.toggle('starred', on);
    btn.textContent = on ? '★' : '☆';
  });
  updateWatchlistBadge();
  const mod = document.getElementById('modal-watchlist');
  if (mod && !mod.classList.contains('hidden')) renderWatchlistModal();
  showToast(exists
    ? tr(`已從星號自選移除 ${sym}`, `Removed ${sym} from watchlist`)
    : tr(`★ 已加入星號自選：${sym}`, `★ Added ${sym} to watchlist`));
}

function addManualWatchlist() {
  const inp = document.getElementById('wl-add-sym');
  if (!inp) return;
  const raw = inp.value.trim().toUpperCase();
  if (!raw) return;
  const syms = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
  const wl = loadWatchlist();
  syms.forEach(s => { if (!wl.includes(s)) wl.unshift(s); });
  saveWatchlist(wl);
  inp.value = '';
  updateWatchlistBadge();
  renderWatchlistModal();
  showToast(tr(`★ 已加入自選：${syms.join(', ')}`, `★ Added to watchlist: ${syms.join(', ')}`));
}

function copyWatchlistTv() {
  const wl = loadWatchlist();
  if (!wl.length) {
    showToast(tr('自選清單為空', 'Watchlist is empty'));
    return;
  }
  navigator.clipboard.writeText(wl.join(',')).then(() =>
    showToast(tr(`已複製 ${wl.length} 檔自選代號至剪貼簿！`, `Copied ${wl.length} watchlist tickers!`))
  );
}

function openWatchlistModal(tab = 'watchlist') {
  const mod = document.getElementById('modal-watchlist');
  if (!mod) return;
  mod.classList.remove('hidden');
  updateAlertControlsUi();
  switchWatchlistTab(tab);
}

function switchWatchlistTab(tab) {
  STATE.watchlistTab = tab === 'alerts' ? 'alerts' : 'watchlist';
  const tw = document.getElementById('wl-tab-watchlist');
  const ta = document.getElementById('wl-tab-alerts');
  const pw = document.getElementById('wl-panel-watchlist');
  const pa = document.getElementById('wl-panel-alerts');
  if (tw) tw.classList.toggle('active', STATE.watchlistTab === 'watchlist');
  if (ta) ta.classList.toggle('active', STATE.watchlistTab === 'alerts');
  if (pw) pw.classList.toggle('hidden', STATE.watchlistTab !== 'watchlist');
  if (pa) pa.classList.toggle('hidden', STATE.watchlistTab !== 'alerts');
  renderWatchlistModal();
}

function openAlertPreset(sym, dir = 'above', price = '', note = '') {
  openWatchlistModal('alerts');
  const sEl = document.getElementById('al-sym');
  const dEl = document.getElementById('al-dir');
  const pEl = document.getElementById('al-price');
  const nEl = document.getElementById('al-note');
  if (sEl) sEl.value = String(sym || '').toUpperCase();
  if (dEl) dEl.value = dir === 'below' ? 'below' : 'above';
  if (pEl) pEl.value = price !== '' && price != null ? String(price) : '';
  if (nEl) nEl.value = note || '';
  if (pEl) setTimeout(() => pEl.focus(), 40);
}

function addPriceAlertFromForm() {
  const sym = (document.getElementById('al-sym').value || '').trim().toUpperCase();
  const dir = document.getElementById('al-dir').value === 'below' ? 'below' : 'above';
  const target = parseFloat(document.getElementById('al-price').value);
  const note = (document.getElementById('al-note').value || '').trim();
  if (!sym || !isFinite(target) || target <= 0) {
    showToast(tr('請輸入有效代號與目標價！', 'Enter a valid ticker and target price!'));
    return;
  }
  const alerts = loadPriceAlerts();
  alerts.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    symbol: sym,
    dir,
    target,
    note,
    createdAt: new Date().toISOString(),
    triggeredAt: null,
  });
  savePriceAlerts(alerts);
  document.getElementById('al-price').value = '';
  document.getElementById('al-note').value = '';
  checkPriceAlerts();
  updateWatchlistBadge();
  renderWatchlistModal();
  showToast(tr(`🔔 已新增提醒：${sym} ${dir === 'above' ? '≥' : '≤'} $${target}`, `🔔 Alert set: ${sym} ${dir === 'above' ? '≥' : '≤'} $${target}`));
}

function resetPriceAlert(id) {
  const alerts = loadPriceAlerts();
  const item = alerts.find(a => a.id === id);
  if (item) { item.triggeredAt = null; savePriceAlerts(alerts); }
  updateWatchlistBadge();
  renderWatchlistModal();
}

function deletePriceAlert(id) {
  savePriceAlerts(loadPriceAlerts().filter(a => a.id !== id));
  updateWatchlistBadge();
  renderWatchlistModal();
}

function checkPriceAlerts() {
  const alerts = loadPriceAlerts();
  if (!alerts.length) return;
  let changed = false;
  const newlyTriggered = [];

  for (const al of alerts) {
    if (al.triggeredAt) continue;
    const p = resolveTickerProfile(al.symbol);
    if (!p || p.price == null || !isFinite(p.price)) continue;
    const hit = al.dir === 'above' ? (p.price >= al.target) : (p.price <= al.target);
    if (hit) {
      al.triggeredAt = new Date().toISOString();
      al.triggeredPrice = p.price;
      changed = true;
      newlyTriggered.push({ al, px: p.price });
    }
  }

  if (changed) {
    savePriceAlerts(alerts);
    updateWatchlistBadge();
    playCyberChime();
    newlyTriggered.forEach(({ al, px }) => {
      const msg = tr(
        `🔔 到價觸發！${al.symbol} 現價 $${px.toFixed(2)} ${al.dir === 'above' ? '≥' : '≤'} $${al.target}${al.note ? ` (${al.note})` : ''}`,
        `🔔 ALERT HIT! ${al.symbol} @ $${px.toFixed(2)} ${al.dir === 'above' ? '≥' : '≤'} $${al.target}${al.note ? ` (${al.note})` : ''}`
      );
      showToast(msg, 6500);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification('EV Capital — Live Alert', { body: msg }); } catch {}
      }
    });
    const mod = document.getElementById('modal-watchlist');
    if (mod && !mod.classList.contains('hidden')) renderWatchlistModal();
  }
}

function renderWatchlistModal() {
  updateWatchlistBadge();
  const wlBox = document.getElementById('wl-star-list');
  const alBox = document.getElementById('wl-alert-list');

  if (wlBox) {
    const wl = loadWatchlist();
    if (!wl.length) {
      wlBox.innerHTML = `<div class="small-note">${tr('尚無星號自選標的。點任何卡片或表格上的 ☆ 即可加入！', 'No starred tickers yet. Click ☆ on any card or table row to add!')}</div>`;
    } else {
      wlBox.innerHTML = wl.map(sym => {
        const p = resolveTickerProfile(sym) || { symbol: sym, tvSymbol: sym, name: '', price: null, chg1d: null, engine: 'CUSTOM' };
        const px = p.price != null ? (p.isCrypto ? fmtCryptoPrice(p.price) : `$${p.price.toFixed(2)}`) : '--';
        const chg = p.chg1d != null ? `<span class="${p.chg1d >= 0 ? 'pos' : 'neg'}">${fmtPct(p.chg1d)}</span>` : '';
        const canCalc = !p.isCrypto && p.entry && p.stop && p.entry > p.stop;
        return `
          <div class="wl-row">
            <div>
              <span class="ticker-inline"><strong>${p.symbol}</strong>${chartIconBtn(p.tvSymbol)}<span class="badge badge-neutral">${p.engine}</span></span>
              <div class="small-note">${p.name || ''} ${p.entry && p.stop ? `· ${tr('樞紐', 'Pivot')} $${p.entry.toFixed(2)} / ${tr('損', 'Stop')} $${p.stop.toFixed(2)}` : ''}</div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <div style="text-align:right;font-family:var(--mono)"><strong>${px}</strong> <span style="font-size:11.5px">${chg}</span></div>
              <button class="btn btn-sm btn-outline" onclick="openAlertPreset('${p.symbol}', 'above', '${(p.entry || p.price) ? Number(p.entry || p.price).toFixed(2) : ''}', 'Watchlist')">🔔</button>
              ${canCalc ? `<button class="btn btn-sm btn-primary" onclick="closeModal('modal-watchlist');sendToCalc('${p.symbol}', '${p.engine === 'CUSTOM' ? 'VCP_SWING' : p.engine}', ${p.entry}, ${p.stop})">${tr('算倉', 'Size')}</button>` : ''}
              <button class="btn btn-sm btn-outline" onclick="closeModal('modal-watchlist');openXrayModal('${p.symbol}')">X-Ray</button>
              <button class="btn btn-sm btn-danger" onclick="toggleWatchlist('${p.symbol}')">✕</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  if (alBox) {
    const alerts = loadPriceAlerts();
    if (!alerts.length) {
      alBox.innerHTML = `<div class="small-note">${tr('尚無設定到價提醒。可支援 24/7 加密貨幣（BTC/ETH/SOL/BNB/XRP）及美股樞紐突破價。', 'No active price alerts yet. Supports 24/7 crypto (BTC/ETH/SOL/BNB/XRP) and US equity pivots.')}</div>`;
    } else {
      alBox.innerHTML = alerts.map(al => {
        const p = resolveTickerProfile(al.symbol);
        const curPx = p && p.price != null ? p.price : null;
        const distPct = (curPx != null && al.target > 0) ? ((al.target / curPx) - 1) * 100 : null;
        const absDist = distPct != null ? Math.abs(distPct) : 100;
        const prog = al.triggeredAt ? 100 : Math.max(8, Math.min(98, Math.round(100 - Math.min(absDist, 15) / 15 * 92)));
        const dirLbl = al.dir === 'above' ? '≥' : '≤';
        const statusHtml = al.triggeredAt
          ? `<span class="badge badge-red">${tr('已觸發', 'TRIGGERED')} · ${fmtHktShort(al.triggeredAt)}</span>`
          : `<span class="badge badge-green">${tr('監控中', 'ACTIVE')}</span>`;
        const distTxt = distPct != null
          ? tr(`現價 $${curPx.toFixed(curPx >= 100 ? 2 : 3)} · 距目標 ${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`, `Last $${curPx.toFixed(curPx >= 100 ? 2 : 3)} · Dist ${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`)
          : tr('等待報價', 'Awaiting quote');

        return `
          <div class="wl-row ${al.triggeredAt ? 'triggered' : ''}">
            <div>
              <div class="ticker-inline">
                <strong>${al.symbol} ${dirLbl} $${Number(al.target).toFixed(al.target >= 100 ? 2 : 3)}</strong>
                ${statusHtml}
              </div>
              <div class="small-note">${distTxt}${al.note ? ` · ${al.note}` : ''}</div>
              <div class="wl-prog-wrap"><div class="wl-prog-fill" style="width:${prog}%"></div></div>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              ${al.triggeredAt ? `<button class="btn btn-sm btn-outline" onclick="resetPriceAlert(${al.id})">${tr('重置', 'Reset')}</button>` : ''}
              <button class="btn btn-sm btn-danger" onclick="deletePriceAlert(${al.id})">✕</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }
}

// =========================================================================
// v18 Feature 3: Sector & Theme Neon Heatmap + Regime Score Trajectory Curve
// =========================================================================
const HEATMAP_SYMBOLS = [
  // 11 SPDR US Sectors
  'XLK', 'XLC', 'XLF', 'XLV', 'XLI', 'XLY', 'XLP', 'XLE', 'XLU', 'XLB', 'XLRE',
  // 13 Key Institutional Themes & Cross-Asset
  'SMH', 'IGV', 'CIBR', 'XBI', 'IBB', 'ITA', 'URA', 'GLD', 'SLV', 'USO', 'TLT', 'IBIT', 'UUP',
];

function setHeatmapMetric(metric, btn) {
  STATE.heatmapMetric = metric;
  document.querySelectorAll('[data-hm-metric]').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderSectorHeatmap();
}

function renderSectorHeatmap() {
  const grid = document.getElementById('sector-heatmap-grid');
  if (!grid) return;
  const ranks = (STATE.etf_scan && STATE.etf_scan.rankings) || [];
  if (!ranks.length) {
    grid.innerHTML = `<div class="small-note">${tr('尚無 ETF 掃描數據。', 'No ETF scan data yet.')}</div>`;
    return;
  }
  const bySym = Object.fromEntries(ranks.map(r => [r.symbol, r]));
  const metric = STATE.heatmapMetric || 'ret_20d';
  const items = HEATMAP_SYMBOLS.map(s => bySym[s]).filter(Boolean);
  items.sort((a, b) => Number(b[metric] || 0) - Number(a[metric] || 0));

  grid.innerHTML = items.map(r => {
    const val = Number(r[metric] || 0);
    let bg, bd, valCol, disp;
    if (metric === 'deemer_score') {
      disp = val.toFixed(1);
      if (val >= 75) { bg = 'rgba(16, 185, 129, 0.28)'; bd = 'rgba(52, 211, 153, 0.52)'; valCol = '#6EE7B7'; }
      else if (val >= 55) { bg = 'rgba(0, 240, 255, 0.16)'; bd = 'rgba(0, 240, 255, 0.36)'; valCol = '#67E8F9'; }
      else if (val >= 40) { bg = 'rgba(245, 158, 11, 0.16)'; bd = 'rgba(251, 191, 36, 0.36)'; valCol = '#FDE68A'; }
      else { bg = 'rgba(244, 63, 94, 0.22)'; bd = 'rgba(251, 113, 133, 0.45)'; valCol = '#FDA4AF'; }
    } else {
      disp = `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
      const scale = metric === 'ret_1d' ? 2.5 : (metric === 'ret_20d' ? 10.0 : 16.0);
      const alpha = Math.max(0.10, Math.min(0.42, (Math.abs(val) / scale) * 0.34 + 0.08));
      if (val >= 0) {
        bg = `rgba(16, 185, 129, ${alpha.toFixed(2)})`;
        bd = `rgba(52, 211, 153, ${(alpha + 0.16).toFixed(2)})`;
        valCol = '#6EE7B7';
      } else {
        bg = `rgba(244, 63, 94, ${alpha.toFixed(2)})`;
        bd = `rgba(251, 113, 133, ${(alpha + 0.16).toFixed(2)})`;
        valCol = '#FDA4AF';
      }
    }
    const shortName = loc(r.name).replace(/\s*\(SPDR\)/g, '');
    return `
      <div class="hm-tile" style="background:${bg};border-color:${bd}" onclick="openLiveChart('${r.symbol}')" title="${r.symbol} ${shortName} · Deemer ${r.deemer_score} · 1D ${fmtPct(r.ret_1d)} · 20D ${fmtPct(r.ret_20d)}">
        <div class="hm-top">
          <span class="hm-sym">${r.symbol}</span>
          <span class="hm-val" style="color:${valCol}">${disp}</span>
        </div>
        <div class="hm-name">${shortName}</div>
        <div class="hm-sub">Deemer ${r.deemer_score}</div>
      </div>
    `;
  }).join('');
}

function renderRegimeTrendCharts() {
  const runs = (STATE.scan_history || []).filter(r => r && r.regime_score != null);
  const ovSvg = document.getElementById('ov-regime-trend-svg');
  const ovDelta = document.getElementById('ov-regime-trend-delta');
  const macSvg = document.getElementById('macro-regime-trend-svg');
  const macMeta = document.getElementById('macro-regime-trend-meta');

  // Build chronological points (oldest -> newest, up to 36 runs)
  let pts = [...runs].reverse().slice(-36).map(r => ({
    score: Math.max(0, Math.min(100, Number(r.regime_score))),
    ts: fmtHktShort(r.scanned_at),
    spy: r.spy_price,
    light: r.regime_light,
  }));
  // Fallback: at least show current regime score if scan_history is empty
  if (!pts.length && STATE.etf_scan && STATE.etf_scan.regime) {
    pts = [{ score: Number(STATE.etf_scan.regime.score || 0), ts: 'NOW', spy: null, light: STATE.etf_scan.regime.light }];
  }
  if (!pts.length) return;

  const firstSc = pts[0].score;
  const lastSc = pts[pts.length - 1].score;
  const delta = lastSc - firstSc;
  const strokeCol = lastSc >= 70 ? '#34D399' : (lastSc >= 45 ? '#FBBF24' : '#FB7185');
  const deltaTxt = pts.length > 1
    ? `${delta >= 0 ? '+' : ''}${delta.toFixed(1)} (${pts.length} ${tr('次掃描', 'runs')})`
    : `${lastSc.toFixed(1)} / 100`;

  if (ovDelta) {
    ovDelta.textContent = deltaTxt;
    ovDelta.style.color = delta >= 0 ? '#6EE7B7' : '#FDA4AF';
  }
  if (macMeta) {
    macMeta.textContent = `${tr('最新', 'Latest')} ${lastSc.toFixed(1)}/100 · ${deltaTxt}`;
    macMeta.style.color = strokeCol;
  }

  const drawCurve = (svg, W, H, padX, padY, showZones) => {
    if (!svg) return;
    const mapX = i => pts.length === 1 ? W / 2 : padX + (i / (pts.length - 1)) * (W - 2 * padX);
    const mapY = s => H - padY - (s / 100) * (H - 2 * padY);
    const y70 = mapY(70);
    const y45 = mapY(45);
    const coords = pts.map((p, i) => [mapX(i), mapY(p.score)]);
    const lineD = coords.length > 1
      ? coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ')
      : `M${padX},${coords[0][1].toFixed(1)} L${W - padX},${coords[0][1].toFixed(1)}`;
    const areaD = `${lineD} L${coords[coords.length - 1][0].toFixed(1)},${(H - padY).toFixed(1)} L${coords[0][0].toFixed(1)},${(H - padY).toFixed(1)} Z`;
    const lastPt = coords[coords.length - 1];
    const gradId = `regGrad_${W}`;

    svg.innerHTML = `
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${strokeCol}" stop-opacity="0.34" />
          <stop offset="100%" stop-color="${strokeCol}" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${showZones ? `
        <rect x="${padX}" y="${padY}" width="${W - 2 * padX}" height="${Math.max(0, y70 - padY)}" fill="rgba(16,185,129,0.06)" />
        <rect x="${padX}" y="${y70}" width="${W - 2 * padX}" height="${Math.max(0, y45 - y70)}" fill="rgba(245,158,11,0.05)" />
        <rect x="${padX}" y="${y45}" width="${W - 2 * padX}" height="${Math.max(0, (H - padY) - y45)}" fill="rgba(244,63,94,0.06)" />
        <text x="${padX + 4}" y="${y70 - 3}" fill="#6EE7B7" font-family="JetBrains Mono,monospace" font-size="9">70 GREEN</text>
        <text x="${padX + 4}" y="${y45 - 3}" fill="#FDE68A" font-family="JetBrains Mono,monospace" font-size="9">45 YELLOW</text>
      ` : ''}
      <line x1="${padX}" y1="${y70.toFixed(1)}" x2="${W - padX}" y2="${y70.toFixed(1)}" stroke="rgba(52,211,153,0.28)" stroke-dasharray="3 3" stroke-width="1" />
      <line x1="${padX}" y1="${y45.toFixed(1)}" x2="${W - padX}" y2="${y45.toFixed(1)}" stroke="rgba(251,191,36,0.28)" stroke-dasharray="3 3" stroke-width="1" />
      <path d="${areaD}" fill="url(#${gradId})" />
      <path d="${lineD}" fill="none" stroke="${strokeCol}" stroke-width="${showZones ? 2.4 : 2}" style="filter:drop-shadow(0 0 5px ${strokeCol}88)" />
      ${showZones ? coords.map((c, idx) => `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="2.8" fill="${strokeCol}" stroke="#08080F" stroke-width="1"><title>${pts[idx].ts} · Regime ${pts[idx].score}${pts[idx].spy ? ` · SPY $${pts[idx].spy}` : ''}</title></circle>`).join('') : ''}
      <circle cx="${lastPt[0].toFixed(1)}" cy="${lastPt[1].toFixed(1)}" r="${showZones ? 5 : 3.5}" fill="${strokeCol}" stroke="#08080F" stroke-width="1.4" />
    `;
  };

  drawCurve(ovSvg, 320, 54, 6, 5, false);
  drawCurve(macSvg, 840, 140, 14, 14, true);
}

// Global keyboard shortcuts & click-outside close for gear menu
document.addEventListener('click', (e) => {
  const wrap = document.getElementById('gear-menu-wrap');
  if (wrap && !wrap.contains(e.target)) closeGearMenu();
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
    e.preventDefault();
    closeGearMenu();
    openXrayModal();
  } else if (e.key === 'Escape') {
    closeGearMenu();
    ['modal-xray', 'modal-watchlist', 'modal-tv-chart', 'modal-settings', 'modal-close-trade', 'modal-cloud-sync'].forEach(id => {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        if (id === 'modal-tv-chart') closeChartModal();
        else closeModal(id);
      }
    });
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('calc-level').addEventListener('change', () => { window._userChangedLevel = true; });
  initLanguage();
  updateMarketSessionBadge();
  initTickerTape();
  fetchCryptoPrices();
  setInterval(fetchCryptoPrices, 60000);
  await detectMode();
  applyModeUi();
  initAutoRefresh();
  await loadOverview();
  renderCryptoBar();
  if (STATE.mode === 'cloud') {
    await fetchCloudActionsStatus();
    LAST_ACTIONS_STATUS_AT = Date.now();
  }
  startLiveQuoteLoop();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || STATE.scanning) return;
    const mins = parseInt(document.getElementById('auto-refresh-select').value, 10) || 0;
    if (mins <= 0) return;
    const lastMs = STATE.lastCheckedAt ? STATE.lastCheckedAt.getTime() : 0;
    if (!lastMs || (Date.now() - lastMs) >= mins * 60 * 1000) {
      REFRESH_REMAINING_SEC = mins * 60;
      triggerAutoRefreshTick();
    }
  });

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
