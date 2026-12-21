import React, { useMemo, useState } from 'react';
import { LineChart, Star, Trash2 } from 'lucide-react';
import { DirectionAwareTabs, type DirectionTabItem } from './ui/DirectionAwareTabs';
import { loc, tr } from '../lib/i18n';
import { calcPositionClientSide, fmtCompactUsd, fmtHktTime, fmtPct, fmtUsd } from '../lib/risk';
import type { AccountConfig, FreshScanItem, Lang, TerminalData, TradeRecord } from '../types/trading';

interface SharedTabProps {
  lang: Lang;
  data: TerminalData;
  watchlist: string[];
  onToggleWatchlist: (sym: string) => void;
  onOpenChart: (sym: string) => void;
  onSendToCalc: (sym: string, engine: string, entry: number, stop: number) => void;
}

/* =========================================================================
   TAB 02: SESSIONS & SMALL-CAP + SEC DILUTION SHIELD
   ========================================================================= */
export function SessionsSmallCapTab({
  lang,
  data,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
  onSendToCalc,
}: SharedTabProps) {
  const [activeTab, setActiveTab] = useState<string>('');
  const [min2, setMin2] = useState<boolean>(false);
  const fresh = data.smallcap_scan?.fresh_scans || {};
  const keys = ['overnight', 'premarket', 'afterhours', 'news'].filter(
    (k) => Array.isArray(fresh[k]?.items) && fresh[k].items.length > 0
  );
  const curTab = keys.includes(activeTab) ? activeTab : keys[0] || '';

  const tabs: DirectionTabItem[] = useMemo(() => {
    const names: Record<string, string> = {
      overnight: tr(lang, '隔夜', 'Overnight'),
      premarket: tr(lang, '盤前', 'Pre-Mkt'),
      afterhours: tr(lang, '盤後', 'After-Hrs'),
      news: tr(lang, '24h 新聞', '24h News'),
    };
    return keys.map((k) => {
      const items: FreshScanItem[] = fresh[k]?.items || [];
      const rows =
        k === 'overnight' && min2
          ? items.filter((it) => Number(it.overnight_price ?? it.price ?? 0) >= 2)
          : items;
      return {
        id: k,
        label: names[k] || k,
        count: items.length,
        content: (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-white/10 text-left font-mono text-[10px] uppercase text-slate-400">
                  <th className="py-2 pr-3">{tr(lang, '代號', 'Ticker')}</th>
                  <th className="py-2 pr-3">{tr(lang, '行情或標題', 'Move / Headline')}</th>
                  <th className="py-2 pr-3">{tr(lang, '來源', 'Source')}</th>
                  <th className="py-2">{tr(lang, '時間', 'Time')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 20).map((it, idx) => {
                  const sym = it.symbol || (it.tickers && it.tickers[0]) || '';
                  const px = k === 'overnight' ? (it.overnight_price ?? it.price) : it.price;
                  const chg = k === 'overnight' ? (it.overnight_change_ratio ?? it.change_pct) : it.change_pct;
                  const turn = k === 'overnight' ? (it.overnight_turnover ?? it.turnover) : it.turnover;
                  const vol = k === 'overnight' ? (it.overnight_volume ?? it.volume) : it.volume;
                  return (
                    <tr key={`${k}-${sym}-${idx}`} className="border-b border-white/6 hover:bg-cyan-400/5">
                      <td className="whitespace-nowrap py-2 pr-3 font-mono font-bold text-white">
                        {sym || '--'}
                        {sym && (
                          <button
                            type="button"
                            onClick={() => onOpenChart(sym)}
                            className="ml-1.5 inline-flex h-5 w-5 items-center justify-center rounded border border-cyan-400/30 bg-cyan-400/10 text-cyan-300"
                          >
                            <LineChart className="h-3 w-3" />
                          </button>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-slate-200">
                        {chg != null && (
                          <span className="mr-2 font-mono">
                            <strong className="text-white">${Number(px || 0).toFixed(2)}</strong>{' '}
                            <span className={Number(chg) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              ({fmtPct(Number(chg))})
                            </span>
                          </span>
                        )}
                        {k === 'overnight' && turn != null && Number(turn) > 0 && (
                          <span className="mr-2 font-mono text-cyan-300">
                            {tr(lang, '額', 'Val')} {fmtCompactUsd(Number(turn))}
                          </span>
                        )}
                        {k === 'overnight' && vol != null && (
                          <span className="mr-2 font-mono text-slate-400">
                            {tr(lang, '量', 'Vol')} {Number(vol).toLocaleString('en-US')}
                          </span>
                        )}
                        {it.title || it.name || it.company || ''}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-slate-400">{it.publisher || it.source || '--'}</td>
                      <td className="whitespace-nowrap py-2 font-mono text-slate-400">{it.time_label || it.published || '--'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ),
      };
    });
  }, [fresh, keys, lang, min2, onOpenChart]);

  const movers: any[] = data.smallcap_scan?.movers || [];

  return (
    <div className="space-y-5">
      <div className="glass-panel rounded-2xl p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="rounded-full border border-amber-400/35 bg-amber-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
              FULL SESSION WORKBENCH
            </span>
            <h2 className="mt-1 text-lg font-bold text-white">
              {tr(lang, '完整盤別異動與 24h 新聞催化', 'Full Session Movers & 24h Catalysts')}
            </h2>
          </div>
          {curTab === 'overnight' && (
            <button
              type="button"
              onClick={() => setMin2((v) => !v)}
              className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold ${
                min2 ? 'border-amber-400 bg-amber-400/20 text-white' : 'border-amber-400/35 text-amber-200'
              }`}
            >
              {min2 ? '✓ ' : ''}
              {tr(lang, '≥ $2 主力過濾', '≥ $2 Filter')}
            </button>
          )}
        </div>
        {tabs.length > 0 ? (
          <DirectionAwareTabs
            tabs={tabs}
            activeId={curTab}
            onChange={setActiveTab}
            layoutId="sc-catalyst-pill"
          />
        ) : (
          <p className="text-xs text-slate-400">{tr(lang, '暫無盤別資料。', 'No session rows available.')}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {movers.map((m) => {
          const dil = m.dilution || {};
          const estStop =
            m.day_low && m.day_low < m.price && (m.price - m.day_low) / m.price <= 0.1
              ? Number(m.day_low)
              : Number((m.price * 0.92).toFixed(2));
          const eng = String(m.setup_type || '').startsWith('C2') ? 'EP_GAP' : 'SMALLCAP_INTRA';
          const starred = watchlist.includes(m.symbol);
          return (
            <div key={m.symbol} className="glass-panel flex flex-col gap-2.5 rounded-2xl p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 font-mono text-lg font-bold text-white">
                    <span>{m.symbol}</span>
                    <button
                      type="button"
                      onClick={() => onToggleWatchlist(m.symbol)}
                      className="text-amber-300"
                    >
                      <Star className={`h-3.5 w-3.5 ${starred ? 'fill-amber-300' : ''}`} />
                    </button>
                    <span className="font-sans text-xs font-normal text-slate-400">{m.company}</span>
                  </div>
                  <span className="mt-1 inline-block rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                    {loc(lang, m.setup_type)}
                  </span>
                </div>
                <span className="rounded-full border border-emerald-400/40 bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-200">
                  {tr(lang, '備戰分', 'Score')} {m.readiness_score}
                </span>
              </div>
              <div className="flex items-baseline justify-between border-b border-white/10 pb-2 font-mono">
                <div>
                  <span className="text-lg font-bold text-white">${Number(m.price).toFixed(2)}</span>{' '}
                  <span className={m.change_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {fmtPct(m.change_pct)}
                  </span>
                </div>
                <span className="text-xs text-slate-400">
                  RVOL <strong className="text-white">{m.projected_rvol ?? m.rvol}x</strong> ·{' '}
                  {m.market_cap_m ? `$${m.market_cap_m}M` : 'N/A'}
                </span>
              </div>
              <div className="text-xs text-slate-300">
                <span
                  className={`mr-2 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                    dil.risk_level === 'HIGH'
                      ? 'border-rose-400/40 bg-rose-500/20 text-rose-200'
                      : dil.risk_level === 'MEDIUM'
                        ? 'border-amber-400/40 bg-amber-500/20 text-amber-200'
                        : 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                  }`}
                >
                  SEC: {dil.risk_level || 'UNKNOWN'}
                </span>
                {loc(lang, dil.label_zh || '')}
              </div>
              <div className="mt-auto flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenChart(m.symbol)}
                  className="rounded-full border border-white/18 px-3 py-1 text-xs font-semibold text-slate-200 hover:border-cyan-400"
                >
                  {tr(lang, 'K 線', 'Chart')}
                </button>
                <button
                  type="button"
                  onClick={() => onSendToCalc(m.symbol, eng, m.price, estStop)}
                  className="btn-neon rounded-full px-3 py-1 text-xs font-bold"
                >
                  {tr(lang, '算倉 →', 'Size →')}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* =========================================================================
   TAB 03: DEEMER ETF (HEATMAP + TABLE)
   ========================================================================= */
const HEATMAP_SYMS = [
  'XLK', 'XLC', 'XLF', 'XLV', 'XLI', 'XLY', 'XLP', 'XLE', 'XLU', 'XLB', 'XLRE',
  'SMH', 'IGV', 'CIBR', 'XBI', 'IBB', 'ITA', 'URA', 'GLD', 'SLV', 'USO', 'TLT', 'IBIT', 'UUP',
];

export function DeemerEtfTab({ lang, data, onOpenChart }: SharedTabProps) {
  const [cat, setCat] = useState('ALL');
  const [q, setQ] = useState('');
  const [hmMetric, setHmMetric] = useState<'ret_20d' | 'ret_1d' | 'ret_40d' | 'deemer_score'>('ret_20d');

  const ranks: any[] = data.etf_scan?.rankings || [];
  const bySym = useMemo(() => Object.fromEntries(ranks.map((r) => [r.symbol, r])), [ranks]);
  const heatmapItems = useMemo(
    () => HEATMAP_SYMS.map((s) => bySym[s]).filter(Boolean).sort((a, b) => Number(b[hmMetric] || 0) - Number(a[hmMetric] || 0)),
    [bySym, hmMetric]
  );

  const filtered = useMemo(
    () =>
      ranks.filter((r) => {
        if (cat === 'ALL' && r.tactical) return false;
        if (cat !== 'ALL' && r.category !== cat) return false;
        if (q && !(r.symbol.toLowerCase().includes(q.toLowerCase()) || String(r.name || '').toLowerCase().includes(q.toLowerCase()))) {
          return false;
        }
        return true;
      }),
    [cat, q, ranks]
  );

  return (
    <div className="glass-panel space-y-5 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
            ENGINE 01 · TOP-DOWN
          </span>
          <h2 className="mt-1 text-xl font-bold text-white">
            {tr(lang, 'Walter Deemer ETF 相對強弱與熱力圖', 'Walter Deemer ETF Relative Strength & Heatmap')}
          </h2>
        </div>
        <span className="font-mono text-xs text-slate-400">
          {tr(lang, '資料日期：', 'As of: ')}
          {data.etf_scan?.data_as_of || '--'}
        </span>
      </div>

      {/* 24-Tile Neon Heatmap */}
      <div className="rounded-xl border border-white/10 bg-[#060812]/65 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-bold text-cyan-200">
            {tr(lang, 'SECTOR & THEME NEON HEATMAP · 24 大板塊與主題熱力圖', 'SECTOR & THEME NEON HEATMAP · 24 Sectors & Themes')}
          </span>
          <div className="flex gap-1.5">
            {(['ret_20d', 'ret_1d', 'ret_40d', 'deemer_score'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setHmMetric(m)}
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  hmMetric === m
                    ? 'border-cyan-400 bg-cyan-400/20 text-white'
                    : 'border-white/15 bg-white/5 text-slate-400 hover:text-white'
                }`}
              >
                {m === 'deemer_score' ? 'Deemer' : m.replace('ret_', '').toUpperCase() + '%'}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {heatmapItems.map((r) => {
            const val = Number(r[hmMetric] || 0);
            const isPos = hmMetric === 'deemer_score' ? val >= 55 : val >= 0;
            return (
              <button
                key={r.symbol}
                type="button"
                onClick={() => onOpenChart(r.symbol)}
                className={`flex flex-col rounded-xl border p-2.5 text-left transition hover:-translate-y-0.5 hover:border-cyan-400 ${
                  isPos
                    ? 'border-emerald-400/35 bg-emerald-500/15'
                    : 'border-rose-400/35 bg-rose-500/15'
                }`}
              >
                <div className="flex w-full items-baseline justify-between font-mono">
                  <strong className="text-sm text-white">{r.symbol}</strong>
                  <span className={`text-xs font-bold ${isPos ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {hmMetric === 'deemer_score' ? val.toFixed(1) : `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`}
                  </span>
                </div>
                <span className="mt-0.5 truncate text-[11px] text-slate-300">{loc(lang, r.name)}</span>
                <span className="mt-1 font-mono text-[10px] text-slate-400">Deemer {r.deemer_score}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters & ETF Ranking Table */}
      <div className="flex flex-wrap gap-2">
        <select
          value={cat}
          onChange={(e) => setCat(e.target.value)}
          className="rounded-xl border border-white/15 bg-[#060812] px-3 py-1.5 text-xs text-white"
        >
          <option value="ALL">{tr(lang, '全部類別（不含槓桿）', 'All Categories (Excl. Leveraged)')}</option>
          <option value="US Sector">US Sector</option>
          <option value="Industry Theme">Industry Theme</option>
          <option value="Broad Index">Broad Index</option>
          <option value="International">International</option>
          <option value="Commodity & Macro">Commodity & Macro</option>
          <option value="Fixed Income & FX">Fixed Income & FX</option>
        </select>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr(lang, '搜尋代號或名稱...', 'Search ticker or name...')}
          className="rounded-xl border border-white/15 bg-[#060812] px-3 py-1.5 text-xs text-white"
        />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs tabular-nums">
          <thead>
            <tr className="border-b border-white/15 text-left font-mono text-[10px] uppercase text-slate-400">
              <th className="py-2 pr-2">#</th>
              <th className="py-2 pr-3">{tr(lang, '代號', 'Ticker')}</th>
              <th className="py-2 pr-3">{tr(lang, '名稱', 'Name')}</th>
              <th className="py-2 pr-3">{tr(lang, '價位', 'Price')}</th>
              <th className="py-2 pr-3">Deemer</th>
              <th className="py-2 pr-3">1D%</th>
              <th className="py-2 pr-3">20D%</th>
              <th className="py-2 pr-3">40D%</th>
              <th className="py-2 pr-3">{tr(lang, '下跌日RS', 'Down-Day RS')}</th>
              <th className="py-2">{tr(lang, '趨勢狀態', 'Trend')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, 40).map((r, idx) => (
              <tr key={r.symbol} className="border-b border-white/6 hover:bg-cyan-400/5">
                <td className="py-2 pr-2 font-mono text-slate-400">{idx + 1}</td>
                <td className="whitespace-nowrap py-2 pr-3 font-mono font-bold text-white">
                  {r.symbol}
                  <button
                    type="button"
                    onClick={() => onOpenChart(r.symbol)}
                    className="ml-1.5 inline-flex h-5 w-5 items-center justify-center rounded border border-cyan-400/30 bg-cyan-400/10 text-cyan-300"
                  >
                    <LineChart className="h-3 w-3" />
                  </button>
                </td>
                <td className="py-2 pr-3 text-slate-200">{loc(lang, r.name)}</td>
                <td className="py-2 pr-3 font-mono text-white">${Number(r.price).toFixed(2)}</td>
                <td className="py-2 pr-3 font-mono font-bold text-cyan-300">{r.deemer_score}</td>
                <td className={`py-2 pr-3 font-mono ${r.ret_1d >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtPct(r.ret_1d)}
                </td>
                <td className={`py-2 pr-3 font-mono ${r.ret_20d >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtPct(r.ret_20d)}
                </td>
                <td className={`py-2 pr-3 font-mono ${r.ret_40d >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtPct(r.ret_40d)}
                </td>
                <td className={`py-2 pr-3 font-mono ${r.down_day_rs >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtPct(r.down_day_rs)}
                </td>
                <td className="py-2 text-slate-300">{loc(lang, r.trend_state)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* =========================================================================
   TAB 04: MINERVINI VCP
   ========================================================================= */
export function MinerviniVcpTab({ lang, data, onOpenChart, onSendToCalc }: SharedTabProps) {
  const [filter, setFilter] = useState<'ALL' | 'ACTIONABLE' | 'SECTOR' | 'RS_EARLY' | 'TIGHT8'>('ALL');
  const candidates: any[] = data.vcp_scan?.candidates || [];
  const rows = useMemo(
    () =>
      candidates.filter((c) => {
        if (filter === 'ACTIONABLE') return String(c.setup_status).startsWith('NEAR_PIVOT') || String(c.setup_status).startsWith('BREAKING_OUT');
        if (filter === 'SECTOR') return !!c.sector_aligned;
        if (filter === 'RS_EARLY') return !!(c.rs_new_high_before_price || c.rs_line_60d_high);
        if (filter === 'TIGHT8') return !!c.stop_within_8pct && Number(c.vol_dryup_ratio) <= 0.85;
        return true;
      }),
    [candidates, filter]
  );

  return (
    <div className="glass-panel space-y-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="rounded-full border border-emerald-400/35 bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-200">
            ENGINE 02 · SEPA / WYCKOFF
          </span>
          <h2 className="mt-1 text-xl font-bold text-white">
            {tr(lang, 'Mark Minervini VCP 波段候選池', 'Mark Minervini VCP Swing Candidates')}
          </h2>
        </div>
        <span className="font-mono text-xs text-slate-400">
          {tr(
            lang,
            `掃描 ${data.vcp_scan?.total_scanned ?? 0} 檔 → Stage-2 ${data.vcp_scan?.stage2_passed ?? 0} 檔`,
            `Scanned ${data.vcp_scan?.total_scanned ?? 0} → ${data.vcp_scan?.stage2_passed ?? 0} Stage-2`
          )}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['ALL', tr(lang, '全部 Stage-2', 'All Stage-2')],
            ['ACTIONABLE', tr(lang, '貼近樞紐 / 突破', 'Near Pivot / Breakout')],
            ['SECTOR', tr(lang, '★ 強勢板塊共振', '★ Leading Sector')],
            ['RS_EARLY', tr(lang, '★ RS 先行創高', '★ RS Early High')],
            ['TIGHT8', tr(lang, '止損 ≤ 8% 且量縮', 'Stop ≤ 8% & Dry-Up')],
          ] as const
        ).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${
              filter === k
                ? 'border-cyan-400 bg-cyan-400/20 text-white'
                : 'border-white/15 bg-white/5 text-slate-300 hover:text-white'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs tabular-nums">
          <thead>
            <tr className="border-b border-white/15 text-left font-mono text-[10px] uppercase text-slate-400">
              <th className="py-2 pr-3">{tr(lang, '代號', 'Ticker')}</th>
              <th className="py-2 pr-3">{tr(lang, '評級', 'Grade')}</th>
              <th className="py-2 pr-3">Score / RS</th>
              <th className="py-2 pr-3">{tr(lang, '現價 / 1D%', 'Price / 1D%')}</th>
              <th className="py-2 pr-3">{tr(lang, '波動收縮', 'VCP')}</th>
              <th className="py-2 pr-3">{tr(lang, '樞紐買點', 'Pivot')}</th>
              <th className="py-2 pr-3">{tr(lang, '建議止損', 'Stop')}</th>
              <th className="py-2">{tr(lang, '操作', 'Action')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 40).map((c) => (
              <tr key={c.symbol} className="border-b border-white/6 hover:bg-cyan-400/5">
                <td className="whitespace-nowrap py-2.5 pr-3 font-mono font-bold text-white">
                  {c.symbol}
                  <button
                    type="button"
                    onClick={() => onOpenChart(c.symbol)}
                    className="ml-1.5 inline-flex h-5 w-5 items-center justify-center rounded border border-cyan-400/30 bg-cyan-400/10 text-cyan-300"
                  >
                    <LineChart className="h-3 w-3" />
                  </button>
                </td>
                <td className="py-2.5 pr-3 text-cyan-200">{loc(lang, c.grade)}</td>
                <td className="py-2.5 pr-3 font-mono">
                  <strong className="text-white">{c.vcp_score}</strong> / RS {c.rs_rank}
                </td>
                <td className="py-2.5 pr-3 font-mono">
                  ${Number(c.price).toFixed(2)}{' '}
                  <span className={c.ret_1d >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {fmtPct(c.ret_1d)}
                  </span>
                </td>
                <td className="py-2.5 pr-3 font-mono text-slate-300">{c.contractions}</td>
                <td className="py-2.5 pr-3 font-mono font-bold text-white">${Number(c.pivot_buy).toFixed(2)}</td>
                <td className="py-2.5 pr-3 font-mono text-rose-300">
                  ${Number(c.suggested_stop).toFixed(2)} ({c.stop_dist_pct}%)
                </td>
                <td className="py-2.5">
                  <button
                    type="button"
                    onClick={() => onSendToCalc(c.symbol, 'VCP_SWING', c.pivot_buy, c.suggested_stop)}
                    className="btn-neon rounded-full px-3 py-1 text-[11px] font-bold"
                  >
                    {tr(lang, '算倉', 'Size')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* =========================================================================
   TAB 05: POSITION SIZING CALCULATOR & TRADING JOURNAL
   ========================================================================= */
export interface JournalTabProps {
  lang: Lang;
  config: AccountConfig;
  trades: TradeRecord[];
  calcDraft: { symbol: string; engine: string; entry: string; stop: string; level: number };
  onChangeDraft: (next: { symbol: string; engine: string; entry: string; stop: string; level: number }) => void;
  onAddTrade: (t: Omit<TradeRecord, 'id'>) => void;
  onMoveBe: (id: number) => void;
  onDeleteTrade: (id: number) => void;
}

export function JournalSizingTab({
  lang,
  config,
  trades,
  calcDraft,
  onChangeDraft,
  onAddTrade,
  onMoveBe,
  onDeleteTrade,
}: JournalTabProps) {
  const [notes, setNotes] = useState('');
  const [grade, setGrade] = useState('A');

  const calc = useMemo(() => {
    const e = parseFloat(calcDraft.entry);
    const s = parseFloat(calcDraft.stop);
    if (!e || !s || s >= e) return null;
    return calcPositionClientSide(
      {
        symbol: calcDraft.symbol,
        engine_type: calcDraft.engine,
        entry_price: e,
        stop_price: s,
        exposure_level: calcDraft.level,
      },
      config,
      lang
    );
  }, [calcDraft, config, lang]);

  const openTrades = trades.filter((t) => t.status === 'OPEN');
  const closedTrades = trades.filter((t) => t.status === 'CLOSED');

  const handleLog = () => {
    if (!calc || calc.status !== 'ok' || calc.recommended_shares <= 0 || !calcDraft.symbol.trim()) return;
    onAddTrade({
      symbol: calcDraft.symbol.trim().toUpperCase(),
      engine_type: calc.engine_type,
      bucket: calc.bucket,
      broker: calc.broker,
      status: 'OPEN',
      setup_grade: grade,
      entry_date: new Date().toISOString().slice(0, 10),
      entry_price: calc.entry_price,
      initial_stop: calc.stop_price,
      current_stop: calc.stop_price,
      shares: calc.recommended_shares,
      initial_risk_usd: calc.dollar_risk_usd,
      realized_pnl: 0,
      return_pct: 0,
      r_multiple: 0,
      discipline_ok: grade !== 'FOMO',
      notes,
    });
    setNotes('');
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Calculator */}
        <div className="glass-panel rounded-2xl p-5">
          <span className="rounded-full border border-emerald-400/35 bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-200">
            POSITION SIZING
          </span>
          <h2 className="mt-1 text-lg font-bold text-white">
            {tr(lang, '倉位計算器與掛單生成', 'Position Sizing Calculator')}
          </h2>

          <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">{tr(lang, '代號', 'Ticker')}</span>
              <input
                value={calcDraft.symbol}
                onChange={(e) => onChangeDraft({ ...calcDraft, symbol: e.target.value.toUpperCase() })}
                placeholder="NVDA"
                className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 font-mono text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{tr(lang, '策略引擎', 'Engine')}</span>
              <select
                value={calcDraft.engine}
                onChange={(e) => onChangeDraft({ ...calcDraft, engine: e.target.value })}
                className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 text-white"
              >
                <option value="VCP_SWING">VCP_SWING (IBKR 85%)</option>
                <option value="ETF_DEEMER">ETF_DEEMER (IBKR 85%)</option>
                <option value="EP_GAP">EP_GAP (FUTU 15%)</option>
                <option value="SMALLCAP_INTRA">SMALLCAP_INTRA (FUTU 15%)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{tr(lang, '進場價 ($)', 'Entry ($)')}</span>
              <input
                type="number"
                step="0.01"
                value={calcDraft.entry}
                onChange={(e) => onChangeDraft({ ...calcDraft, entry: e.target.value })}
                placeholder="125.50"
                className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 font-mono text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{tr(lang, '止損價 ($)', 'Stop ($)')}</span>
              <input
                type="number"
                step="0.01"
                value={calcDraft.stop}
                onChange={(e) => onChangeDraft({ ...calcDraft, stop: e.target.value })}
                placeholder="119.00"
                className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 font-mono text-white"
              />
            </label>
          </div>

          {calc && calc.status === 'ok' && (
            <div className="mt-4 space-y-3 rounded-xl border border-cyan-400/25 bg-[#060812]/75 p-3.5">
              <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
                <div>
                  <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '建議股數', 'Shares')}</span>
                  <strong className="text-base text-white">{calc.recommended_shares}</strong>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '倉位金額', 'Position')}</span>
                  <strong className="text-white">{fmtUsd(calc.position_usd)}</strong>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '實質風險', 'Risk')}</span>
                  <strong className="text-amber-300">{fmtUsd(calc.dollar_risk_usd)}</strong>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-400">{tr(lang, '止損距', 'Stop %')}</span>
                  <strong className="text-rose-400">{calc.stop_dist_pct}%</strong>
                </div>
              </div>
              {calc.warnings.map((w, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200"
                >
                  • {w.text}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <select
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  className="rounded-xl border border-white/15 bg-[#0b0e1c] px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="A+">A+</option>
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="FOMO">FOMO</option>
                </select>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={tr(lang, '進場理由備註...', 'Entry thesis...')}
                  className="min-w-0 flex-1 rounded-xl border border-white/15 bg-[#0b0e1c] px-3 py-1.5 text-xs text-white"
                />
                <button type="button" onClick={handleLog} className="btn-neon rounded-full px-4 py-1.5 text-xs font-bold">
                  {tr(lang, '寫入日誌', 'Log Trade')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Open Positions Summary */}
        <div className="glass-panel rounded-2xl p-5">
          <span className="rounded-full border border-violet-400/35 bg-violet-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-violet-200">
            OPEN POSITIONS & JOURNAL
          </span>
          <h2 className="mt-1 text-lg font-bold text-white">
            {tr(lang, `現有持倉 (${openTrades.length}) 與平倉紀錄 (${closedTrades.length})`, `Open Positions (${openTrades.length}) & Closed (${closedTrades.length})`)}
          </h2>
          {openTrades.length === 0 ? (
            <p className="mt-4 text-xs text-slate-400">
              {tr(lang, '目前無未平倉持倉。透過左側算倉器即可一鍵寫入開倉日誌。', 'No open positions. Use the sizing calculator on the left to log a trade.')}
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {openTrades.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#060812]/70 p-3 text-xs"
                >
                  <div>
                    <strong className="font-mono text-sm text-white">{t.symbol}</strong>{' '}
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200">
                      {t.broker} · {t.shares} {tr(lang, '股', 'sh')}
                    </span>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                      {tr(lang, '進', 'In')} ${t.entry_price.toFixed(2)} · {tr(lang, '損', 'Stop')} ${t.current_stop.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {t.current_stop < t.entry_price && (
                      <button
                        type="button"
                        onClick={() => onMoveBe(t.id)}
                        className="rounded-full border border-emerald-400/45 bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200"
                      >
                        {tr(lang, '移保本', 'Move BE')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteTrade(t.id)}
                      className="rounded-full border border-rose-400/40 bg-rose-500/15 p-1.5 text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* =========================================================================
   TAB 06: MACRO DESK, 9 BREADTH SIGNALS & FORWARD SIGNAL AUDIT
   ========================================================================= */
export function MacroAuditTab({ lang, data }: { lang: Lang; data: TerminalData }) {
  const reg = data.etf_scan?.regime;
  const mac = data.macro_desk || {};
  const df = mac.distribution_ftd || {};
  const cal = mac.calendar || {};
  const led = data.signal_ledger || {};
  const runs = data.scan_history || [];

  return (
    <div className="space-y-5">
      {/* 9-Signal Breadth Card */}
      <div className="glass-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
              MARKET REGIME & BREADTH
            </span>
            <h2 className="mt-1 text-xl font-bold text-white">
              {tr(lang, '宏觀市場燈號與 9 項廣度指標', 'Market Regime Gauge & 9 Breadth Signals')}
            </h2>
          </div>
          {reg && (
            <span className="font-mono text-xl font-bold text-cyan-300">
              {reg.score} / 100 · Level {reg.recommended_exposure_level}
            </span>
          )}
        </div>
        {reg && (
          <>
            <p className="mt-2 text-xs text-slate-300">{loc(lang, reg.guidance)}</p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries(reg.signals || {}).map(([k, v]) => (
                <div
                  key={k}
                  className={`rounded-lg border px-2.5 py-2 text-center text-xs font-semibold ${
                    v
                      ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                      : 'border-rose-400/30 bg-rose-500/12 text-rose-200'
                  }`}
                >
                  {v ? '✓ ' : '✕ '}
                  {loc(lang, k)}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* D-Days & Macro Calendar */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="glass-panel rounded-2xl p-5">
          <h3 className="text-base font-bold text-white">
            {tr(lang, 'O’Neil 派發日與跨資產指標', "O'Neil Distribution Days & Cross-Asset")}
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {['SPY', 'QQQ'].map((sym) => {
              const d = df[sym];
              if (!d) return null;
              return (
                <div key={sym} className="rounded-xl border border-white/10 bg-[#060812]/70 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <strong className="font-mono text-base text-white">{sym}</strong>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                      {loc(lang, d.dd_label)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-cyan-200">{loc(lang, d.ftd_label)}</div>
                </div>
              );
            })}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(mac.cross_asset || []).map((item: any, idx: number) => (
              <div key={idx} className="rounded-xl border border-white/8 bg-[#060812]/65 p-2.5 text-xs">
                <div className="text-[10px] text-slate-400">{loc(lang, item.label)}</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-white">{item.value}</div>
                <div className="font-mono text-[10px] text-slate-400">{loc(lang, item.sub)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-5">
          <h3 className="text-base font-bold text-white">
            {tr(lang, '美國重磅宏觀事件日曆 (HKT)', 'Major US Macro Calendar (HKT)')}
          </h3>
          <div className="mt-3 space-y-2">
            {(cal.upcoming || []).slice(0, 6).map((ev: any, idx: number) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#060812]/70 px-3 py-2 text-xs"
              >
                <div>
                  <span className="mr-2 rounded bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-200">
                    {ev.code}
                  </span>
                  <span className="font-semibold text-white">{loc(lang, ev.title)}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-cyan-200">{ev.datetime_hkt}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Forward Signal Audit & Heartbeat */}
      <div className="glass-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-white">
            {tr(lang, '訊號勝率回填與掃描心跳紀錄', 'Forward Signal Audit & Scan Heartbeat')}
          </h3>
          <span className="font-mono text-xs text-slate-400">
            {tr(lang, `追蹤 ${led.total_signals ?? 0} 筆 · 心跳 ${runs.length} 次`, `Tracked ${led.total_signals ?? 0} · Runs ${runs.length}`)}
          </span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-white/15 text-left font-mono text-[10px] uppercase text-slate-400">
                <th className="py-2 pr-3">{tr(lang, '掃描時間', 'Time (HKT)')}</th>
                <th className="py-2 pr-3">SPY</th>
                <th className="py-2 pr-3">{tr(lang, '大盤燈號', 'Regime')}</th>
                <th className="py-2 pr-3">{tr(lang, '買入機會', 'Ideas')}</th>
                <th className="py-2">Top Picks</th>
              </tr>
            </thead>
            <tbody>
              {runs.slice(0, 10).map((r: any, idx: number) => (
                <tr key={idx} className="border-b border-white/6">
                  <td className="py-2 pr-3 font-mono text-white">{fmtHktTime(r.scanned_at)}</td>
                  <td className="py-2 pr-3 font-mono text-slate-200">
                    {r.spy_price ? `$${Number(r.spy_price).toFixed(2)}` : '--'}
                  </td>
                  <td className="py-2 pr-3 font-mono text-cyan-200">
                    {r.regime_light} {r.regime_score}
                  </td>
                  <td className="py-2 pr-3 font-mono text-white">{r.buy_ideas ?? 0}</td>
                  <td className="py-2 font-mono text-slate-300">{(r.top_picks || []).join(', ') || '--'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
