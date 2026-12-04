let STATE = {
  mode: 'local', // 'local' (Python server) | 'cloud' (GitHub Pages static)
  config: null,
  manifest: null,
  cloudRepo: 'elvisvans/us-stock-system',
  workflowFile: 'deploy_and_refresh.yml',
  lastCheckedAt: null,
  lastActionsRun: null,
  risk_status: null,
  analytics: null,
  etf_scan: null,
  vcp_scan: null,
  smallcap_scan: null,
  trades: [],
  vcpFilter: 'ALL',
  lastCalc: null,
  scanning: false,
};

let REFRESH_TIMER = null;
let REFRESH_REMAINING_SEC = 0;
let CLOUD_POLL_TIMER = null;

const LS_KEYS = {
  config: 'us_stock_sys_cloud_config_v1',
  trades: 'us_stock_sys_cloud_trades_v1',
  refreshMin: 'us_stock_sys_refresh_min_v1',
  refreshScope: 'us_stock_sys_refresh_scope_v1',
  ghPat: 'us_stock_sys_gh_pat_v1',
};

const ENGINE_BUCKET_MAP = {
  VCP_SWING: 'core_swing',
  ETF_DEEMER: 'core_swing',
  EP_GAP: 'smallcap',
  SMALLCAP_INTRA: 'smallcap',
};

const DAILY_CHECKLIST_ITEMS = [
  'T-60m (盤前1小時)：按「一鍵即時全掃」或確認自動刷新，核對大盤燈號 (綠/黃/紅) 與 Elder 6% 剩餘額度',
  'T-45m：複製 VCP Watchlist 到 TradingView / 富途快速看圖，精選今日 3–5 檔 Focus List',
  'T-30m：檢查今日 Focus List 未來 5 個交易日內無財報地雷 (Earnings Whispers)',
  'T-20m：在倉位計算器算好股數，於 IBKR 預掛 Buy Stop-Limit ＋ Hard Stop 條件單',
  'T-15m：若有看中小體量爆升股，務必先查 SEC EDGAR 稀釋掃雷 (424B5/S-3)',
  'T+0~T+90m (黃金戰區)：VCP 確認量價共振突破；小盤僅做 5m ORB / 回踩 VWAP，觸及 -2R 立刻停手',
  'T+120m (收尾)：日內小盤倉 (C1) 原則清倉不過夜；獲利達 +1R 之波段倉將止損移至保本 (BE)',
  'T+150m (睡前防線)：確認 IBKR 所有過夜倉皆有 GTC Hard Stop 保護，填寫交易日誌後關機休息',
];

function showToast(msg, ms = 3200) {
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

function fmtHktTime(isoStr, withSeconds = false) {
  if (!isoStr) return '--';
  try {
    const d = new Date(isoStr);
    const opts = {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    };
    if (withSeconds) opts.second = '2-digit';
    return d.toLocaleString('zh-HK', opts) + ' HKT';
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
  if (mins < 45) return { text: `${mins} 分鐘前`, cls: 'fresh' };
  const hrs = diffSec / 3600;
  if (hrs < 4) return { text: `${hrs.toFixed(1)} 小時前`, cls: 'warm' };
  if (hrs < 24) return { text: `${Math.round(hrs)} 小時前`, cls: 'stale' };
  return { text: `${Math.floor(hrs / 24)} 天前`, cls: 'stale' };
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
  if (linkUrl) {
    lk.href = linkUrl;
    lk.classList.remove('hidden');
  } else {
    lk.classList.add('hidden');
  }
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
  try {
    const res = await fetch('./api/health', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      if (j && j.status === 'ok') {
        STATE.mode = 'local';
        return;
      }
    }
  } catch {
    // fallback to static cloud mode
  }
  STATE.mode = 'cloud';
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

  if (STATE.mode === 'cloud') {
    const hasPat = !!localStorage.getItem(LS_KEYS.ghPat);
    badge.textContent = 'GitHub 雲端模式';
    badge.className = 'mode-tag cloud';
    liveBtn.textContent = hasPat ? '🚀 一鍵雲端更新' : '🚀 一鍵雲端更新 (首次設定)';
    demoBtn.classList.add('hidden');
    scopeSel.classList.add('hidden');
    checkBtn.classList.remove('hidden');
    tokBtn.classList.remove('hidden');
    tokBtn.textContent = hasPat ? '🔑 已授權' : '🔑 雲端授權';
    cloudWrap.classList.remove('hidden');
    if (excelBtn) excelBtn.classList.add('hidden');
  } else {
    badge.textContent = '本機即時模式';
    badge.className = 'mode-tag';
    liveBtn.textContent = '🚀 一鍵即時全掃';
    demoBtn.classList.remove('hidden');
    scopeSel.classList.remove('hidden');
    checkBtn.classList.add('hidden');
    tokBtn.classList.add('hidden');
    cloudWrap.classList.add('hidden');
    if (excelBtn) excelBtn.classList.remove('hidden');
  }
}

// =========================================================================
// Client-side Risk & Analytics Engine (mirrors Python backend for Cloud Mode)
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
  if (saved) {
    try { return JSON.parse(saved); } catch {}
  }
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
  try {
    return JSON.parse(localStorage.getItem(LS_KEYS.trades) || '[]');
  } catch {
    return [];
  }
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
// Data Loader (Dual Mode)
// =========================================================================
async function loadOverview() {
  try {
    if (STATE.mode === 'local') {
      const data = await apiJson('./api/overview');
      STATE = { ...STATE, ...data };
    } else {
      const bust = `?t=${Date.now()}`;
      const fetchOpt = async (u) => {
        try { const r = await fetch(u + bust, { cache: 'no-store' }); return r.ok ? await r.json() : null; }
        catch { return null; }
      };
      const [manifest, cfgDef, etf, vcp, sc] = await Promise.all([
        fetchOpt('./data/manifest.json'),
        fetchOpt('./data/config.default.json'),
        fetchOpt('./data/deemer_etf_latest.json'),
        fetchOpt('./data/minervini_vcp_latest.json'),
        fetchOpt('./data/smallcap_radar_latest.json'),
      ]);
      const cfg = loadCloudConfig(cfgDef);
      const trades = loadCloudTrades();
      const regLv = (etf && etf.regime) ? etf.regime.recommended_exposure_level : 2;
      STATE.manifest = manifest;
      if (manifest && manifest.github_repository) STATE.cloudRepo = manifest.github_repository;
      else STATE.cloudRepo = detectCloudRepoFromLocation();
      if (manifest && manifest.workflow_file) STATE.workflowFile = manifest.workflow_file;
      STATE.config = cfg;
      STATE.etf_scan = etf;
      STATE.vcp_scan = vcp;
      STATE.smallcap_scan = sc;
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
// GitHub Actions Live Status & True One-Click Cloud Scan Trigger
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
  const wf = STATE.workflowFile || 'deploy_and_refresh.yml';
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${wf}/runs?per_page=3&_=${Date.now()}`;
  const badge = document.getElementById('cloud-actions-badge');
  try {
    let res = await fetch(url, { headers: getGhHeaders(true), cache: 'no-store' });
    if (res.status === 401) {
      // Retry without auth for public repo read
      res = await fetch(url, { headers: getGhHeaders(false), cache: 'no-store' });
    }
    if (!res.ok) {
      badge.textContent = '雲端排程：API 限流 (可點擊查看)';
      badge.href = `https://github.com/${repo}/actions`;
      badge.className = 'actions-link';
      return null;
    }
    const data = await res.json();
    const run = (data.workflow_runs || [])[0] || null;
    STATE.lastActionsRun = run;
    renderCloudActionsBadge(run, repo);
    if (run && (run.status === 'in_progress' || run.status === 'queued') && !CLOUD_POLL_TIMER) {
      startCloudRunPolling(getLatestDataTimestamp(), run.id);
    }
    return run;
  } catch {
    badge.textContent = '雲端排程：無法連線 GitHub API';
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
    badge.textContent = run.status === 'queued'
      ? `⏳ 雲端排隊中 (${sec}s)`
      : `🔄 雲端掃描執行中 (${sec}s)...`;
    badge.className = 'actions-link running';
  } else if (run.conclusion === 'success') {
    badge.textContent = `🟢 雲端上次執行：成功 (${fmtHktTime(run.updated_at).replace(' HKT', '')})`;
    badge.className = 'actions-link ok';
  } else {
    badge.textContent = `🔴 雲端上次執行：${run.conclusion || run.status} (點擊查看)`;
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
    const newTs = getLatestDataTimestamp();
    if (userInitiated) {
      if (newTs && newTs !== prevTs) {
        showToast(`✅ 已載入最新雲端美股數據（${fmtHktTime(newTs)}）！`, 4500);
      } else {
        showToast(`已於 ${fmtHktClock(STATE.lastCheckedAt)} 檢查：目前仍是 ${fmtHktTime(newTs)} 快照，欲重抓即時行情請按「🚀 一鍵雲端更新」。`, 5000);
      }
    }
  } finally {
    if (btn && userInitiated) { btn.disabled = false; btn.textContent = '↻ 檢查快照'; }
  }
}

function onPrimaryScanClick() {
  if (STATE.mode === 'local') {
    runAllScans(false);
    return;
  }
  const pat = localStorage.getItem(LS_KEYS.ghPat);
  if (pat) {
    triggerGithubWorkflowDispatch();
  } else {
    openCloudSyncModal();
  }
}

function openCloudSyncModal() {
  const pat = localStorage.getItem(LS_KEYS.ghPat) || '';
  document.getElementById('cloud-pat-input').value = pat;
  document.getElementById('cloud-pat-status').textContent = pat
    ? '✓ 目前已儲存 Token（僅存於本機瀏覽器），可直接按「儲存並立即雲端掃描」。'
    : '尚未設定 Token。設定一次後，以後只要按「🚀 一鍵雲端更新」即可全自動重抓最新美股數據。';
  document.getElementById('btn-clear-pat').classList.toggle('hidden', !pat);
  document.getElementById('modal-cloud-sync').classList.remove('hidden');
}

function clearCloudPat() {
  localStorage.removeItem(LS_KEYS.ghPat);
  applyModeUi();
  closeModal('modal-cloud-sync');
  showToast('已從本機瀏覽器清除 GitHub Token。');
}

async function savePatAndTriggerScan() {
  const val = (document.getElementById('cloud-pat-input').value || '').trim();
  if (!val) {
    showToast('請貼上 GitHub Fine-grained Token，或按左側「免 Token 手動觸發」按鈕。');
    return;
  }
  localStorage.setItem(LS_KEYS.ghPat, val);
  applyModeUi();
  closeModal('modal-cloud-sync');
  await triggerGithubWorkflowDispatch();
}

function openGithubActionsAndWatch() {
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const wf = STATE.workflowFile || 'deploy_and_refresh.yml';
  closeModal('modal-cloud-sync');
  window.open(`https://github.com/${repo}/actions/workflows/${wf}`, '_blank');
  const prevTs = getLatestDataTimestamp();
  showSyncBanner('👀 已開啟 GitHub Actions 監聽模式：請在新分頁按「Run workflow」，此頁面將自動追蹤進度並在完成後自動更新數據...', '', `https://github.com/${repo}/actions/workflows/${wf}`);
  startCloudRunPolling(prevTs, null, Date.now());
}

async function triggerGithubWorkflowDispatch() {
  const pat = localStorage.getItem(LS_KEYS.ghPat);
  if (!pat) { openCloudSyncModal(); return; }
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const wf = STATE.workflowFile || 'deploy_and_refresh.yml';
  const prevTs = getLatestDataTimestamp();
  const btn = document.getElementById('btn-scan-live');
  btn.disabled = true;
  STATE.scanning = true;
  showSyncBanner('🚀 正在向 GitHub 雲端送出三引擎掃描指令...', '', `https://github.com/${repo}/actions`);

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`, {
      method: 'POST',
      headers: {
        ...getGhHeaders(true),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (res.status === 204) {
      showSyncBanner('⏳ 雲端掃描指令已送達！等待 GitHub Runner 啟動（通常 5–15 秒）...', '', `https://github.com/${repo}/actions`);
      startCloudRunPolling(prevTs, null, Date.now());
    } else if (res.status === 401 || res.status === 403) {
      STATE.scanning = false;
      btn.disabled = false;
      showSyncBanner('❌ Token 驗證失敗或權限不足：請確認 Fine-grained Token 已勾選 us-stock-system 的 Actions: Read and write 權限。', 'error');
      openCloudSyncModal();
    } else {
      const txt = await res.text();
      STATE.scanning = false;
      btn.disabled = false;
      showSyncBanner(`❌ 觸發失敗 (HTTP ${res.status})：${txt.slice(0, 120)}`, 'error');
    }
  } catch (err) {
    STATE.scanning = false;
    btn.disabled = false;
    showSyncBanner('❌ 無法連線 GitHub API：' + err.message, 'error');
  }
}

function startCloudRunPolling(prevTs, knownRunId = null, triggeredAtMs = Date.now()) {
  clearInterval(CLOUD_POLL_TIMER);
  const repo = STATE.cloudRepo || detectCloudRepoFromLocation();
  const btn = document.getElementById('btn-scan-live');
  let phase = 'actions'; // 'actions' -> 'pages_wait'
  let completedAtMs = 0;

  CLOUD_POLL_TIMER = setInterval(async () => {
    const elapsedSec = Math.max(1, Math.floor((Date.now() - triggeredAtMs) / 1000));
    if (elapsedSec > 360) {
      clearInterval(CLOUD_POLL_TIMER);
      CLOUD_POLL_TIMER = null;
      STATE.scanning = false;
      if (btn) btn.disabled = false;
      showSyncBanner('⏱ 監聽逾時，請直接點右側查看 GitHub Actions 執行進度。', 'error', `https://github.com/${repo}/actions`);
      return;
    }

    if (phase === 'actions') {
      const run = await fetchCloudActionsStatus();
      if (!run) return;
      const runCreatedMs = new Date(run.created_at).getTime();
      const isTargetRun = (knownRunId && run.id === knownRunId) || (runCreatedMs >= triggeredAtMs - 15000);
      if (!isTargetRun) {
        showSyncBanner(`⏳ 等待 GitHub 接收新掃描任務 (${elapsedSec}s)...`, '', `https://github.com/${repo}/actions`);
        return;
      }
      if (run.status === 'queued') {
        showSyncBanner(`⏳ 雲端排隊啟動中 (${elapsedSec}s)...`, '', run.html_url);
      } else if (run.status === 'in_progress') {
        showSyncBanner(`⚙️ GitHub 雲端正在掃描 Deemer ETF ＋ Minervini VCP ＋ 小盤雷達 (${elapsedSec}s)...`, '', run.html_url);
      } else if (run.status === 'completed') {
        if (run.conclusion === 'success') {
          phase = 'pages_wait';
          completedAtMs = Date.now();
          showSyncBanner(`📦 掃描與部署完成！正在等待 GitHub Pages CDN 更新最新數據 (${elapsedSec}s)...`, '', run.html_url);
        } else {
          clearInterval(CLOUD_POLL_TIMER);
          CLOUD_POLL_TIMER = null;
          STATE.scanning = false;
          if (btn) btn.disabled = false;
          showSyncBanner(`❌ 雲端掃描失敗 (${run.conclusion})，請點右側查看錯誤日誌。`, 'error', run.html_url);
        }
      }
    } else if (phase === 'pages_wait') {
      await loadOverview();
      const curTs = getLatestDataTimestamp();
      const waitedCdn = Math.floor((Date.now() - completedAtMs) / 1000);
      if ((curTs && curTs !== prevTs) || waitedCdn > 45) {
        clearInterval(CLOUD_POLL_TIMER);
        CLOUD_POLL_TIMER = null;
        STATE.scanning = false;
        if (btn) btn.disabled = false;
        showSyncBanner(`✅ 雲端掃描更新完成！最新數據時間：${fmtHktTime(curTs)}`, 'done');
        showToast(`✅ 已自動更新至最新美股掃描數據（${fmtHktTime(curTs)}）！`, 5000);
      }
    }
  }, 5000);
}

// =========================================================================
// Auto-Refresh Engine (Works in both Local and Cloud modes!)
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
  if (mins <= 0) {
    cdEl.textContent = 'OFF';
    return;
  }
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
  const cdEl = document.getElementById('refresh-countdown');
  const m = Math.floor(REFRESH_REMAINING_SEC / 60);
  const s = REFRESH_REMAINING_SEC % 60;
  cdEl.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function triggerAutoRefreshTick() {
  if (STATE.scanning) return;
  if (STATE.mode === 'cloud') {
    const prevTs = getLatestDataTimestamp();
    await loadOverview();
    await fetchCloudActionsStatus();
    const newTs = getLatestDataTimestamp();
    if (newTs && newTs !== prevTs) {
      showToast(`✅ 自動刷新已拉取到最新雲端數據（${fmtHktTime(newTs)}）！`, 4500);
    }
    return;
  }
  const scope = document.getElementById('auto-refresh-scope').value;
  STATE.scanning = true;
  showSyncBanner(scope === 'smallcap' ? '🔄 自動刷新中：更新小盤爆升雷達...' : '🔄 自動刷新中：重新掃描三引擎最新美股行情...');
  try {
    if (scope === 'smallcap') {
      await apiJson('./api/scan/smallcap', { method: 'POST', body: JSON.stringify({ demo: false }) });
    } else {
      await apiJson('./api/scan/all', { method: 'POST', body: JSON.stringify({ demo: false, force_refresh: true }) });
    }
    await loadOverview();
    showSyncBanner(`✅ 自動刷新完成！最新數據時間：${fmtHktTime(getLatestDataTimestamp())}`, 'done');
    showToast('自動刷新完成！');
  } catch (e) {
    showSyncBanner('⚠️ 自動刷新暫時失敗，將於下個週期重試。', 'error');
  } finally {
    STATE.scanning = false;
  }
}

// =========================================================================
// Rendering
// =========================================================================
function renderAll() {
  renderTopBar();
  renderOverviewTab();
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
    pillReg.textContent = `大盤：${reg.light_zh} (${reg.score})`;
    pillReg.className = `pill ${reg.light === 'GREEN' ? 'pill-green' : reg.light === 'YELLOW' ? 'pill-amber' : 'pill-red'}`;
  }

  const cs = STATE.risk_status && STATE.risk_status.core_swing;
  const sc = STATE.risk_status && STATE.risk_status.smallcap;
  if (cs) {
    const pe = document.getElementById('pill-elder');
    pe.textContent = `Elder 6% 熱度：${cs.elder_heat_pct}% / ${cs.elder_limit_pct}%`;
    pe.className = `pill ${cs.elder_status === 'OK' ? 'pill-green' : cs.elder_status === 'WARNING' ? 'pill-amber' : 'pill-red'}`;
    const lvlSel = document.getElementById('calc-level');
    if (lvlSel && !window._userChangedLevel) lvlSel.value = String(cs.effective_exposure_level);
  }
  if (sc) {
    const ps = document.getElementById('pill-smallcap');
    ps.textContent = `小盤日損：${sc.daily_r > 0 ? '+' : ''}${sc.daily_r}R`;
    ps.className = `pill ${sc.status === 'OK' ? 'pill-green' : 'pill-red'}`;
  }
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
    tbody.innerHTML = '<tr><td colspan="16" class="muted">尚未取得 ETF 掃描數據。</td></tr>';
    return;
  }
  document.getElementById('etf-asof').textContent = `資料日期：${scan.data_as_of || '--'} (${(scan.mode || '').toUpperCase()})`;

  ddBox.innerHTML = (scan.down_day_leaders || []).map(r => `
    <div class="dd-chip">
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
  document.getElementById('vcp-summary-text').textContent =
    `掃描 ${scan.total_scanned} 檔 → Stage-2 通過 ${scan.stage2_passed} 檔 → 貼近樞紐/突破 ${scan.actionable_count} 檔 (${(scan.mode || '').toUpperCase()})`;

  const f = STATE.vcpFilter;
  const list = scan.candidates.filter(c => {
    if (f === 'ACTIONABLE') return c.setup_status.startsWith('NEAR_PIVOT') || c.setup_status.startsWith('BREAKING_OUT');
    if (f === 'SECTOR') return c.sector_aligned;
    if (f === 'TIGHT8') return c.stop_within_8pct && c.vol_dryup_ratio <= 0.85;
    return true;
  });

  tbody.innerHTML = list.map(c => {
    const gCls = c.grade.startsWith('A+') ? 'badge-green' : c.grade.startsWith('A') ? 'badge-blue' : c.grade.startsWith('B') ? 'badge-amber' : 'badge-neutral';
    const stopCls = c.stop_dist_pct <= 5 ? 'pos' : c.stop_dist_pct <= 8 ? '' : 'neg';
    return `
      <tr>
        <td><strong>${c.symbol}</strong><div class="small-note">${c.theme || ''}</div></td>
        <td><span class="badge ${gCls}">${c.grade}</span></td>
        <td><strong>${c.vcp_score}</strong></td>
        <td>${c.rs_rank}</td>
        <td>${c.template_score}</td>
        <td>${c.sector_etf} ${c.sector_aligned ? '<span class="badge badge-green">★強勢</span>' : ''}</td>
        <td>$${c.price.toFixed(2)}</td>
        <td>${c.setup_status}</td>
        <td>${c.contractions}</td>
        <td class="${c.vol_dryup_ratio <= 0.70 ? 'pos' : ''}">${c.vol_dryup_ratio}x</td>
        <td><strong>$${c.pivot_buy.toFixed(2)}</strong> <span class="muted">(${fmtPct(c.dist_to_pivot_pct)})</span></td>
        <td class="${stopCls}">$${c.suggested_stop.toFixed(2)} (${c.stop_dist_pct}%)</td>
        <td>$${c.target_2r} / $${c.target_3r}</td>
        <td><button class="btn btn-sm btn-primary" onclick="sendToCalc('${c.symbol}', 'VCP_SWING', ${c.pivot_buy}, ${c.suggested_stop})">算倉 →</button></td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="14" class="muted">此篩選條件下無候選標的。</td></tr>';
}

function renderSmallCapCards() {
  const scan = STATE.smallcap_scan;
  const box = document.getElementById('smallcap-cards');
  if (!scan || !scan.movers || !scan.movers.length) {
    box.innerHTML = '<div class="card"><p class="muted">目前尚無小體量爆升候選股。</p></div>';
    return;
  }

  box.innerHTML = scan.movers.map(m => {
    const dil = m.dilution || {};
    const dCls = dil.risk_level === 'HIGH' ? 'badge-red' : dil.risk_level === 'MEDIUM' ? 'badge-amber' : dil.risk_level === 'LOW' ? 'badge-green' : 'badge-neutral';
    const estStop = (m.price * 0.92).toFixed(2);
    const engineChoice = (m.setup_type || '').startsWith('C2') ? 'EP_GAP' : 'SMALLCAP_INTRA';
    const filingsHtml = (dil.filings || []).slice(0, 3).map(f =>
      `<div>• [${f.form}] ${f.date} (${f.days_ago}天前) — ${f.description}</div>`
    ).join('');
    const newsHtml = (m.news || []).map(n => `<li>${n.title} <span class="muted">(${n.publisher})</span></li>`).join('');
    const warnHtml = (m.checklist_warnings || []).map(w => `<div class="sc-warn">⚠ ${w}</div>`).join('');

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
          <div class="sc-price">$${Number(m.price).toFixed(2)} <span class="${m.change_pct >= 0 ? 'pos' : 'neg'}">${fmtPct(m.change_pct)}</span></div>
          <div class="muted">RVOL: <strong>${m.rvol}x</strong> ｜ 市值: ${m.market_cap_m ? `$${m.market_cap_m}M` : 'N/A'}</div>
        </div>
        <div style="margin-bottom:8px">
          <span class="badge ${dCls}">SEC 稀釋防線：${dil.risk_level || 'UNKNOWN'}</span>
          <div class="small-note">${dil.label_zh || ''} ${dil.edgar_url ? `<a href="${dil.edgar_url}" target="_blank">查看 EDGAR</a>` : ''}</div>
          ${filingsHtml ? `<div class="small-note" style="color:#fca5a5">${filingsHtml}</div>` : ''}
        </div>
        <div class="small-note"><strong>操作建議：</strong>${m.setup_action}</div>
        ${newsHtml ? `<ul class="sc-news">${newsHtml}</ul>` : ''}
        ${warnHtml}
        <div style="margin-top:12px;text-align:right">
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
    const bg = w.level === 'red' ? 'var(--red-bg)' : w.level === 'amber' ? 'var(--amber-bg)' : 'var(--blue-bg)';
    const col = w.level === 'red' ? '#fca5a5' : w.level === 'amber' ? '#fcd34d' : '#93c5fd';
    return `<div style="padding:7px 10px;margin:6px 0;border-radius:6px;background:${bg};color:${col};font-size:12px">• ${w.text}</div>`;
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
    showToast('請先完成有效的倉位計算！');
    return;
  }
  const c = STATE.lastCalc;
  const sym = (document.getElementById('calc-symbol').value || '').trim().toUpperCase();
  if (!sym) { showToast('請輸入股票代號！'); return; }
  const grade = document.getElementById('calc-grade').value;
  const payload = {
    symbol: sym,
    engine_type: c.engine_type,
    bucket: c.bucket,
    broker: c.broker,
    entry_price: c.entry_price,
    initial_stop: c.stop_price,
    current_stop: c.stop_price,
    shares: c.recommended_shares,
    setup_grade: grade,
    discipline_ok: grade !== 'FOMO',
    notes: document.getElementById('calc-notes').value || '',
  };

  if (STATE.mode === 'local') {
    await apiJson('./api/trades', { method: 'POST', body: JSON.stringify(payload) });
  } else {
    const trades = loadCloudTrades();
    const id = trades.length ? Math.max(...trades.map(t => t.id)) + 1 : 1;
    trades.unshift({
      id,
      ...payload,
      status: 'OPEN',
      entry_date: new Date().toISOString().slice(0, 10),
      exit_date: null,
      exit_price: null,
      initial_risk_usd: Math.round(Math.abs(payload.entry_price - payload.initial_stop) * payload.shares * 100) / 100,
      realized_pnl: 0,
      return_pct: 0,
      r_multiple: 0,
      rule_violation: '',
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
    svg.innerHTML = `<text x="280" y="80" text-anchor="middle" fill="#64748b" font-size="13">完成第一筆平倉後，自動繪製累積 R 資金曲線</text>`;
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
  const strokeCol = lastVal >= 0 ? '#10b981' : '#ef4444';

  svg.innerHTML = `
    <line x1="${pad}" y1="${zeroY.toFixed(1)}" x2="${W - pad}" y2="${zeroY.toFixed(1)}" stroke="#334155" stroke-dasharray="4 4" stroke-width="1" />
    <path d="${pathD}" fill="none" stroke="${strokeCol}" stroke-width="2.5" />
    ${coords.slice(1).map((p, idx) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="${strokeCol}"><title>${points[idx].symbol}: ${points[idx].r_multiple}R</title></circle>`).join('')}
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
  showToast('已將止損上移至成本保本，Elder 6% 未保護風險已即時釋放！');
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
    status: 'CLOSED',
    exit_price: exitPrice,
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
  if (STATE.mode === 'local') {
    await apiJson(`./api/trades/${id}`, { method: 'DELETE' });
  } else {
    saveCloudTrades(loadCloudTrades().filter(t => t.id !== id));
  }
  await loadOverview();
}

function exportJournalCsvAction() {
  if (STATE.mode === 'local') {
    window.location.href = './api/export/csv';
    return;
  }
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
// Scanner Actions
// =========================================================================
async function runAllScans(demo) {
  if (STATE.mode === 'cloud') {
    onPrimaryScanClick();
    return;
  }
  const b1 = document.getElementById('btn-scan-live');
  const b2 = document.getElementById('btn-scan-demo');
  b1.disabled = b2.disabled = true;
  STATE.scanning = true;
  showSyncBanner(demo ? '⚙️ 正在產生三引擎示範數據...' : '🚀 正在即時掃描 Deemer ETF ＋ Minervini VCP ＋ 小盤雷達（約 15–30 秒）...');
  try {
    const res = await apiJson('./api/scan/all', { method: 'POST', body: JSON.stringify({ demo, force_refresh: !demo }) });
    await loadOverview();
    if (res.etf && res.etf.status !== 'ok') {
      showSyncBanner('⚠️ 即時行情連線失敗，可先用「示範掃描」預覽系統。', 'error');
    } else {
      showSyncBanner(`✅ ${demo ? '示範數據' : '三引擎即時掃描'}完成！最新時間：${fmtHktTime(getLatestDataTimestamp())}`, 'done');
      showToast(demo ? '示範數據掃描完成！' : '三引擎即時掃描全部完成！');
    }
  } finally {
    STATE.scanning = false;
    b1.disabled = b2.disabled = false;
  }
}

async function runEtfScan(force, demo) {
  if (STATE.mode === 'cloud') { await runAllScans(false); return; }
  showToast('正在掃描 Walter Deemer 75 檔 ETF...', 12000);
  const res = await apiJson('./api/scan/etf', { method: 'POST', body: JSON.stringify({ force_refresh: force, demo }) });
  await loadOverview();
  showToast(res.status === 'ok' ? 'ETF 掃描完成！' : (res.message || '掃描失敗'));
}

async function runVcpScan(demo) {
  if (STATE.mode === 'cloud') { await runAllScans(false); return; }
  const expand = document.getElementById('vcp-expand-finviz').checked;
  const custom = document.getElementById('vcp-custom-syms').value;
  showToast('正在掃描 Minervini Stage-2 與 VCP 收縮型態...', 15000);
  await apiJson('./api/scan/vcp', {
    method: 'POST',
    body: JSON.stringify({ expand_finviz: expand, custom_symbols: custom, demo }),
  });
  await loadOverview();
  showToast('VCP 掃描完成！');
}

async function runSmallCapScan(demo) {
  if (STATE.mode === 'cloud') { await runAllScans(false); return; }
  showToast('正在掃描小體量爆升股並執行 SEC EDGAR 稀釋檢核...', 15000);
  await apiJson('./api/scan/smallcap', { method: 'POST', body: JSON.stringify({ demo }) });
  await loadOverview();
  showToast('小盤爆升雷達更新完成！');
}

async function runSmallCapCustom() {
  const syms = document.getElementById('sc-custom-syms').value.trim();
  if (!syms) { showToast('請輸入至少一個代號！'); return; }
  if (STATE.mode === 'cloud') {
    window.open(`https://finviz.com/quote.ashx?t=${encodeURIComponent(syms.split(',')[0].trim().toUpperCase())}`, '_blank');
    showToast('雲端靜態模式已開啟 Finviz 報價頁；深查多股請使用本機版！');
    return;
  }
  showToast(`正在深查 ${syms} 報價、催化新聞與 SEC 稀釋檔案...`, 15000);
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
    box.innerHTML = `雲端靜態模式受瀏覽器 CORS 限制，請直接點此檢視 <strong>${sym}</strong> 的 <a href="${url}" target="_blank">SEC EDGAR 官方 424B5 / S-3 檔案頁 ↗</a>（或在本機模式自動解析）。`;
    return;
  }
  box.innerHTML = `正在向 SEC EDGAR 查詢 <strong>${sym}</strong> 過去一年增發與貨架註冊紀錄...`;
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
  if (kind === 'etf' && STATE.etf_scan && STATE.etf_scan.rankings) {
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
  showToast(STATE.mode === 'cloud' ? '已私密儲存於本機瀏覽器！' : '已儲存帳戶與風控設定！');
  await loadOverview();
  runRiskCalc();
}

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('calc-level').addEventListener('change', () => { window._userChangedLevel = true; });
  await detectMode();
  applyModeUi();
  initAutoRefresh();
  await loadOverview();
  if (STATE.mode === 'cloud') {
    await fetchCloudActionsStatus();
  }
  // Keep relative data-age badge fresh every 15 seconds
  setInterval(() => {
    const age = computeAgeInfo(getLatestDataTimestamp());
    const ageEl = document.getElementById('data-age-badge');
    if (ageEl) {
      ageEl.textContent = age.text;
      ageEl.className = `age-pill ${age.cls}`;
    }
  }, 15000);
});
