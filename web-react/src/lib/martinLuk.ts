import type { BuyPick, LukTier, TerminalData } from '../types/trading';

export interface BrokenLeaderItem {
  symbol: string;
  price: number;
  ret_1d: number;
  rs_rank: number;
  dist_21ema_pct: number;
  dist_50sma_pct: number;
  avg_dollar_vol_m: number;
}

export interface LeadersHealthSummary {
  leaders_count: number;
  above_10ema_pct: number;
  above_21ema_pct: number;
  above_50sma_pct: number;
  broken_21ema_count: number;
  status: 'HEALTHY' | 'WARNING' | 'DETERIORATING' | 'UNKNOWN';
  top_broken_leaders: BrokenLeaderItem[];
}

export function getCandidateDollarVolM(c: Record<string, any>): number {
  if (c?.avg_dollar_vol_m != null && Number.isFinite(Number(c.avg_dollar_vol_m))) {
    return Number(c.avg_dollar_vol_m);
  }
  const avgVolK = Number(c?.avg_vol_50d_k || 0);
  const px = Number(c?.price || 0);
  return avgVolK > 0 && px > 0 ? Math.round(((avgVolK * 1000 * px) / 1e6) * 10) / 10 : 0;
}

export function getCandidateLukTier(c: Record<string, any>): LukTier {
  if (c?.luk_tier === 'LEADING' || c?.luk_tier === 'AVERAGE' || c?.luk_tier === 'LAGGING') {
    return c.luk_tier;
  }
  const px = Number(c?.price || 0);
  const sma50 = Number(c?.sma50 || 0);
  const sma150 = Number(c?.sma150 || 0);
  const ema21 = Number(c?.ema21 || 0);
  const rs = Number(c?.rs_rank || 0);
  const checks = c?.template_checks || {};

  const above50 = sma50 > 0 ? px > sma50 : Boolean(checks.price_gt_50);
  const above150 = sma150 > 0 ? px >= sma150 : Boolean(checks.price_gt_150_200);
  const stacked = sma50 > 0 && sma150 > 0 ? sma50 > sma150 : Boolean(checks.sma50_gt_150_200);
  const above21 = ema21 > 0 ? px >= ema21 * 0.995 : true;

  if (above50 && stacked && above21 && rs >= 78) return 'LEADING';
  if (above150 && (above50 || rs >= 70)) return 'AVERAGE';
  return 'LAGGING';
}

export function isCandidatePullback(c: Record<string, any>): boolean {
  if (c?.pullback_setup?.qualified) return true;
  const px = Number(c?.price || 0);
  const ema10 = Number(c?.ema10 || 0);
  const ema21 = Number(c?.ema21 || 0);
  const sma50 = Number(c?.sma50 || 0);
  const rs = Number(c?.rs_rank || 0);
  const dist21 = Number(c?.dist_ema21_pct ?? 99);
  const extAtr = Number(c?.ext_21ema_atr ?? 99);
  const stopPct = Number(c?.stop_dist_pct ?? 99);
  if (!(px > 10 && sma50 > 0 && px > sma50 && rs >= 78)) return false;
  if (getCandidateDollarVolM(c) < 15) return false;
  if (dist21 < -1.5 || dist21 > 4.8 || extAtr > 2.2) return false;
  if (stopPct > 7.5) return false;
  return (ema10 > 0 && px >= ema10 * 0.992) || (ema21 > 0 && px >= ema21 * 0.995);
}

/**
 * Returns backend `leaders_health` when available, or computes an equivalent live breakdown
 * from scanned RS >= 80 candidates so the widget always displays real telemetry.
 */
export function resolveLeadersHealth(vcpScan: Record<string, any> | null): LeadersHealthSummary | null {
  if (!vcpScan) return null;
  if (vcpScan.leaders_health && Number(vcpScan.leaders_health.leaders_count) > 0) {
    return vcpScan.leaders_health as LeadersHealthSummary;
  }
  const cands: any[] = Array.isArray(vcpScan.candidates) ? vcpScan.candidates : [];
  const leaders = cands.filter((c) => Number(c.rs_rank || 0) >= 80);
  const pool = leaders.length >= 5 ? leaders : cands.slice(0, 15);
  if (pool.length === 0) return null;

  let ab10 = 0;
  let ab21 = 0;
  let ab50 = 0;
  const broken: BrokenLeaderItem[] = [];

  for (const c of pool) {
    const px = Number(c.price || 0);
    const e10 = Number(c.ema10 || 0);
    const e21 = Number(c.ema21 || 0);
    const s50 = Number(c.sma50 || 0);
    const on10 = e10 > 0 ? px >= e10 : true;
    const on21 = e21 > 0 ? px >= e21 : true;
    const on50 = s50 > 0 ? px >= s50 : true;
    if (on10) ab10 += 1;
    if (on21) ab21 += 1;
    if (on50) ab50 += 1;
    if (!on21) {
      broken.push({
        symbol: c.symbol,
        price: px,
        ret_1d: Number(c.ret_1d || 0),
        rs_rank: Number(c.rs_rank || 0),
        dist_21ema_pct: e21 > 0 ? Math.round(((px / e21) - 1) * 1000) / 10 : 0,
        dist_50sma_pct: s50 > 0 ? Math.round(((px / s50) - 1) * 1000) / 10 : 0,
        avg_dollar_vol_m: getCandidateDollarVolM(c),
      });
    }
  }
  broken.sort((a, b) => b.rs_rank - a.rs_rank);

  const n = pool.length;
  const p10 = Math.round((ab10 / n) * 1000) / 10;
  const p21 = Math.round((ab21 / n) * 1000) / 10;
  const p50 = Math.round((ab50 / n) * 1000) / 10;
  const status: LeadersHealthSummary['status'] =
    p21 >= 65 && p50 >= 75 ? 'HEALTHY' : p21 >= 42 && p50 >= 55 ? 'WARNING' : 'DETERIORATING';

  return {
    leaders_count: n,
    above_10ema_pct: p10,
    above_21ema_pct: p21,
    above_50sma_pct: p50,
    broken_21ema_count: broken.length,
    status,
    top_broken_leaders: broken.slice(0, 6),
  };
}

/**
 * Returns backend `pullback_buys` when available, or derives live Pullback & MA Reclaim cards
 * from VCP scan candidates so the Pullback filter always works seamlessly.
 */
export function resolvePullbackBuys(data: TerminalData): BuyPick[] {
  const bo = data.buy_opportunities || {};
  if (Array.isArray(bo.pullback_buys) && bo.pullback_buys.length > 0) {
    return bo.pullback_buys as BuyPick[];
  }
  const cands: any[] = data.vcp_scan?.candidates || [];
  const derived: BuyPick[] = [];
  for (const c of cands) {
    if (c.earnings_warning || !isCandidatePullback(c)) continue;
    const pb = c.pullback_setup;
    const entry = Number(pb?.entry_price || c.price || 0);
    if (entry <= 0) continue;
    const rawStop = Number(pb?.stop_price || c.suggested_stop || entry * 0.96);
    const stop = rawStop < entry && (entry - rawStop) / entry <= 0.068 ? rawStop : Number((entry * 0.965).toFixed(2));
    const risk = Math.max(0.01, entry - stop);
    const stopPct = Math.round((risk / entry) * 1000) / 10;
    const advM = getCandidateDollarVolM(c);
    const reclaimMa = pb?.reclaim_ma || (Number(c.ema10 || 0) > 0 && entry >= Number(c.ema10) * 0.995 ? '9/10 EMA' : '21 EMA');
    const tier = getCandidateLukTier(c);

    derived.push({
      symbol: c.symbol,
      name: c.name || c.symbol,
      engine_type: 'PULLBACK_RECLAIM',
      broker: 'IBKR',
      horizon: '回調波段 3 天 – 3 週',
      action_code: 'BUY_PULLBACK',
      action_zh: `回調收回 ${reclaimMa} 低吸`,
      confidence: Number(pb?.pullback_score || Math.min(94, Number(c.vcp_score || 70) + 4)),
      grade: c.grade || 'A',
      price: Number(c.price),
      ret_1d: Number(c.ret_1d || 0),
      sector_tag: c.sector_etf ? `${c.sector_etf}${c.sector_aligned ? ' ★' : ''}` : 'US',
      luk_tier: tier,
      reclaim_ma: reclaimMa,
      avg_dollar_vol_m: advM,
      rs_rank: Number(c.rs_rank || 0) || null,
      ext_21ema_atr: c.ext_21ema_atr,
      beta_spy: c.beta_spy,
      entry_price: Number(entry.toFixed(2)),
      max_chase_limit: Number((entry * 1.008).toFixed(2)),
      stop_price: Number(stop.toFixed(2)),
      stop_dist_pct: stopPct,
      target_1r: Number((entry + risk).toFixed(2)),
      target_2r: Number((entry + 2 * risk).toFixed(2)),
      target_3r: Number((entry + 3 * risk).toFixed(2)),
      order_hint: `回調收回 ${reclaimMa} 進場 $${entry.toFixed(2)}，止損 $${stop.toFixed(2)}（切 15m 圖微調低點止損）`,
      metrics_summary: `RS ${Number(c.rs_rank || 0).toFixed(0)} | 收回 ${reclaimMa} | 日成交額 $${advM.toFixed(0)}M`,
      reasons: [
        `強勢領頭股（RS ${Number(c.rs_rank || 0).toFixed(0)}，日成交額 $${advM.toFixed(0)}M）回踩並守穩 ${reclaimMa}`,
        `止損空間僅 -${stopPct.toFixed(1)}%，較追突破具備更佳風險報酬比`,
        '建議切至 15m K 線圖確認收回低點設窄止損，單股倉位上限 ≤ 25%',
      ],
      caution: '強勢拉升逢 +2R 可先鎖部分利潤，餘倉守原止損避免過早全賣飛。',
    });
  }
  return derived
    .sort((a, b) => Number(b.confidence) - Number(a.confidence))
    .slice(0, 12);
}

/**
 * Martin Luk position sizing with strict single-position cap (default 25% of equity).
 * Prevents ultra-tight pullback stops (e.g. 1.5%) from oversizing into 40-60% of account equity.
 */
export function computeCappedPositionSize({
  riskBudgetUsd,
  accountEquityUsd,
  maxPosPct = 25,
  entry,
  stop,
}: {
  riskBudgetUsd: number;
  accountEquityUsd: number;
  maxPosPct?: number;
  entry: number;
  stop: number;
}) {
  const safeEntry = Math.max(0.01, Number(entry) || 0);
  const safeStop = Math.min(safeEntry - 0.01, Math.max(0.01, Number(stop) || 0));
  const riskPerShare = Math.max(0.01, safeEntry - safeStop);
  const sharesByRisk = Math.max(1, Math.floor(riskBudgetUsd / riskPerShare));
  const maxPosUsd = Math.max(safeEntry, accountEquityUsd * (maxPosPct / 100));
  const sharesByCap = Math.max(1, Math.floor(maxPosUsd / safeEntry));
  const capped = sharesByRisk > sharesByCap;
  const shares = capped ? sharesByCap : sharesByRisk;
  const investedUsd = Math.round(shares * safeEntry);
  const posPctOfEquity = accountEquityUsd > 0 ? Math.round((investedUsd / accountEquityUsd) * 1000) / 10 : 0;
  const actualRiskUsd = Math.round(shares * riskPerShare);
  const actualRiskPct = accountEquityUsd > 0 ? Math.round((actualRiskUsd / accountEquityUsd) * 10000) / 100 : 0;

  return {
    shares,
    investedUsd,
    posPctOfEquity,
    actualRiskUsd,
    actualRiskPct,
    capped,
    maxPosPct,
  };
}
