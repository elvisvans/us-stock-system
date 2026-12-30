export type Lang = 'zh' | 'en';
export type MainTabId = 'brief' | 'pulse' | 'screener' | 'track';
export type LukTier = 'LEADING' | 'AVERAGE' | 'LAGGING';
export type ChartInterval = 'D' | '15' | '60';

export interface AccountConfig {
  account: {
    total_equity_usd: number;
    core_swing_broker: string;
    core_swing_allocation_pct: number;
    core_swing_equity_usd: number;
    smallcap_broker: string;
    smallcap_allocation_pct: number;
    smallcap_equity_usd: number;
  };
  risk_rules: {
    core_swing: {
      default_risk_per_trade_pct_of_bucket: number;
      max_risk_per_trade_pct_of_bucket: number;
      max_stop_distance_pct: number;
      ideal_stop_distance_pct: number;
      max_single_position_pct_of_bucket: number;
      max_etf_position_pct_of_bucket: number;
      max_concurrent_positions: number;
      elder_monthly_max_drawdown_pct: number;
      consecutive_loss_halve_threshold: number;
    };
    smallcap: {
      default_risk_per_trade_pct_of_bucket: number;
      max_risk_per_trade_pct_of_total_equity: number;
      max_stop_distance_pct: number;
      max_single_position_pct_of_bucket: number;
      max_concurrent_positions: number;
      daily_max_loss_r: number;
      weekly_max_loss_r: number;
    };
  };
  progressive_exposure: {
    levels: Array<{
      level: number;
      name: string;
      max_invested_pct: number;
      risk_multiplier: number;
    }>;
  };
}

export interface TradeRecord {
  id: number;
  symbol: string;
  engine_type: string;
  bucket: string;
  broker: string;
  status: 'OPEN' | 'CLOSED';
  setup_grade: string;
  entry_date: string;
  exit_date?: string | null;
  entry_price: number;
  initial_stop: number;
  current_stop: number;
  exit_price?: number | null;
  shares: number;
  initial_risk_usd: number;
  realized_pnl: number;
  return_pct: number;
  r_multiple: number;
  discipline_ok: boolean;
  rule_violation?: string;
  notes?: string;
  target_1r?: number;
  target_2r?: number;
}

export interface CryptoQuote {
  symbol: string;
  name: string;
  tv_symbol: string;
  price: number;
  change_24h: number | null;
}

export interface BuyPick {
  symbol: string;
  name: string;
  engine_type: string;
  broker: string;
  horizon: string;
  action_code: string;
  action_zh: string;
  confidence: number;
  grade: string;
  price: number;
  ret_1d: number;
  sector_tag?: string;
  sector_etf?: string;
  broad_sector?: string;
  sector_name?: string;
  industry?: string;
  sector_source?: string;
  ext_21ema_atr?: number | null;
  beta_spy?: number | null;
  entry_price: number;
  max_chase_limit: number;
  stop_price: number;
  stop_dist_pct: number;
  target_1r?: number;
  target_1_5r?: number;
  target_2r: number;
  target_3r: number;
  suggested_shares_default?: number;
  order_hint: string;
  metrics_summary: string;
  reasons: string[];
  caution: string;
  futu_turnover_usd?: number | null;
  futu_spread_pct?: number | null;
  futu_main_flow_usd?: number | null;
  futu_main_flow_tone?: string | null;
  luk_tier?: LukTier;
  reclaim_ma?: string;
  avg_dollar_vol_m?: number | null;
  rs_rank?: number | null;
}

export interface FreshScanItem {
  symbol?: string;
  tickers?: string[];
  name?: string;
  company?: string;
  title?: string;
  price?: number | null;
  overnight_price?: number | null;
  change_pct?: number | null;
  overnight_change_ratio?: number | null;
  volume?: number | null;
  overnight_volume?: number | null;
  turnover?: number | null;
  overnight_turnover?: number | null;
  source?: string;
  publisher?: string;
  link?: string;
  time_label?: string;
  published?: string;
  scanned_at?: string;
  kind?: string;
}

export interface FreshScanBlock {
  status: string;
  kind: string;
  kind_zh?: string;
  source?: string;
  items: FreshScanItem[];
  tickers?: string[];
}

export interface TerminalData {
  manifest: Record<string, any> | null;
  etf_scan: Record<string, any> | null;
  vcp_scan: Record<string, any> | null;
  smallcap_scan: Record<string, any> | null;
  buy_opportunities: Record<string, any> | null;
  macro_desk: Record<string, any> | null;
  signal_ledger: Record<string, any> | null;
  scan_history: any[];
  dataSourceLabel: string;
}
