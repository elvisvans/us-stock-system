import type { AccountConfig, Lang, TradeRecord } from '../types/trading';

export const ENGINE_BUCKET_MAP: Record<string, 'core_swing' | 'smallcap'> = {
  VCP_SWING: 'core_swing',
  ETF_DEEMER: 'core_swing',
  EP_GAP: 'smallcap',
  SMALLCAP_INTRA: 'smallcap',
};

export function defaultAccountConfig(): AccountConfig {
  return {
    account: {
      total_equity_usd: 100000,
      core_swing_broker: 'IBKR',
      core_swing_allocation_pct: 85,
      core_swing_equity_usd: 85000,
      smallcap_broker: 'FUTU',
      smallcap_allocation_pct: 15,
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
        { level: 0, name: 'DEFENSE', max_invested_pct: 15, risk_multiplier: 0.5 },
        { level: 1, name: 'PILOT', max_invested_pct: 35, risk_multiplier: 0.5 },
        { level: 2, name: 'STANDARD', max_invested_pct: 75, risk_multiplier: 1.0 },
        { level: 3, name: 'FULL_THROTTLE', max_invested_pct: 100, risk_multiplier: 1.25 },
      ],
    },
  };
}

export function fmtUsd(v: number | null | undefined): string {
  const num = Number(v || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function fmtCompactUsd(v: number | null | undefined): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

export function fmtPct(v: number | null | undefined): string {
  const num = Number(v || 0);
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
}

export function fmtHktTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '--';
  try {
    return (
      new Date(isoStr).toLocaleString('zh-HK', {
        timeZone: 'Asia/Hong_Kong',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }) + ' HKT'
    );
  } catch {
    return isoStr;
  }
}

export function fmtHktShort(isoStr: string | null | undefined): string {
  if (!isoStr) return '--';
  try {
    return new Date(isoStr).toLocaleString('zh-HK', {
      timeZone: 'Asia/Hong_Kong',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return isoStr;
  }
}

export function computeUsMarketSession() {
  try {
    const now = new Date();
    const parts: Record<string, string> = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(now)
      .forEach((p) => {
        parts[p.type] = p.value;
      });
    const wd = parts.weekday;
    const h = parseInt(parts.hour, 10) % 24;
    const m = parseInt(parts.minute, 10);
    const mins = h * 60 + m;
    const etClock = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ET`;
    const nyDate = now.toLocaleDateString('en-US', {
      timeZone: 'America/New_York',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });

    if (wd === 'Sat' || wd === 'Sun') {
      return { code: 'CLOSED', label: `WEEKEND CLOSED · ${etClock}`, cls: 'neutral', nyDate, etClock };
    }
    if (mins >= 570 && mins < 960) {
      return { code: 'REGULAR', label: `MARKET LIVE · ${etClock}`, cls: 'live', nyDate, etClock };
    }
    if (mins >= 240 && mins < 570) {
      const rem = 570 - mins;
      return {
        code: 'PRE',
        label: `PRE-MARKET · OPEN IN ${Math.floor(rem / 60)}H${rem % 60}M`,
        cls: 'pre',
        nyDate,
        etClock,
      };
    }
    if (mins >= 960 && mins < 1200) {
      return { code: 'POST', label: `AFTER-HOURS · ${etClock}`, cls: 'post', nyDate, etClock };
    }
    return { code: 'OVERNIGHT', label: `OVERNIGHT · ${etClock}`, cls: 'post', nyDate, etClock };
  } catch {
    return { code: 'UNKNOWN', label: 'NEW YORK', cls: 'neutral', nyDate: '--', etClock: '--:-- ET' };
  }
}

export function calcPositionClientSide(
  payload: {
    symbol: string;
    engine_type: string;
    entry_price: number;
    stop_price: number;
    exposure_level: number;
    risk_pct_override?: number | null;
  },
  cfg: AccountConfig,
  lang: Lang = 'zh'
) {
  const acct = cfg.account;
  const eng = (payload.engine_type || 'VCP_SWING').toUpperCase();
  const bucket = ENGINE_BUCKET_MAP[eng] || 'core_swing';
  const totalEq = Number(acct.total_equity_usd);
  const isSmall = bucket === 'smallcap';
  const bucketEq = Number(isSmall ? acct.smallcap_equity_usd : acct.core_swing_equity_usd);
  const broker = isSmall ? acct.smallcap_broker || 'FUTU' : acct.core_swing_broker || 'IBKR';
  const rules = isSmall ? cfg.risk_rules.smallcap : cfg.risk_rules.core_swing;

  const entry = Number(payload.entry_price);
  const stop = Number(payload.stop_price);
  if (!entry || !stop || stop >= entry) {
    return { status: 'error' as const, message: lang === 'en' ? 'Entry must exceed stop (> 0).' : '進場價必須大於止損價，且均須 > 0。' };
  }

  const lvInfo =
    cfg.progressive_exposure.levels.find((l) => l.level === payload.exposure_level) ||
    cfg.progressive_exposure.levels[2] || { risk_multiplier: 1.0 };
  const peMult = isSmall ? 1.0 : Number(lvInfo.risk_multiplier || 1.0);
  const riskPerShare = entry - stop;
  const stopDistPct = (riskPerShare / entry) * 100;
  const baseRiskPct =
    payload.risk_pct_override != null && Number.isFinite(payload.risk_pct_override)
      ? payload.risk_pct_override
      : rules.default_risk_per_trade_pct_of_bucket;
  const effRiskPct = Math.round(baseRiskPct * peMult * 1000) / 1000;
  let targetRiskUsd = bucketEq * (effRiskPct / 100);

  const warnings: Array<{ level: 'red' | 'amber' | 'info'; text: string }> = [];
  if (isSmall) {
    const maxTotRisk = totalEq * (cfg.risk_rules.smallcap.max_risk_per_trade_pct_of_total_equity / 100);
    if (targetRiskUsd > maxTotRisk) {
      targetRiskUsd = maxTotRisk;
      warnings.push({
        level: 'amber',
        text: lang === 'en'
          ? `Capped at small-cap total equity limit (${fmtUsd(maxTotRisk)}).`
          : `已觸及小盤單筆總資金上限 (${fmtUsd(maxTotRisk)})，自動壓低風險金額。`,
      });
    }
  }

  const maxPosPct = isSmall
    ? cfg.risk_rules.smallcap.max_single_position_pct_of_bucket
    : eng === 'ETF_DEEMER'
      ? cfg.risk_rules.core_swing.max_etf_position_pct_of_bucket
      : cfg.risk_rules.core_swing.max_single_position_pct_of_bucket;

  const sharesByRisk = Math.floor(targetRiskUsd / riskPerShare + 1e-9);
  const sharesByCap = Math.floor((bucketEq * (maxPosPct / 100)) / entry + 1e-9);
  const recShares = Math.max(0, Math.min(sharesByRisk, sharesByCap));
  const posUsd = Math.round(recShares * entry * 100) / 100;
  const riskUsd = Math.round(recShares * riskPerShare * 100) / 100;

  let blocked = false;
  if (stopDistPct > rules.max_stop_distance_pct) {
    blocked = true;
    warnings.push({
      level: 'red',
      text: lang === 'en'
        ? `Stop distance ${stopDistPct.toFixed(2)}% exceeds ${rules.max_stop_distance_pct}% hard cap!`
        : `止損距離 ${stopDistPct.toFixed(2)}% 超過硬上限 ${rules.max_stop_distance_pct}%！`,
    });
  }
  if (payload.exposure_level === 0 && !isSmall) {
    warnings.push({
      level: 'red',
      text: lang === 'en'
        ? 'Level 0 Defensive Cash — avoid opening new breakout positions.'
        : '目前處於 Level 0 防守現金模式，不建議開立新突破倉位！',
    });
  }

  return {
    status: 'ok' as const,
    blocked,
    symbol: (payload.symbol || 'TICKER').toUpperCase(),
    engine_type: eng,
    bucket,
    broker,
    entry_price: Math.round(entry * 100) / 100,
    stop_price: Math.round(stop * 100) / 100,
    stop_dist_pct: Math.round(stopDistPct * 100) / 100,
    recommended_shares: recShares,
    position_usd: posUsd,
    position_pct_of_bucket: bucketEq > 0 ? Math.round((posUsd / bucketEq) * 10000) / 100 : 0,
    dollar_risk_usd: riskUsd,
    risk_pct_of_bucket: bucketEq > 0 ? Math.round((riskUsd / bucketEq) * 10000) / 100 : 0,
    risk_pct_of_total: totalEq > 0 ? Math.round((riskUsd / totalEq) * 10000) / 100 : 0,
    target_1r: Math.round((entry + riskPerShare) * 100) / 100,
    target_1_5r: Math.round((entry + 1.5 * riskPerShare) * 100) / 100,
    target_2r: Math.round((entry + 2 * riskPerShare) * 100) / 100,
    target_3r: Math.round((entry + 3 * riskPerShare) * 100) / 100,
    warnings,
  };
}

export function evaluateRiskStatus(trades: TradeRecord[], cfg: AccountConfig, regimeLevel: number) {
  const acct = cfg.account;
  const coreEq = Number(acct.core_swing_equity_usd);
  const smallEq = Number(acct.smallcap_equity_usd);
  const now = new Date();
  const monthPrefix = now.toISOString().slice(0, 7);
  const todayStr = now.toISOString().slice(0, 10);

  let coreExp = 0;
  let coreRisk = 0;
  let coreOpen = 0;
  let coreMonthPnl = 0;
  let scOpen = 0;
  let scDailyR = 0;
  let scWeeklyR = 0;
  let scMonthPnl = 0;

  for (const t of trades) {
    const b = t.bucket || ENGINE_BUCKET_MAP[t.engine_type] || 'core_swing';
    if (t.status === 'OPEN') {
      const pv = Number(t.entry_price) * Number(t.shares);
      const rk = Math.max(0, (Number(t.entry_price) - Number(t.current_stop)) * Number(t.shares));
      if (b === 'smallcap') scOpen += 1;
      else {
        coreExp += pv;
        coreRisk += rk;
        coreOpen += 1;
      }
    } else if (t.status === 'CLOSED') {
      const d = String(t.exit_date || t.entry_date || '');
      if (b === 'smallcap') {
        if (d.startsWith(monthPrefix)) scMonthPnl += Number(t.realized_pnl || 0);
        if (d.slice(0, 10) === todayStr) scDailyR += Number(t.r_multiple || 0);
        scWeeklyR += Number(t.r_multiple || 0);
      } else if (d.startsWith(monthPrefix)) {
        coreMonthPnl += Number(t.realized_pnl || 0);
      }
    }
  }

  const heatUsd = Math.max(0, -coreMonthPnl) + coreRisk;
  const heatPct = coreEq > 0 ? Math.round((heatUsd / coreEq) * 10000) / 100 : 0;
  const limitPct = cfg.risk_rules.core_swing.elder_monthly_max_drawdown_pct;
  const remUsd = Math.max(0, Math.round((coreEq * (limitPct / 100) - heatUsd) * 100) / 100);

  const elderStatus = heatPct >= limitPct ? 'LOCKED' : heatPct >= limitPct * 0.67 ? 'WARNING' : 'OK';
  const effLv = elderStatus === 'LOCKED' ? 0 : elderStatus === 'WARNING' ? Math.min(regimeLevel, 1) : regimeLevel;
  const lvMeta =
    cfg.progressive_exposure.levels.find((l) => l.level === effLv) || cfg.progressive_exposure.levels[2];

  return {
    core_swing: {
      broker: acct.core_swing_broker,
      equity_usd: coreEq,
      open_positions: coreOpen,
      max_positions: cfg.risk_rules.core_swing.max_concurrent_positions,
      invested_pct: coreEq > 0 ? Math.round((coreExp / coreEq) * 1000) / 10 : 0,
      allowed_max_invested_pct: lvMeta.max_invested_pct,
      open_risk_usd: Math.round(coreRisk * 100) / 100,
      monthly_realized_pnl_usd: Math.round(coreMonthPnl * 100) / 100,
      elder_heat_pct: heatPct,
      elder_limit_pct: limitPct,
      elder_remaining_usd: remUsd,
      elder_status: elderStatus,
      effective_exposure_level: effLv,
      risk_multiplier: lvMeta.risk_multiplier,
    },
    smallcap: {
      broker: acct.smallcap_broker,
      equity_usd: smallEq,
      open_positions: scOpen,
      max_positions: cfg.risk_rules.smallcap.max_concurrent_positions,
      daily_r: Math.round(scDailyR * 100) / 100,
      weekly_r: Math.round(scWeeklyR * 100) / 100,
      monthly_realized_pnl_usd: Math.round(scMonthPnl * 100) / 100,
      status: scDailyR <= -2 || scWeeklyR <= -5 ? 'LOCKED' : 'OK',
    },
  };
}
