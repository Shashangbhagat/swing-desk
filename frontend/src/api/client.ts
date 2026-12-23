const rawApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const API_BASE_URL = rawApiBaseUrl
  ? rawApiBaseUrl.replace(/\/+$/, '').replace(/\/api$/, '')
  : import.meta.env.DEV
    ? 'http://localhost:8000'
    : '';

export interface HealthResponse {
  status: string;
  db: string;
  timestamp: string;
}

export interface AppSettings {
  id: number;
  portfolio_capital: number;
  default_risk_pct: number;
  monthly_breaker_pct: number;
  updated_at: string;
}

export interface AppSettingsUpdate {
  portfolio_capital: number;
  default_risk_pct: number;
  monthly_breaker_pct: number;
}

export interface IndexSymbolCount {
  symbol: string;
  display_name: string;
  bar_count: number;
  latest_date: string | null;
}

export interface DataSyncLog {
  id: number;
  sync_type: 'BHAVCOPY_UPLOAD' | 'BHAVCOPY_FETCH' | 'INDICES_SYNC' | string;
  target_date: string | null;
  status: 'SUCCESS' | 'FAILED' | string;
  rows_ingested: number;
  message: string | null;
  created_at: string;
}

export interface DataStatusResponse {
  latest_bhavcopy_date: string | null;
  bhavcopy_dates_count: number;
  latest_index_date: string | null;
  cached_indices_count: number;
  index_symbol_counts: IndexSymbolCount[];
  recent_logs: DataSyncLog[];
}

export interface BhavcopyActionResponse {
  status: 'SUCCESS' | 'FAILED' | string;
  target_date: string | null;
  rows_ingested: number;
  saved_path: string | null;
  message: string;
}

export interface IndexSyncDetail {
  symbol: string;
  display_name: string;
  rows_ingested: number;
  latest_date: string | null;
  note: string | null;
}

export interface MarketIndicesSyncResponse {
  status: 'SUCCESS' | 'FAILED' | string;
  rows_ingested: number;
  symbols_synced: number;
  latest_date: string | null;
  message: string;
  details: IndexSyncDetail[];
}

export interface DeliveryStatsResponse {
  symbol: string;
  latest_trade_date: string;
  delivery_pct: number | null;
  delivery_qty: number | null;
  turnover_lakhs: number | null;
  avg_delivery_pct_20d: number | null;
  avg_turnover_lakhs_20d: number | null;
  avg_delivery_qty_20d: number | null;
  sessions_count: number;
}

export interface RegimeHistoryPoint {
  date: string;
  close: number;
  ema_20: number;
  ema_50: number;
}

export interface IndexRegimeMetrics {
  symbol: string;
  display_name: string;
  as_of_date: string;
  close: number;
  day_change_pct: number;
  ema_20: number;
  ema_50: number;
  ema_20_slope: number;
  ema_50_slope: number;
  distance_from_20ema_pct: number;
  distance_from_50ema_pct: number;
  individual_status: 'GREEN' | 'YELLOW' | 'RED' | string;
  vix_5d_change_pct: number | null;
  fallback_used: boolean;
  history: RegimeHistoryPoint[];
}

export interface RegimeSummaryResponse {
  status: 'GREEN' | 'YELLOW' | 'RED' | 'NO_DATA' | string;
  label: string;
  action: string;
  allowed_risk_pct: number;
  max_open_positions: number;
  reasons: string[];
  as_of_date: string | null;
  nifty_50: IndexRegimeMetrics | null;
  midcap_150: IndexRegimeMetrics | null;
  india_vix: IndexRegimeMetrics | null;
}

export interface SectorHistoryPoint {
  date: string;
  sector_norm: number;
  nifty_norm: number;
  rs_line: number;
}

export interface SectorBenchmarkMetrics {
  symbol: string;
  name: string;
  latest_close: number;
  day_change_pct: number;
  ret_1m_pct: number;
  ret_3m_pct: number;
}

export interface FocusSectorItem {
  symbol: string;
  name: string;
  rank: number;
  rs_score: number;
  trend_status: string;
}

export interface SectorRelativeStrengthItem {
  rank: number;
  symbol: string;
  name: string;
  latest_close: number;
  day_change_pct: number;
  ret_1m_pct: number;
  ret_3m_pct: number;
  rs_1m: number;
  rs_3m: number;
  rs_ratio_now: number;
  rs_score: number;
  ema_20: number;
  ema_50: number;
  trend_status: 'LEADING' | 'IMPROVING' | 'WEAKENING' | 'LAGGING' | string;
  is_focus_sector: boolean;
  history_60d: SectorHistoryPoint[];
}

export interface SectorRelativeStrengthResponse {
  status: 'OK' | 'NO_DATA' | string;
  message: string | null;
  as_of_date: string | null;
  benchmark: SectorBenchmarkMetrics | null;
  focus_sectors: FocusSectorItem[];
  sectors: SectorRelativeStrengthItem[];
}

export interface WatchlistItem {
  id: number;
  symbol: string;
  sector: string;
  is_active: boolean;
  added_at: string;
}

export interface WatchlistSyncResponse {
  synced: number;
  failed: number;
  failed_symbols: string[];
  total_bars: number;
  message: string;
}

export type ScreenerSetupType =
  | 'ALL'
  | 'VCP'
  | 'GAP_UP_PULLBACK'
  | 'BASE_BREAKOUT'
  | 'EMA20_PULLBACK';

export interface RiskFlagDetail {
  code: string;
  severity: 'BLOCK' | 'WARN' | string;
  label: string;
  detail: string;
}

export interface StockRiskCheckResponse {
  symbol: string;
  sector: string | null;
  risk_status: 'CLEAR' | 'CAUTION' | 'BLOCKED' | string;
  flags: RiskFlagDetail[];
  is_asm_gsm: boolean;
  surveillance_stage: string | null;
  earnings_date: string | null;
  days_to_earnings: number | null;
  circuit_risk: boolean;
  sector_open_count: number;
  sector_open_symbols: string[];
}

export interface RiskFlagRow {
  id: number;
  symbol: string;
  is_asm_gsm: boolean;
  surveillance_stage: string | null;
  earnings_date: string | null;
  earnings_source: string | null;
  earnings_updated_at: string | null;
  circuit_risk: boolean;
  notes: string | null;
  updated_at: string;
}

export interface SectorExposureItem {
  sector: string;
  open_count: number;
  max_allowed: number;
  symbols: string[];
}

export interface RiskFlagsListResponse {
  flags: RiskFlagRow[];
  sector_exposure: SectorExposureItem[];
}

export interface RiskFlagUpdatePayload {
  is_asm_gsm?: boolean;
  surveillance_stage?: string | null;
  earnings_date?: string | null;
  circuit_risk?: boolean;
  notes?: string | null;
}

export interface EarningsSyncResponse {
  checked: number;
  updated: number;
  skipped: number;
  failed: number;
  message: string;
}

export interface AsmGsmUploadResponse {
  rows_ingested: number;
  symbols: string[];
  message: string;
}

export type ExitMode = 'FIXED_OCO' | 'PARTIAL_TRAIL';

export interface PlannerCalculateRequest {
  symbol: string;
  sector?: string;
  setup_type?: string;
  entry_price: number;
  stop_loss: number;
  target_price: number;
  portfolio_capital?: number;
  risk_pct?: number;
  exit_mode?: ExitMode;
}

export interface GttLevels {
  buy_trigger: number;
  buy_limit: number;
  sl_trigger: number;
  sl_limit: number;
  target_trigger: number;
  target_limit: number;
}

export interface PlannerRuleCheck {
  code: string;
  status: 'PASS' | 'WARN' | 'FAIL' | string;
  label: string;
  detail: string;
}

export interface PlannerCalculateResponse {
  symbol: string;
  sector: string;
  setup_type: string;
  entry_price: number;
  stop_loss: number;
  target_price: number;
  portfolio_capital: number;
  risk_pct: number;
  regime_status: string;
  regime_label: string;
  regime_allowed_risk_pct: number;
  open_positions_count: number;
  max_open_positions: number;
  risk_per_share: number;
  reward_per_share: number;
  stop_distance_pct: number;
  target_distance_pct: number;
  rr_ratio: number;
  max_gap_entry_price: number;
  max_rupee_risk: number;
  qty_by_risk: number;
  qty_by_cap: number;
  recommended_qty: number;
  position_value: number;
  capital_allocation_pct: number;
  actual_rupee_risk: number;
  actual_rupee_reward: number;
  breakeven_1r_price: number;
  trail_2r_price: number;
  gtt_levels: GttLevels;
  exit_mode: ExitMode | string;
  tp1_qty: number;
  runner_qty: number;
  tp1_price: number;
  trail_ema: number;
  leg1_gtt_copy: string | null;
  leg2_gtt_copy: string | null;
  checks: PlannerRuleCheck[];
  overall_status: 'READY' | 'CAUTION' | 'BLOCKED' | string;
}

export interface PlannerSaveRequest extends PlannerCalculateRequest {
  quantity?: number;
  status?: 'PLANNED' | 'OPEN';
  entry_date?: string;
  notes?: string;
  secondary_setups?: string;
}

export interface PlannedTrade {
  id: number;
  symbol: string;
  sector: string;
  setup_type: string;
  secondary_setups: string | null;
  status: 'PLANNED' | 'OPEN' | 'CLOSED' | string;
  entry_price: number;
  stop_loss: number;
  target_price: number;
  quantity: number;
  exit_mode: ExitMode | string;
  partial_exit_qty: number | null;
  partial_exit_price: number | null;
  partial_exit_date: string | null;
  remaining_qty: number | null;
  trail_ema: number;
  exit_price: number | null;
  charges: number;
  entry_date: string;
  exit_date: string | null;
  notes: string | null;
}

export interface OpenPlannedTradeRequest {
  entry_price?: number;
  quantity?: number;
  entry_date?: string;
  notes?: string;
}

export interface AutoPlanRequest {
  dry_run?: boolean;
  max_new_plans?: number;
  default_rr?: number;
  require_focus_sector?: boolean;
  require_delivery_spike?: boolean;
  use_backtest_profile?: boolean;
  auto_select_exit_mode?: boolean;
}

export interface AutoPlanSelectedItem {
  symbol: string;
  sector: string;
  setup_type: string;
  setup_types: string[];
  secondary_setups: string | null;
  entry_price: number;
  stop_loss: number;
  target_price: number;
  quantity: number;
  position_value: number;
  capital_allocation_pct: number;
  actual_rupee_risk: number;
  actual_rupee_reward: number;
  rr_ratio: number;
  stop_dist_pct: number;
  delivery_spike: boolean | null;
  sector_rs_rank: number;
  note: string;
  rs_vs_nifty: number | null;
  rs_vs_sector: number | null;
  rs_percentile: number | null;
  chosen_exit_mode: ExitMode | string;
  backtest_status: 'ALLOW' | 'LOW_SAMPLE' | 'BLOCK' | string | null;
  backtest_expectancy_r: number | null;
}

export interface AutoPlanSkippedItem {
  symbol: string;
  sector: string;
  setup_types: string[];
  code: string;
  reason: string;
  rs_vs_nifty: number | null;
  rs_vs_sector: number | null;
  rs_percentile: number | null;
}

export interface AutoPlanResponse {
  status:
    | 'OK'
    | 'BLOCKED_BY_BREAKER'
    | 'BLOCKED_BY_REGIME'
    | 'MAX_POSITIONS_REACHED'
    | string;
  message: string;
  dry_run: boolean;
  regime_status: string;
  allowed_risk_pct: number;
  remaining_slots: number;
  selected: AutoPlanSelectedItem[];
  skipped: AutoPlanSkippedItem[];
  saved_trade_ids: number[];
  backtest_profile_used: boolean;
  backtest_generated_at: string | null;
}

export interface ChargesBreakdown {
  buy_value: number;
  sell_value: number;
  total_turnover: number;
  brokerage: number;
  stt: number;
  exchange_txn_charge: number;
  sebi_fee: number;
  stamp_duty: number;
  gst: number;
  dp_charge: number;
  total: number;
}

export interface OpenTradeEnriched {
  id: number;
  symbol: string;
  sector: string;
  setup_type: string;
  secondary_setups: string | null;
  entry_price: number;
  initial_stop_loss: number;
  stop_loss: number;
  target_price: number;
  quantity: number;
  entry_date: string;
  notes: string | null;
  exit_mode: ExitMode | string;
  partial_exit_qty: number | null;
  partial_exit_price: number | null;
  partial_exit_date: string | null;
  remaining_qty: number;
  trail_ema: number;
  trail_ema_value: number | null;
  latest_close: number | null;
  trail_alert: boolean;
  current_price: number;
  price_as_of: string | null;
  price_source: 'CACHED_BAR' | 'ENTRY_FALLBACK' | string;
  unrealized_pnl: number;
  unrealized_r: number;
  trading_days_held: number;
  management_signal:
    | 'HOLD'
    | 'MOVE_TO_BREAKEVEN'
    | 'TRAIL_2R'
    | 'TIME_STOP_WARN'
    | string;
  breakeven_price: number;
}

export interface ClosedTrade {
  id: number;
  symbol: string;
  sector: string;
  setup_type: string;
  secondary_setups: string | null;
  status: string;
  entry_price: number;
  initial_stop_loss: number | null;
  stop_loss: number;
  target_price: number;
  quantity: number;
  exit_mode: ExitMode | string;
  partial_exit_qty: number | null;
  partial_exit_price: number | null;
  partial_exit_date: string | null;
  remaining_qty: number | null;
  trail_ema: number;
  exit_price: number | null;
  charges: number;
  gross_pnl: number | null;
  net_pnl: number | null;
  r_multiple: number | null;
  exit_reason: string | null;
  entry_date: string;
  exit_date: string | null;
  notes: string | null;
}

export interface SetupBreakdownItem {
  setup_type: string;
  count: number;
  wins: number;
  win_rate_pct: number;
  net_pnl: number;
  avg_r: number;
}

export interface EquityCurvePoint {
  exit_date: string;
  symbol: string;
  trade_net_pnl: number;
  cumulative_net_pnl: number;
}

export interface JournalSummary {
  month: string;
  portfolio_capital: number;
  monthly_breaker_pct: number;
  month_net_pnl: number;
  monthly_drawdown_pct: number;
  breaker_triggered: boolean;
  breaker_limit_rupees: number;
  total_trades: number;
  wins: number;
  losses: number;
  win_rate_pct: number;
  total_gross_pnl: number;
  total_charges: number;
  total_net_pnl: number;
  avg_r: number;
  avg_win_r: number;
  avg_loss_r: number;
  expectancy_r: number;
  profit_factor: number | null;
  trades_to_review_milestone: number;
  setup_breakdown: SetupBreakdownItem[];
  equity_curve: EquityCurvePoint[];
}

export interface PartialExitPayload {
  partial_exit_qty: number;
  partial_exit_price: number;
  partial_exit_date: string;
}

export interface CloseTradePayload {
  exit_price: number;
  exit_date?: string;
  exit_reason: string;
  charges?: number;
  notes?: string;
}

export interface StockChartBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema_9: number;
  ema_15: number;
  ema_20: number;
  ema_50: number;
}

export interface StockChartResponse {
  symbol: string;
  bars: StockChartBar[];
}

export type BacktestSetupFilter =
  | 'ALL'
  | 'BASE_BREAKOUT'
  | 'EMA20_PULLBACK'
  | 'VCP'
  | 'GAP_UP_PULLBACK';

export interface BacktestRunRequest {
  setup_filter?: BacktestSetupFilter;
  exit_mode?: ExitMode;
  initial_capital?: number;
  risk_pct?: number;
  max_stop_pct?: number;
  fixed_rr?: number;
  max_open_positions?: number;
  include_charges?: boolean;
  regime_filter?: boolean;
}

export interface BacktestSummary {
  total_trades: number;
  wins: number;
  losses: number;
  win_rate_pct: number;
  gross_pnl: number;
  total_charges: number;
  net_pnl: number;
  return_pct: number;
  initial_capital: number;
  ending_equity: number;
  profit_factor: number | null;
  avg_r: number;
  expectancy_r: number;
  max_drawdown_pct: number;
  avg_holding_days: number;
}

export interface BacktestSetupBreakdown {
  setup_type: string;
  count: number;
  wins: number;
  win_rate_pct: number;
  profit_factor: number | null;
  avg_r: number;
  net_pnl: number;
}

export interface BacktestRegimeBreakdown {
  regime: string;
  count: number;
  wins: number;
  win_rate_pct: number;
  profit_factor: number | null;
  avg_r: number;
  net_pnl: number;
}

export interface BacktestEquityPoint {
  date: string;
  equity: number;
}

export interface BacktestTradeRecord {
  symbol: string;
  setup_type: string;
  regime_at_entry: string;
  entry_date: string;
  entry_price: number;
  exit_date: string;
  exit_price: number;
  quantity: number;
  exit_reason: string;
  r_multiple: number;
  gross_pnl: number;
  charges: number;
  net_pnl: number;
  holding_days: number;
}

export interface BacktestRunResponse {
  status: 'OK' | 'NO_DATA' | string;
  message: string;
  start_date: string | null;
  end_date: string | null;
  trading_days_replayed: number;
  total_signals_generated: number;
  summary: BacktestSummary;
  by_setup: BacktestSetupBreakdown[];
  by_regime: BacktestRegimeBreakdown[];
  equity_curve: BacktestEquityPoint[];
  trades: BacktestTradeRecord[];
}

export interface CalibrateProfileRequest {
  min_trades?: number;
  initial_capital?: number;
  risk_pct?: number;
  max_stop_pct?: number;
  fixed_rr?: number;
  max_open_positions?: number;
  include_charges?: boolean;
  regime_filter?: boolean;
}

export interface SetupRecommendedRule {
  status: 'ALLOW' | 'BLOCK' | 'LOW_SAMPLE' | string;
  best_exit_mode: ExitMode | string;
  expectancy_r: number;
  profit_factor: number | null;
  total_trades: number;
  win_rate_pct: number;
  net_pnl: number;
}

export interface BacktestModeSnapshot {
  summary: BacktestSummary;
  by_setup: BacktestSetupBreakdown[];
}

export interface BacktestProfile {
  id: number;
  generated_at: string;
  window_bars_note: string;
  regime_filter: boolean;
  include_charges: boolean;
  fixed_oco: BacktestModeSnapshot;
  partial_trail: BacktestModeSnapshot;
  recommended_rules: Record<string, SetupRecommendedRule>;
}

export interface LatestBacktestProfileResponse {
  profile: BacktestProfile | null;
}

export interface SetupMatchDetail {
  suggested_entry: number;
  suggested_stop: number;
  stop_dist_pct: number;
  meta?: Record<string, unknown> | null;
}

export interface ScreenerCandidate {
  symbol: string;
  sector: string;
  in_focus_sector: boolean;
  setup_type:
    | 'VCP'
    | 'GAP_UP_PULLBACK'
    | 'BASE_BREAKOUT'
    | 'EMA20_PULLBACK'
    | 'WATCHLIST'
    | string;
  setup_types: string[];
  setup_count: number;
  setup_details: Record<string, SetupMatchDetail>;
  as_of_date: string;
  close: number;
  day_change_pct: number;
  ema_20: number;
  ema_50: number;
  atr_14: number;
  avg_turnover_20d_cr: number;
  turnover_source: 'BHAVCOPY' | 'OHLCV_ESTIMATE' | string;
  delivery_pct: number | null;
  avg_delivery_pct_20d: number | null;
  delivery_ratio: number | null;
  delivery_spike: boolean | null;
  suggested_entry: number;
  suggested_stop: number;
  stop_dist_pct: number;
  note: string;
  risk_status: 'CLEAR' | 'CAUTION' | 'BLOCKED' | string;
  risk_flags: RiskFlagDetail[];
  earnings_date: string | null;
  days_to_earnings: number | null;
  is_asm_gsm: boolean;
  sector_open_count: number;
  rs_vs_nifty: number | null;
  rs_vs_sector: number | null;
  rs_percentile: number | null;
  pattern_meta?: {
    leg_depths_pct?: number[];
    vol_dryup_ratio?: number;
    pivot_high?: number;
  } | null;
}

export interface MissingBarsItem {
  symbol: string;
  sector: string;
  bars_count: number;
}

export interface ScreenerScanParams {
  setup?: string | string[];
  match_mode?: 'ANY' | 'ALL';
  min_setups?: number;
  focus_only?: boolean;
  delivery_only?: boolean;
  leaders_only?: boolean;
  min_price?: number;
  min_turnover_cr?: number;
  include_all?: boolean;
  hide_blocked?: boolean;
}

export interface ScreenerScanResponse {
  as_of_date: string | null;
  focus_sectors: string[];
  scanned_count: number;
  passed_filters_count: number;
  matches: ScreenerCandidate[];
  missing_bars: MissingBarsItem[];
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const headers = isFormData
    ? init?.headers
    : {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      };

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const errorBody = (await response.json()) as { detail?: string };
      if (errorBody?.detail) {
        message = errorBody.detail;
      }
    } catch {
      // Ignore non-JSON error responses
    }
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as T;
}

export const apiClient = {
  getHealth: (): Promise<HealthResponse> => request<HealthResponse>('/api/health'),
  getSettings: (): Promise<AppSettings> => request<AppSettings>('/api/settings'),
  updateSettings: (payload: AppSettingsUpdate): Promise<AppSettings> =>
    request<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getDataStatus: (): Promise<DataStatusResponse> =>
    request<DataStatusResponse>('/api/data/status'),
  syncMarketIndices: (): Promise<MarketIndicesSyncResponse> =>
    request<MarketIndicesSyncResponse>('/api/data/indices/sync', {
      method: 'POST',
    }),
  fetchBhavcopy: (tradeDate?: string): Promise<BhavcopyActionResponse> => {
    const query = tradeDate
      ? `?trade_date=${encodeURIComponent(tradeDate)}`
      : '';
    return request<BhavcopyActionResponse>(`/api/data/bhavcopy/fetch${query}`, {
      method: 'POST',
    });
  },
  uploadBhavcopy: (file: File): Promise<BhavcopyActionResponse> => {
    const formData = new FormData();
    formData.append('file', file);
    return request<BhavcopyActionResponse>('/api/data/bhavcopy/upload', {
      method: 'POST',
      body: formData,
    });
  },
  getDeliveryStats: (symbol: string): Promise<DeliveryStatsResponse> =>
    request<DeliveryStatsResponse>(
      `/api/data/bhavcopy/${encodeURIComponent(symbol.trim().toUpperCase())}/delivery-stats`,
    ),
  getRegimeSummary: (): Promise<RegimeSummaryResponse> =>
    request<RegimeSummaryResponse>('/api/regime/summary'),
  getSectorRelativeStrength: (): Promise<SectorRelativeStrengthResponse> =>
    request<SectorRelativeStrengthResponse>('/api/sectors/relative-strength'),
  getWatchlist: (): Promise<WatchlistItem[]> =>
    request<WatchlistItem[]>('/api/screener/watchlist'),
  addWatchlistItem: (symbol: string, sector: string): Promise<WatchlistItem> =>
    request<WatchlistItem>('/api/screener/watchlist', {
      method: 'POST',
      body: JSON.stringify({ symbol, sector }),
    }),
  deleteWatchlistItem: (symbol: string): Promise<{ deleted: string }> =>
    request<{ deleted: string }>(
      `/api/screener/watchlist/${encodeURIComponent(symbol.trim().toUpperCase())}`,
      { method: 'DELETE' },
    ),
  syncWatchlistBars: (): Promise<WatchlistSyncResponse> =>
    request<WatchlistSyncResponse>('/api/screener/sync-bars', {
      method: 'POST',
    }),
  scanSetups: (params: ScreenerScanParams = {}): Promise<ScreenerScanResponse> => {
    const query = new URLSearchParams();
    if (params.setup) {
      const setupParam = Array.isArray(params.setup)
        ? params.setup.join(',')
        : params.setup;
      if (setupParam) query.set('setup', setupParam);
    }
    if (params.match_mode) query.set('match_mode', params.match_mode);
    if (params.min_setups !== undefined)
      query.set('min_setups', String(params.min_setups));
    if (params.focus_only !== undefined)
      query.set('focus_only', String(params.focus_only));
    if (params.delivery_only !== undefined)
      query.set('delivery_only', String(params.delivery_only));
    if (params.leaders_only !== undefined)
      query.set('leaders_only', String(params.leaders_only));
    if (params.min_price !== undefined)
      query.set('min_price', String(params.min_price));
    if (params.min_turnover_cr !== undefined)
      query.set('min_turnover_cr', String(params.min_turnover_cr));
    if (params.include_all !== undefined)
      query.set('include_all', String(params.include_all));
    if (params.hide_blocked !== undefined)
      query.set('hide_blocked', String(params.hide_blocked));
    const qs = query.toString();
    return request<ScreenerScanResponse>(
      `/api/screener/scan${qs ? `?${qs}` : ''}`,
    );
  },
  checkStockRisk: (
    symbol: string,
    sector?: string,
  ): Promise<StockRiskCheckResponse> => {
    const query = sector ? `?sector=${encodeURIComponent(sector)}` : '';
    return request<StockRiskCheckResponse>(
      `/api/risk/check/${encodeURIComponent(symbol.trim().toUpperCase())}${query}`,
    );
  },
  listRiskFlags: (): Promise<RiskFlagsListResponse> =>
    request<RiskFlagsListResponse>('/api/risk/flags'),
  upsertRiskFlag: (
    symbol: string,
    payload: RiskFlagUpdatePayload,
  ): Promise<RiskFlagRow> =>
    request<RiskFlagRow>(
      `/api/risk/flags/${encodeURIComponent(symbol.trim().toUpperCase())}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),
  syncEarningsDates: (): Promise<EarningsSyncResponse> =>
    request<EarningsSyncResponse>('/api/risk/earnings/sync', {
      method: 'POST',
    }),
  uploadAsmGsmCsv: (file: File): Promise<AsmGsmUploadResponse> => {
    const formData = new FormData();
    formData.append('file', file);
    return request<AsmGsmUploadResponse>('/api/risk/asm-gsm/upload', {
      method: 'POST',
      body: formData,
    });
  },
  calculateTradePlan: (
    payload: PlannerCalculateRequest,
  ): Promise<PlannerCalculateResponse> =>
    request<PlannerCalculateResponse>('/api/planner/calculate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveTradePlan: (payload: PlannerSaveRequest): Promise<PlannedTrade> =>
    request<PlannedTrade>('/api/planner/save', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listPlannedTrades: (): Promise<PlannedTrade[]> =>
    request<PlannedTrade[]>('/api/planner/planned'),
  openPlannedTrade: (
    tradeId: number,
    payload: OpenPlannedTradeRequest,
  ): Promise<PlannedTrade> =>
    request<PlannedTrade>(`/api/planner/planned/${tradeId}/open`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deletePlannedTrade: (tradeId: number): Promise<{ deleted: number }> =>
    request<{ deleted: number }>(`/api/planner/planned/${tradeId}`, {
      method: 'DELETE',
    }),
  runAutoPlan: (payload: AutoPlanRequest): Promise<AutoPlanResponse> =>
    request<AutoPlanResponse>('/api/planner/auto-plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getJournalSummary: (month?: string): Promise<JournalSummary> => {
    const query = month ? `?month=${encodeURIComponent(month)}` : '';
    return request<JournalSummary>(`/api/journal/summary${query}`);
  },
  listOpenTrades: (): Promise<OpenTradeEnriched[]> =>
    request<OpenTradeEnriched[]>('/api/journal/open'),
  listClosedTrades: (filters?: {
    sector?: string;
    setup_type?: string;
  }): Promise<ClosedTrade[]> => {
    const query = new URLSearchParams();
    if (filters?.sector) query.set('sector', filters.sector);
    if (filters?.setup_type) query.set('setup_type', filters.setup_type);
    const qs = query.toString();
    return request<ClosedTrade[]>(`/api/journal/closed${qs ? `?${qs}` : ''}`);
  },
  estimateCharges: (
    buyPrice: number,
    sellPrice: number,
    qty: number,
    partialExitQty?: number | null,
    partialExitPrice?: number | null,
    totalBuyQty?: number | null,
  ): Promise<ChargesBreakdown> => {
    const query = new URLSearchParams({
      buy_price: String(buyPrice),
      sell_price: String(sellPrice),
      qty: String(qty),
    });
    if (partialExitQty && partialExitPrice) {
      query.set('partial_exit_qty', String(partialExitQty));
      query.set('partial_exit_price', String(partialExitPrice));
      if (totalBuyQty) {
        query.set('total_buy_qty', String(totalBuyQty));
      }
    }
    return request<ChargesBreakdown>(
      `/api/journal/estimate-charges?${query.toString()}`,
    );
  },
  trailOpenStop: (tradeId: number, stopLoss: number): Promise<ClosedTrade> =>
    request<ClosedTrade>(`/api/journal/open/${tradeId}/stop`, {
      method: 'PATCH',
      body: JSON.stringify({ stop_loss: stopLoss }),
    }),
  recordPartialExit: (
    tradeId: number,
    payload: PartialExitPayload,
  ): Promise<ClosedTrade> =>
    request<ClosedTrade>(`/api/journal/trades/${tradeId}/partial-exit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  closeOpenTrade: (
    tradeId: number,
    payload: CloseTradePayload,
  ): Promise<ClosedTrade> =>
    request<ClosedTrade>(`/api/journal/open/${tradeId}/close`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getJournalExportCsvUrl: (): string =>
    `${API_BASE_URL}/api/journal/export-csv`,
  getStockChart: (symbol: string, days = 120): Promise<StockChartResponse> =>
    request<StockChartResponse>(
      `/api/screener/chart/${encodeURIComponent(symbol.trim().toUpperCase())}?days=${days}`,
    ),
  runBacktest: (payload: BacktestRunRequest): Promise<BacktestRunResponse> =>
    request<BacktestRunResponse>('/api/backtest/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  calibrateBacktestProfile: (
    payload: CalibrateProfileRequest = {},
  ): Promise<BacktestProfile> =>
    request<BacktestProfile>('/api/backtest/calibrate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getLatestBacktestProfile: (): Promise<LatestBacktestProfileResponse> =>
    request<LatestBacktestProfileResponse>('/api/backtest/profile/latest'),
};
