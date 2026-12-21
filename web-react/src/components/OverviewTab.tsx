import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Bell, CheckSquare, LineChart, RotateCcw, ShieldAlert, Star } from 'lucide-react';
import { BentoGrid, BentoGridItem } from './ui/BentoGrid';
import { DirectionAwareTabs, type DirectionTabItem } from './ui/DirectionAwareTabs';
import { SlidingNumber } from './ui/SlidingNumber';
import { loc, tr } from '../lib/i18n';
import {
  calcPositionClientSide,
  computeUsMarketSession,
  fmtCompactUsd,
  fmtHktShort,
  fmtPct,
  fmtUsd,
} from '../lib/risk';
import type {
  AccountConfig,
  BuyPick,
  FreshScanBlock,
  FreshScanItem,
  Lang,
  MainTabId,
  TerminalData,
} from '../types/trading';

const CHECKLIST_ZH = [
  'T-60m｜確認頂部「今日 5 大重點」、大盤燈號與 Elder 6% 剩餘熱度',
  'T-30m｜點開前 5 大候選 K 線，過濾 5 日內財報或 SEC 高稀釋雷股',
  'T-15m｜點「算倉 →」輸入股數，在 IBKR 預掛 Buy Stop-Limit + GTC 硬止損',
  '開盤首 2 小時｜VCP 確認預估量 ≥1.5x；小盤只做 5m ORB / VWAP，觸 -2R 立刻停手',
  '收尾保護｜獲利達 +1R 移至保本；日內 C1 不過夜，確認所有過夜倉皆掛好硬止損',
];

const CHECKLIST_EN = [
  'T-60m | Check Top 5 Executive Signals, Market Regime & Elder 6% heat',
  'T-30m | Review Top 5 charts; avoid earnings within 5d or SEC high-dilution traps',
  'T-15m | Click Size -> to compute shares and stage Buy Stop-Limit + GTC hard stop',
  'First 2h | Confirm VCP RVOL >= 1.5x; Small-Cap 5m ORB/VWAP only, halt at -2R',
  'Closeout | Move stop to breakeven at +1R; no overnight C1 holds; verify all stops',
];

export interface OverviewTabProps {
  lang: Lang;
  data: TerminalData;
  config: AccountConfig;
  riskStatus: ReturnType<typeof import('../lib/risk').evaluateRiskStatus>;
  watchlist: string[];
  onToggleWatchlist: (sym: string) => void;
  onOpenChart: (sym: string) => void;
  onSendToCalc: (sym: string, engine: string, entry: number, stop: number) => void;
  onSwitchTab: (tab: MainTabId) => void;
  onCopyBrief: () => void;
  onCopyTvPicks: () => void;
}

function RegimeRing({ score, light, level }: { score: number; light: string; level: number }) {
  const col = light === 'GREEN' ? '#34D399' : light === 'YELLOW' ? '#FBBF24' : '#FB7185';
  const r = 24;
  const circ = 2 * Math.PI * r;
  const fill = (Math.max(0, Math.min(100, score)) / 100) * circ;
  return (
    <svg width="62" height="62" viewBox="0 0 62 62" className="shrink-0" aria-hidden="true">
      <circle cx="31" cy="31" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="5" />
      <circle
        cx="31"
        cy="31"
        r={r}
        fill="none"
        stroke={col}
        strokeWidth="5"
        strokeDasharray={`${fill.toFixed(1)} ${circ.toFixed(1)}`}
        strokeLinecap="round"
        transform="rotate(-90 31 31)"
        style={{ filter: `drop-shadow(0 0 6px ${col}88)` }}
      />
      <text
        x="31"
        y="35"
        textAnchor="middle"
        fill="#F3F5FA"
        fontFamily="JetBrains Mono, monospace"
        fontSize="12"
        fontWeight="700"
      >
        L{level}
      </text>
    </svg>
  );
}

export function OverviewTab({
  lang,
  data,
  config,
  riskStatus,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
  onSendToCalc,
  onSwitchTab,
  onCopyBrief,
  onCopyTvPicks,
}: OverviewTabProps) {
  const [opFilter, setOpFilter] = useState<'TOP' | 'VCP' | 'ETF' | 'SC' | 'RS_EARLY' | 'AVOID'>('TOP');
  const [opShowAll, setOpShowAll] = useState(false);
  const [catTab, setCatTab] = useState<string>('');
  const [overnightMin2, setOvernightMin2] = useState<boolean | null>(null);
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('ev_react_chk_' + new Date().toISOString().slice(0, 10)) || '{}');
    } catch {
      return {};
    }
  });

  const reg = data.etf_scan?.regime;
  const mac = data.macro_desk || {};
  const dfSpy = mac.distribution_ftd?.SPY || {};
  const cal = mac.calendar || {};
  const bo = data.buy_opportunities || {};
  const session = useMemo(() => computeUsMarketSession(), []);

  const picks: BuyPick[] = bo.top_picks || [];
  const p1 = picks[0] || null;
  const p2 =
    picks.find((p) => p1 && p.symbol !== p1.symbol && p.engine_type !== p1.engine_type) ||
    picks[1] ||
    (bo.rs_early_leaders || [])[0] ||
    null;

  const topSecs: string[] = (data.etf_scan?.top_sectors || []).slice(0, 3).map((s: any) => s.symbol);
  const trapsCnt = (bo.avoid_traps || []).length;
  const rsCnt = (bo.rs_early_leaders || []).length;

  const regTone: 'alert' | 'caution' | 'mint' =
    reg?.light === 'GREEN' ? 'mint' : reg?.light === 'YELLOW' ? 'caution' : 'alert';
  const regLabel = !reg
    ? tr(lang, '載入中', 'Loading')
    : reg.light === 'GREEN'
      ? tr(lang, '綠燈多頭', 'Bull Offense')
      : reg.light === 'YELLOW'
        ? tr(lang, '黃燈震盪', 'Selective')
        : tr(lang, '紅燈防守', 'Red Defense');

  // Zone 03: Direction-Aware Session Catalysts Top 5
  const fresh = data.smallcap_scan?.fresh_scans || {};
  const prefOrder = useMemo(() => {
    if (session.code === 'PRE') return ['premarket', 'overnight', 'afterhours', 'news'];
    if (session.code === 'POST') return ['afterhours', 'news', 'premarket', 'overnight'];
    return ['overnight', 'premarket', 'afterhours', 'news'];
  }, [session.code]);

  const visibleFreshKeys = useMemo(() => {
    return prefOrder.filter((k) => Array.isArray(fresh[k]?.items) && fresh[k].items.length > 0);
  }, [fresh, prefOrder]);

  const effectiveCatTab = visibleFreshKeys.includes(catTab) ? catTab : visibleFreshKeys[0] || '';
  const ovItems: FreshScanItem[] = fresh.overnight?.items || [];
  const ovGe2Count = ovItems.filter((it) => Number(it.overnight_price ?? it.price ?? 0) >= 2).length;
  const min2Active = overnightMin2 !== null ? overnightMin2 : ovGe2Count >= 3;

  const catalystTabs: DirectionTabItem[] = useMemo(() => {
    const labelMap: Record<string, string> = {
      overnight: tr(lang, '隔夜', 'Overnight'),
      premarket: tr(lang, '盤前', 'Pre-Mkt'),
      afterhours: tr(lang, '盤後', 'After-Hrs'),
      news: tr(lang, '24h 新聞', '24h News'),
    };
    return visibleFreshKeys.map((key) => {
      const blk: FreshScanBlock = fresh[key];
      const rawItems = blk.items || [];
      const filtered =
        key === 'overnight' && min2Active
          ? rawItems.filter((it) => Number(it.overnight_price ?? it.price ?? 0) >= 2)
          : rawItems;
      const rows = filtered.slice(0, 5);

      return {
        id: key,
        label: labelMap[key] || key,
        count: rawItems.length,
        content: (
          <div className="overflow-x-auto">
            {rows.length === 0 ? (
              <p className="py-3 text-xs text-slate-400">
                {tr(
                  lang,
                  '目前無股價 ≥ $2 的隔夜標的，可點右側「≥ $2 主力」切換顯示全部。',
                  'No overnight movers ≥ $2 — toggle the ≥ $2 filter to view all.'
                )}
              </p>
            ) : (
              <table className="w-full border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-white/10 text-left font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3">{tr(lang, '代號', 'Ticker')}</th>
                    <th className="py-2 pr-3">{tr(lang, '行情或標題', 'Move / Headline')}</th>
                    <th className="hidden py-2 pr-3 sm:table-cell">{tr(lang, '來源', 'Source')}</th>
                    <th className="hidden py-2 sm:table-cell">{tr(lang, '時間', 'Time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((item, i) => {
                    const tickers = item.symbol ? [item.symbol] : item.tickers || [];
                    const primary = tickers[0] || '';
                    const isOv = key === 'overnight';
                    const px = isOv ? (item.overnight_price ?? item.price) : item.price;
                    const chg = isOv ? (item.overnight_change_ratio ?? item.change_pct) : item.change_pct;
                    const vol = isOv ? (item.overnight_volume ?? item.volume) : item.volume;
                    const turn = isOv ? (item.overnight_turnover ?? item.turnover) : item.turnover;
                    const title = item.title || item.name || item.company || '';
                    const starred = primary ? watchlist.includes(primary) : false;

                    return (
                      <tr
                        key={`${key}-${primary || i}-${i}`}
                        className="border-b border-white/6 transition-colors hover:bg-cyan-400/5"
                      >
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono font-bold text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{primary || '--'}</span>
                            {primary && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenChart(primary)}
                                  title={tr(lang, `開啟 ${primary} K 線`, `Open ${primary} chart`)}
                                  className="inline-flex h-5 w-5 items-center justify-center rounded border border-cyan-400/30 bg-cyan-400/10 text-cyan-300 transition hover:border-cyan-300 hover:bg-cyan-400/20"
                                >
                                  <LineChart className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onToggleWatchlist(primary)}
                                  title={tr(lang, '自選', 'Watchlist')}
                                  className={`inline-flex h-5 w-5 items-center justify-center rounded border text-[11px] transition ${
                                    starred
                                      ? 'border-amber-400/60 bg-amber-400/20 text-amber-300'
                                      : 'border-white/15 bg-white/5 text-slate-400 hover:text-amber-300'
                                  }`}
                                >
                                  <Star className={`h-3 w-3 ${starred ? 'fill-amber-300' : ''}`} />
                                </button>
                              </>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-200">
                          {chg != null && (
                            <span className="mr-2 font-mono">
                              <strong className="text-white">${Number(px || 0).toFixed(2)}</strong>{' '}
                              <span className={Number(chg) >= 0 ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}>
                                ({fmtPct(Number(chg))})
                              </span>
                            </span>
                          )}
                          {isOv && turn != null && Number(turn) > 0 && (
                            <span className="mr-2 font-mono text-cyan-300/90">
                              {tr(lang, '額', 'Val')} {fmtCompactUsd(Number(turn))}
                            </span>
                          )}
                          {isOv && vol != null && (
                            <span className="mr-2 font-mono text-slate-400">
                              {tr(lang, '量', 'Vol')} {Number(vol).toLocaleString('en-US')}
                            </span>
                          )}
                          <span className="text-slate-300">{title}</span>
                          {item.link && (
                            <a
                              href={item.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ml-1.5 inline-flex items-center text-cyan-300 hover:text-cyan-200"
                            >
                              {tr(lang, '原文', 'Link')}
                              <ArrowUpRight className="ml-0.5 h-3 w-3" />
                            </a>
                          )}
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 pr-3 text-slate-400 sm:table-cell">
                          {item.publisher || item.source || blk.source || '--'}
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 font-mono text-slate-400 sm:table-cell">
                          {item.time_label || item.published || '--'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ),
      };
    });
  }, [fresh, lang, min2Active, onOpenChart, onToggleWatchlist, visibleFreshKeys, watchlist]);

  // Zone 02: Buy Opportunities filtering
  const activeOpList: BuyPick[] = useMemo(() => {
    if (opFilter === 'VCP') return bo.vcp_buys || [];
    if (opFilter === 'ETF') return bo.etf_buys || [];
    if (opFilter === 'SC') return bo.smallcap_buys || [];
    if (opFilter === 'RS_EARLY') return bo.rs_early_leaders || [];
    return bo.top_picks || [];
  }, [bo, opFilter]);

  const cap = opFilter === 'TOP' ? 5 : 6;
  const visibleOps = opShowAll ? activeOpList : activeOpList.slice(0, cap);
  const traps: any[] = bo.avoid_traps || [];
  const visibleTraps = opShowAll ? traps : traps.slice(0, 6);

  const checklistItems = lang === 'en' ? CHECKLIST_EN : CHECKLIST_ZH;
  const doneCount = checklistItems.filter((_, i) => checkedMap[i]).length;

  const toggleCheck = (idx: number) => {
    const next = { ...checkedMap, [idx]: !checkedMap[idx] };
    setCheckedMap(next);
    try {
      localStorage.setItem('ev_react_chk_' + new Date().toISOString().slice(0, 10), JSON.stringify(next));
    } catch {}
  };

  const resetChecklist = () => {
    setCheckedMap({});
    try {
      localStorage.removeItem('ev_react_chk_' + new Date().toISOString().slice(0, 10));
    } catch {}
  };

  const cs = riskStatus.core_swing;
  const sc = riskStatus.smallcap;
  const elderPctWidth = Math.min(100, (cs.elder_heat_pct / Math.max(1, cs.elder_limit_pct)) * 100);
  const effLv = cs.effective_exposure_level;

  return (
    <div className="space-y-6">
      {/* ZONE 01: TOP 5 EXECUTIVE HIGHLIGHTS — ACETERNITY-STYLE ASYMMETRIC BENTO GRID */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="rounded-full border border-cyan-400/40 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
              01
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              {tr(lang, '今日 5 大重點訊號', 'Top 5 Executive Signals')}
            </h2>
            <span className="text-xs text-slate-400">
              {tr(lang, 'Bento 非對稱焦點網格 · 3 秒掌握燈號、事件、首選與輪動', 'Asymmetric Bento Grid · Regime, macro events, top setups & rotation')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCopyBrief}
              className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400 hover:bg-cyan-400/10 hover:text-white"
            >
              {tr(lang, '複製晨會簡報', 'Copy Desk Brief')}
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab('macro')}
              className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400 hover:bg-cyan-400/10 hover:text-white"
            >
              {tr(lang, '宏觀與驗證 →', 'Macro & Audit →')}
            </button>
          </div>
        </div>

        <BentoGrid>
          {/* Card 01 (Featured 4 cols): Market Regime with SlidingNumber + Gauge */}
          <BentoGridItem
            tone={regTone}
            interactive
            onClick={() => onSwitchTab('macro')}
            className="md:col-span-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold text-slate-400">01</span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  regTone === 'mint'
                    ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300'
                    : regTone === 'caution'
                      ? 'border-amber-400/40 bg-amber-400/15 text-amber-300'
                      : 'border-rose-400/40 bg-rose-400/15 text-rose-300'
                }`}
              >
                {tr(lang, '市場姿態', 'MARKET REGIME')}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-xl font-bold tracking-tight text-white">
                  {regLabel}{' '}
                  <span className="text-cyan-300">
                    <SlidingNumber value={reg ? Number(reg.score) : null} decimals={1} />
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-300">
                  {reg
                    ? tr(
                        lang,
                        `建議 Level ${reg.recommended_exposure_level} · SPY 派發 ${dfSpy.distribution_count ?? '--'} 日${
                          dfSpy.ftd_state === 'FTD_CONFIRMED' ? ' · FTD 確認' : ''
                        }`,
                        `Rec. Level ${reg.recommended_exposure_level} · SPY ${dfSpy.distribution_count ?? '--'} D-Days${
                          dfSpy.ftd_state === 'FTD_CONFIRMED' ? ' · FTD' : ''
                        }`
                      )
                    : tr(lang, '等待大盤掃描快照', 'Awaiting snapshot')}
                </p>
              </div>
              {reg && (
                <RegimeRing
                  score={Number(reg.score || 0)}
                  light={reg.light}
                  level={Number(reg.recommended_exposure_level ?? 0)}
                />
              )}
            </div>
            <div className="mt-auto pt-3 text-xs font-semibold text-cyan-300 transition group-hover/bento:translate-x-0.5">
              {tr(lang, '看派發日與 9 項廣度 →', 'D-Days & 9 Breadth Signals →')}
            </div>
          </BentoGridItem>

          {/* Card 02 (4 cols): Next Macro Event */}
          <BentoGridItem
            tone={cal.risk_flag === 'IMMINENT' ? 'alert' : cal.risk_flag === 'CAUTION' ? 'caution' : 'default'}
            interactive
            onClick={() => onSwitchTab('macro')}
            className="md:col-span-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold text-slate-400">02</span>
              <span className="rounded-full border border-amber-400/35 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200">
                {tr(lang, '重磅宏觀日曆', 'MACRO EVENT')}
              </span>
            </div>
            <div className="mt-3 text-xl font-bold text-white">
              {cal.next_high_event
                ? `${cal.next_high_event.code} · ${
                    cal.next_high_event.hours_away < 48
                      ? tr(lang, `${Math.round(cal.next_high_event.hours_away)} 小時後`, `in ${Math.round(cal.next_high_event.hours_away)}h`)
                      : tr(lang, `${Number(cal.next_high_event.days_away).toFixed(1)} 天後`, `in ${Number(cal.next_high_event.days_away).toFixed(1)}d`)
                  }`
                : tr(lang, '近 72h 無雷區', 'Clear Next 72h')}
            </div>
            <p className="mt-1 text-xs text-slate-300">
              {cal.next_high_event
                ? `${cal.next_high_event.datetime_hkt} · ${loc(lang, cal.next_high_event.title)}`
                : tr(lang, '無 FOMC / CPI / NFP 干擾', 'No FOMC / CPI / NFP ahead')}
            </p>
            <div className="mt-auto pt-3 text-xs font-semibold text-amber-300 transition group-hover/bento:translate-x-0.5">
              {tr(lang, '查看完整宏觀日曆 →', 'Full Macro Calendar →')}
            </div>
          </BentoGridItem>

          {/* Card 05 (4 cols): Top Sector Rotation & Trap Shield */}
          <BentoGridItem tone="mint" interactive onClick={() => onSwitchTab('deemer')} className="md:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold text-slate-400">05</span>
              <span className="rounded-full border border-emerald-400/35 bg-emerald-400/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                {tr(lang, '資金輪動與避雷', 'ROTATION & SHIELD')}
              </span>
            </div>
            <div className="mt-3 font-mono text-xl font-bold text-white">
              {topSecs.length ? topSecs.join(' · ') : tr(lang, '掃描板塊中', 'Scanning')}
            </div>
            <p className="mt-1 text-xs text-slate-300">
              {tr(
                lang,
                `已自動濾除 ${trapsCnt} 檔避雷 · 監控 ${rsCnt} 檔 RS 先行創高`,
                `Filtered ${trapsCnt} traps · ${rsCnt} RS Early Highs`
              )}
            </p>
            <div className="mt-auto pt-3 text-xs font-semibold text-emerald-300 transition group-hover/bento:translate-x-0.5">
              {tr(lang, '查看板塊熱力圖與排名 →', 'Open Sector Heatmap →')}
            </div>
          </BentoGridItem>

          {/* Card 03 & Card 04 (6 + 6 cols featured asymmetric bottom row) */}
          {[
            { idx: '03', lbl: tr(lang, '首選機會 #1', 'TOP SETUP #1'), item: p1, tone: 'violet' as const },
            { idx: '04', lbl: tr(lang, '跨引擎機會 #2', 'CROSS-ENGINE #2'), item: p2, tone: 'default' as const },
          ].map(({ idx, lbl, item, tone }) => (
            <BentoGridItem
              key={idx}
              tone={tone}
              interactive
              onClick={() => (item ? onOpenChart(item.symbol) : onSwitchTab('vcp'))}
              className="md:col-span-6"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold text-slate-400">{idx}</span>
                <span className="rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                  {lbl} {item ? `· ${item.broker}` : ''}
                </span>
              </div>
              {item ? (
                <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono text-2xl font-bold text-white">{item.symbol}</span>
                      <span className="font-mono text-lg font-bold text-cyan-300">
                        <SlidingNumber value={Number(item.price || item.entry_price)} prefix="$" decimals={2} />
                      </span>
                      <span
                        className={`font-mono text-xs font-bold ${
                          Number(item.ret_1d || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {fmtPct(item.ret_1d)}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-slate-300">
                      {tr(lang, '進', 'In')} ${Number(item.entry_price).toFixed(2)} ·{' '}
                      {tr(lang, '損', 'Stop')} -{Number(item.stop_dist_pct).toFixed(1)}% ·{' '}
                      {item.target_1_5r != null
                        ? `1.5R $${Number(item.target_1_5r).toFixed(2)}`
                        : `2R $${Number(item.target_2r).toFixed(2)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {item.futu_main_flow_usd != null && Math.abs(item.futu_main_flow_usd) >= 10000 && (
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                          item.futu_main_flow_usd >= 0
                            ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300'
                            : 'border-rose-400/40 bg-rose-400/15 text-rose-300'
                        }`}
                      >
                        {item.futu_main_flow_usd >= 0
                          ? `${tr(lang, '主力', 'Inst.')} +${fmtCompactUsd(Math.abs(item.futu_main_flow_usd))}`
                          : `${tr(lang, '派發', 'Dist.')} -${fmtCompactUsd(Math.abs(item.futu_main_flow_usd))}`}
                      </span>
                    )}
                    {item.futu_spread_pct != null && (
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                          item.futu_spread_pct >= 1.5
                            ? 'border-amber-400/45 bg-amber-400/20 text-amber-200'
                            : 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200'
                        }`}
                      >
                        {tr(lang, '價差', 'Spread')} {Number(item.futu_spread_pct).toFixed(2)}%
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-2.5 text-sm text-slate-400">
                  {tr(lang, '目前空倉觀望 · 暫無符合嚴格風控之標的', 'Standing aside — no setups meet strict criteria')}
                </div>
              )}
              <div className="mt-auto pt-2.5 text-xs font-semibold text-cyan-300 transition group-hover/bento:translate-x-0.5">
                {tr(lang, '開啟即時 K 線圖 →', 'Open Live Chart →')}
              </div>
            </BentoGridItem>
          ))}
        </BentoGrid>
      </section>

      {/* ZONE 02: TOP 5 ACTIONABLE BUY OPPORTUNITIES */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="rounded-full border border-cyan-400/40 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
              02
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              {tr(lang, '前 5 大精選買入機會', 'Top 5 Actionable Opportunities')}
            </h2>
            <span className="text-xs text-slate-400">
              {tr(
                lang,
                `股數已依資金 (${fmtUsd(config.account.total_equity_usd)} · Level ${effLv}) 即時換算`,
                `Auto-sized to ${fmtUsd(config.account.total_equity_usd)} · Level ${effLv}`
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onCopyTvPicks}
            className="rounded-full border border-white/15 bg-white/5 px-3 py-1 font-mono text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400 hover:bg-cyan-400/10 hover:text-white"
          >
            COPY TRADINGVIEW
          </button>
        </div>

        {/* Posture & Filter Strip */}
        <div className="glass-panel mb-4 rounded-2xl p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  bo.posture?.light === 'GREEN'
                    ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300'
                    : bo.posture?.light === 'YELLOW'
                      ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                      : 'border-rose-400/40 bg-rose-400/15 text-rose-200'
                }`}
              >
                {tr(
                  lang,
                  `已掃 ${bo.counts?.stocks_scanned ?? 0} 股 + 76 ETF ｜ 推薦 ${bo.counts?.total_buy_ideas ?? 0} ｜ 避雷 ${bo.counts?.avoid_traps ?? 0}`,
                  `SCANNED ${bo.counts?.stocks_scanned ?? 0} + 76 ETFs | IDEAS ${bo.counts?.total_buy_ideas ?? 0} | TRAPS ${bo.counts?.avoid_traps ?? 0}`
                )}
              </span>
              <h3 className="text-base font-bold text-white">
                {loc(lang, String(bo.posture?.title || tr(lang, '全市場買入機會', 'Buy Opportunities')).replace(/^[🔴🟡🟢🎯⚠️\s]+/u, ''))}
              </h3>
            </div>
            <p className="max-w-xl text-xs leading-relaxed text-slate-300">
              {loc(lang, bo.posture?.summary || '')}
            </p>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {(
              [
                ['TOP', tr(lang, '綜合精選', 'Top Picks'), (bo.top_picks || []).length],
                ['VCP', tr(lang, 'VCP 樞紐', 'VCP Pivots'), (bo.vcp_buys || []).length],
                ['ETF', tr(lang, '強勢 ETF', 'Leading ETFs'), (bo.etf_buys || []).length],
                ['SC', tr(lang, '小盤／EP', 'Small-Cap / EP'), (bo.smallcap_buys || []).length],
                ['RS_EARLY', tr(lang, 'RS 先行創高', 'RS Early High'), (bo.rs_early_leaders || []).length],
                ['AVOID', tr(lang, '避雷警示', 'Avoid / Traps'), traps.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setOpFilter(key);
                  setOpShowAll(false);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  opFilter === key
                    ? key === 'AVOID'
                      ? 'border-rose-400/60 bg-rose-500/25 text-white'
                      : 'border-cyan-400/60 bg-gradient-to-r from-cyan-500/25 to-violet-500/25 text-white shadow-[0_0_12px_rgba(0,240,255,0.2)]'
                    : 'border-white/12 bg-white/4 text-slate-300 hover:border-cyan-400/40 hover:text-white'
                }`}
              >
                {label} <span className="font-mono text-[11px] opacity-80">({count})</span>
              </button>
            ))}
          </div>
        </div>

        {/* Opportunity / Trap Cards Grid */}
        {opFilter === 'AVOID' ? (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
            {visibleTraps.map((t, i) => (
              <div
                key={`${t.symbol}-${i}`}
                className="flex flex-col gap-2 rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-950/65 to-[#0c0d18]/90 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-lg font-bold text-white">
                    {t.symbol}{' '}
                    <span className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                      {t.source}
                    </span>
                  </span>
                  <span className="rounded-full border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200">
                    {loc(lang, t.trap_type)}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-rose-200/90">{loc(lang, t.reason)}</p>
                <div className="mt-auto flex items-center justify-between border-t border-white/10 pt-2.5 text-xs">
                  <span className="font-mono text-slate-400">
                    {tr(lang, '參考價', 'Ref')} ${Number(t.price || 0).toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenChart(t.symbol)}
                    className="rounded-full border border-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 hover:border-cyan-400"
                  >
                    CHART
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {visibleOps.map((p, idx) => {
              const sz = calcPositionClientSide(
                {
                  symbol: p.symbol,
                  engine_type: p.engine_type,
                  entry_price: p.entry_price,
                  stop_price: p.stop_price,
                  exposure_level: effLv,
                },
                config,
                lang
              );
              const shares = sz.status === 'ok' ? sz.recommended_shares : p.suggested_shares_default || 0;
              const riskUsd = sz.status === 'ok' ? fmtUsd(sz.dollar_risk_usd) : '1R';
              const starred = watchlist.includes(p.symbol);

              return (
                <div
                  key={`${p.symbol}-${idx}`}
                  className="glass-panel group relative flex flex-col gap-2.5 overflow-hidden rounded-2xl p-4 transition duration-200 hover:-translate-y-0.5 hover:border-cyan-400/45"
                >
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-cyan-400/70 via-violet-500/60 to-transparent opacity-60" />

                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 font-mono text-xl font-bold text-white">
                        <span className="text-[11px] text-cyan-300">#{idx + 1}</span>
                        <span>{p.symbol}</span>
                        <button
                          type="button"
                          onClick={() => onToggleWatchlist(p.symbol)}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded border transition ${
                            starred
                              ? 'border-amber-400/60 bg-amber-400/20 text-amber-300'
                              : 'border-white/15 bg-white/5 text-slate-400 hover:text-amber-300'
                          }`}
                        >
                          <Star className={`h-3 w-3 ${starred ? 'fill-amber-300' : ''}`} />
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        <span className="rounded-full border border-white/15 bg-white/8 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-200">
                          {p.broker} · {loc(lang, p.grade)}
                        </span>
                        {p.ext_21ema_atr != null && (
                          <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
                            21E {p.ext_21ema_atr >= 0 ? '+' : ''}
                            {Number(p.ext_21ema_atr).toFixed(1)}×ATR
                          </span>
                        )}
                        {p.futu_main_flow_usd != null && Math.abs(p.futu_main_flow_usd) >= 10000 && (
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              p.futu_main_flow_usd >= 0
                                ? 'border-emerald-400/45 bg-emerald-400/15 text-emerald-300'
                                : 'border-rose-400/45 bg-rose-400/15 text-rose-300'
                            }`}
                          >
                            {p.futu_main_flow_usd >= 0
                              ? `${tr(lang, '主力', 'Inst.')} +${fmtCompactUsd(Math.abs(p.futu_main_flow_usd))}`
                              : `${tr(lang, '派發', 'Dist.')} -${fmtCompactUsd(Math.abs(p.futu_main_flow_usd))}`}
                          </span>
                        )}
                        {p.futu_spread_pct != null && (
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              p.futu_spread_pct >= 1.5
                                ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                                : 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200'
                            }`}
                          >
                            {tr(lang, '價差', 'Spread')} {Number(p.futu_spread_pct).toFixed(2)}%
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">{loc(lang, p.name)}</p>
                    </div>

                    <div className="text-right">
                      <span className="inline-block rounded-full border border-white/15 bg-white/8 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                        {loc(lang, String(p.action_zh || '').replace(/^[🔵⚡🎯👀🔥⏳\s]+/u, ''))}
                      </span>
                      <div className="mt-1 font-mono text-[10px] text-slate-400">SCORE {p.confidence}</div>
                    </div>
                  </div>

                  <div className="flex items-baseline gap-2 border-b border-white/10 pb-2 font-mono">
                    <span className="text-xl font-bold text-white">${Number(p.price).toFixed(2)}</span>
                    <span className={`text-xs font-bold ${Number(p.ret_1d) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {fmtPct(p.ret_1d)}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-white/10 bg-[#060812]/70 p-2 text-center font-mono text-xs">
                    <div>
                      <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '進場', 'Entry')}</span>
                      <strong className="text-white">${Number(p.entry_price).toFixed(2)}</strong>
                    </div>
                    <div>
                      <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '硬止損', 'Stop')}</span>
                      <strong className="text-rose-400">${Number(p.stop_price).toFixed(2)}</strong>
                    </div>
                    <div>
                      <span className="block font-sans text-[10px] text-slate-400">
                        {p.target_1_5r != null ? '+1.5R' : '+2R'}
                      </span>
                      <strong className="text-emerald-400">
                        ${Number(p.target_1_5r ?? p.target_2r).toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '倉位', 'Size')}</span>
                      <strong className="text-white">
                        {shares} {tr(lang, '股', 'sh')}
                      </strong>
                    </div>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-slate-300">
                    {loc(lang, p.reasons?.[0] || p.metrics_summary)}
                  </p>

                  <details className="border-t border-dashed border-white/12 pt-2 text-xs">
                    <summary className="cursor-pointer font-semibold text-slate-400 hover:text-cyan-300">
                      {tr(lang, '展開完整理由與掛單指引', 'Expand full thesis & order guide')}
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      <ul className="list-disc space-y-1 pl-4 text-slate-300">
                        {(p.reasons || []).map((r, ri) => (
                          <li key={ri}>{loc(lang, r)}</li>
                        ))}
                      </ul>
                      <div className="rounded-lg border border-cyan-400/20 bg-cyan-400/8 p-2 text-[11px] text-cyan-200">
                        {loc(lang, p.order_hint)} ({shares} {tr(lang, '股', 'sh')} · {riskUsd})
                      </div>
                    </div>
                  </details>

                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                    <span className="text-[11px] text-slate-400">{loc(lang, p.sector_tag || p.horizon)}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenChart(p.symbol)}
                        className="rounded-full border border-white/18 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-cyan-400 hover:text-white"
                      >
                        {tr(lang, 'K 線', 'Chart')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSendToCalc(p.symbol, p.engine_type, p.entry_price, p.stop_price)}
                        className="btn-neon rounded-full px-3 py-1 text-[11px] font-bold"
                      >
                        {tr(lang, '算倉 →', 'Size →')}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {(opFilter === 'AVOID' ? traps.length > 6 : activeOpList.length > cap) && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => setOpShowAll((v) => !v)}
              className="rounded-full border border-white/18 bg-white/5 px-4 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-400 hover:text-white"
            >
              {opShowAll
                ? tr(lang, '收合清單 ↑', 'Collapse ↑')
                : tr(
                    lang,
                    `顯示全部 (${opFilter === 'AVOID' ? traps.length : activeOpList.length}) ↓`,
                    `Show All (${opFilter === 'AVOID' ? traps.length : activeOpList.length}) ↓`
                  )}
            </button>
          </div>
        )}
      </section>

      {/* ZONE 03: DIRECTION-AWARE 4-TAB SESSION CATALYSTS TOP 5 */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="rounded-full border border-cyan-400/40 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
              03
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              {tr(lang, '即時盤別異動 Top 5', 'Live Session Movers Top 5')}
            </h2>
            <span className="text-xs text-slate-400">
              {tr(lang, '方向感知流暢滑動分頁 · 只顯示有真實行情資料的盤別', 'Direction-Aware sliding tabs · Empty sessions stay hidden')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSwitchTab('smallcap')}
            className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-white"
          >
            {tr(lang, '完整盤別與小盤 →', 'Full Sessions & Small-Cap →')}
          </button>
        </div>

        <div id="ov-fresh-scans" className="glass-panel rounded-2xl p-4">
          {catalystTabs.length > 0 ? (
            <DirectionAwareTabs
              tabs={catalystTabs}
              activeId={effectiveCatTab}
              onChange={(id) => setCatTab(id)}
              layoutId="ov-catalyst-pill"
              rightSlot={
                <>
                  {effectiveCatTab === 'overnight' && ovItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOvernightMin2(!min2Active)}
                      className={`rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                        min2Active
                          ? 'border-amber-400/70 bg-amber-400/20 text-white'
                          : 'border-amber-400/35 bg-amber-400/8 text-amber-200'
                      }`}
                    >
                      {min2Active ? '✓ ' : ''}
                      {tr(lang, `≥ $2 主力 (${ovGe2Count}/${ovItems.length})`, `≥ $2 Only (${ovGe2Count}/${ovItems.length})`)}
                    </button>
                  )}
                  <span className="font-mono text-[11px] text-slate-400">
                    {data.smallcap_scan?.generated_at ? `${fmtHktShort(data.smallcap_scan.generated_at)} HKT` : '--'}
                  </span>
                </>
              }
            />
          ) : (
            <p className="text-xs text-slate-400">
              {tr(lang, '目前沒有可顯示的盤別催化資料。', 'No fresh session catalyst rows available right now.')}
            </p>
          )}
        </div>
      </section>

      {/* ZONE 04: ASYMMETRIC BENTO RISK FIREWALLS & PRE-MARKET CHECKLIST */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="rounded-full border border-cyan-400/40 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
              04
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              {tr(lang, '資金防火牆與盤前檢查', 'Risk Firewalls & Pre-Market Routine')}
            </h2>
            <span className="text-xs text-slate-400">
              {tr(lang, 'IBKR 85% / FUTU 15% 實體隔離額度、紐約實時鐘與 5 步檢查', 'IBKR 85% / FUTU 15% isolated buckets, NYC live clock & 5-step checklist')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSwitchTab('deemer')}
              className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-slate-200 hover:border-cyan-400"
            >
              {tr(lang, '板塊熱力圖 →', 'Sector Heatmap →')}
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab('journal')}
              className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-slate-200 hover:border-cyan-400"
            >
              {tr(lang, '算倉與持倉 →', 'Sizing & Journal →')}
            </button>
          </div>
        </div>

        <BentoGrid>
          {/* IBKR Core Swing Firewall (5 cols) */}
          <BentoGridItem tone="violet" className="md:col-span-5">
            <div className="flex items-center justify-between">
              <span className="rounded-full border border-emerald-400/35 bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-200">
                CORE SWING · 85%
              </span>
              <span className="rounded-full border border-white/15 bg-white/8 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-slate-200">
                Level {cs.effective_exposure_level} ({cs.risk_multiplier}x)
              </span>
            </div>
            <h3 className="mt-2.5 text-lg font-bold text-white">
              {cs.broker} {tr(lang, '主帳戶防火牆', 'Core Swing Firewall')}
            </h3>
            <div className="mt-2 divide-y divide-white/8 text-xs">
              <div className="flex justify-between py-2">
                <span className="text-slate-400">{tr(lang, '帳戶規模', 'Bucket Equity')}</span>
                <strong className="font-mono text-white">{fmtUsd(cs.equity_usd)}</strong>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-400">{tr(lang, '已投入 / 上限', 'Invested / Cap')}</span>
                <strong className="font-mono text-white">
                  {cs.invested_pct}% / {cs.allowed_max_invested_pct}% ({cs.open_positions}/{cs.max_positions})
                </strong>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-400">{tr(lang, '未保護開放風險', 'Unprotected Risk')}</span>
                <strong className="font-mono text-white">{fmtUsd(cs.open_risk_usd)}</strong>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-400">{tr(lang, '本月已實現損益', 'Monthly Realized P&L')}</span>
                <strong className={`font-mono ${cs.monthly_realized_pnl_usd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtUsd(cs.monthly_realized_pnl_usd)}
                </strong>
              </div>
            </div>
            <div className="mt-auto pt-3">
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-400">{tr(lang, 'Elder 6% 月度熱度', 'Elder 6% Monthly Heat')}</span>
                <strong className="font-mono text-white">
                  {cs.elder_heat_pct}% / {cs.elder_limit_pct}% ({tr(lang, '餘', 'left')} {fmtUsd(cs.elder_remaining_usd)})
                </strong>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full transition-all ${
                    cs.elder_status === 'OK'
                      ? 'bg-gradient-to-r from-cyan-400 to-emerald-400'
                      : cs.elder_status === 'WARNING'
                        ? 'bg-amber-400'
                        : 'bg-rose-400'
                  }`}
                  style={{ width: `${elderPctWidth}%` }}
                />
              </div>
            </div>
          </BentoGridItem>

          {/* NYC Clock + FUTU 15% Small-Cap Bucket (3 cols) */}
          <BentoGridItem tone="caution" className="md:col-span-3">
            <div className="text-center">
              <span className="rounded-full border border-white/15 bg-white/8 px-2.5 py-0.5 font-mono text-[10px] font-bold text-slate-200">
                NEW YORK CITY
              </span>
              <div className="mt-2 font-mono text-sm font-semibold text-slate-400">{session.nyDate}</div>
              <div className="font-mono text-2xl font-bold text-cyan-300 drop-shadow-[0_0_16px_rgba(0,240,255,0.35)]">
                {session.etClock}
              </div>
            </div>
            <div className="my-3 h-px bg-gradient-to-r from-transparent via-cyan-400/35 to-transparent" />
            <div className="flex items-center justify-between">
              <span className="rounded-full border border-amber-400/35 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                {sc.broker} · 15%
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  sc.status === 'OK'
                    ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300'
                    : 'border-rose-400/40 bg-rose-400/15 text-rose-300'
                }`}
              >
                {sc.status === 'OK' ? tr(lang, '可操作', 'ACTIVE') : tr(lang, '熔斷鎖定', 'HALTED')}
              </span>
            </div>
            <div className="mt-2 divide-y divide-white/8 text-xs">
              <div className="flex justify-between py-1.5">
                <span className="text-slate-400">{tr(lang, '專桶規模', 'Bucket')}</span>
                <strong className="font-mono text-white">{fmtUsd(sc.equity_usd)}</strong>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-400">{tr(lang, '開倉數', 'Open')}</span>
                <strong className="font-mono text-white">
                  {sc.open_positions} / {sc.max_positions}
                </strong>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-400">{tr(lang, '日 / 週 R', '1D / 1W R')}</span>
                <strong className="font-mono text-white">
                  {sc.daily_r}R · {sc.weekly_r}R
                </strong>
              </div>
            </div>
            <p className="mt-auto pt-2 text-[11px] text-slate-400">
              {tr(lang, '嚴禁攤平 · 僅首 2 小時 · 觸 -2R 停手', 'No averaging down · First 2h only · Halt at -2R')}
            </p>
          </BentoGridItem>

          {/* Pre-Market 5-Step Checklist (4 cols) */}
          <BentoGridItem className="md:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="rounded-full border border-amber-400/35 bg-amber-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                  DAILY 5 STEPS · {doneCount}/{checklistItems.length}
                </span>
                <h3 className="mt-1.5 flex items-center gap-1.5 text-base font-bold text-white">
                  <CheckSquare className="h-4 w-4 text-cyan-300" />
                  {tr(lang, '盤前 5 步快速作戰', 'Pre-Market 5-Step Routine')}
                </h3>
              </div>
              <button
                type="button"
                onClick={resetChecklist}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[10px] font-semibold text-slate-300 hover:border-cyan-400 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                RESET
              </button>
            </div>
            <div className="mt-2.5 space-y-1.5">
              {checklistItems.map((txt, i) => (
                <label
                  key={i}
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border border-white/8 bg-[#060812]/65 px-2.5 py-2 text-xs transition hover:border-cyan-400/35 ${
                    checkedMap[i] ? 'line-through opacity-45' : 'text-slate-200'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={!!checkedMap[i]}
                    onChange={() => toggleCheck(i)}
                    className="mt-0.5 accent-cyan-400"
                  />
                  <span className="leading-snug">{txt}</span>
                </label>
              ))}
            </div>
          </BentoGridItem>
        </BentoGrid>
      </section>
    </div>
  );
}
