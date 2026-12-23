import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CandlestickChart,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  apiClient,
  type ClosedTrade,
  type JournalSummary,
  type OpenTradeEnriched,
} from '../api/client';
import { CloseTradeModal } from '../components/CloseTradeModal';
import { StockChartModal } from '../components/StockChartModal';

type JournalTab = 'open' | 'closed' | 'analytics';

function formatInr(val: number, digits = 0): string {
  return `₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function formatSignedInr(val: number, digits = 0): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}₹${Math.abs(val).toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function signalBadge(signal: string) {
  if (signal === 'TRAIL_2R') {
    return {
      label: 'TRAIL 2R',
      className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (signal === 'MOVE_TO_BREAKEVEN') {
    return {
      label: 'MOVE TO BREAKEVEN',
      className: 'border-sky-500/35 bg-sky-500/15 text-sky-300',
    };
  }
  if (signal === 'TIME_STOP_WARN') {
    return {
      label: 'TIME STOP WARN',
      className: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
    };
  }
  return {
    label: 'HOLD',
    className: 'border-slate-700 bg-slate-800 text-slate-300',
  };
}

export function JournalPage() {
  const [activeTab, setActiveTab] = useState<JournalTab>('open');
  const [summary, setSummary] = useState<JournalSummary | null>(null);
  const [openTrades, setOpenTrades] = useState<OpenTradeEnriched[]>([]);
  const [closedTrades, setClosedTrades] = useState<ClosedTrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Trail stop inline editor
  const [trailingId, setTrailingId] = useState<number | null>(null);
  const [trailValue, setTrailValue] = useState('');
  const [trailError, setTrailError] = useState<string | null>(null);
  const [trailSaving, setTrailSaving] = useState(false);

  // Close Trade modal
  const [closingTrade, setClosingTrade] = useState<OpenTradeEnriched | null>(
    null,
  );
  const [chartTrade, setChartTrade] = useState<OpenTradeEnriched | null>(null);

  // Partial exit modal
  const [partialTrade, setPartialTrade] = useState<OpenTradeEnriched | null>(
    null,
  );
  const [partialQty, setPartialQty] = useState('');
  const [partialPrice, setPartialPrice] = useState('');
  const [partialDate, setPartialDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [partialSaving, setPartialSaving] = useState(false);
  const [partialError, setPartialError] = useState<string | null>(null);

  // Closed trades filters
  const [filterSetup, setFilterSetup] = useState('');
  const [filterSector, setFilterSector] = useState('');

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [sumRes, openRes, closedRes] = await Promise.all([
        apiClient.getJournalSummary(),
        apiClient.listOpenTrades(),
        apiClient.listClosedTrades(),
      ]);
      setSummary(sumRes);
      setOpenTrades(openRes);
      setClosedTrades(closedRes);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to load trade journal',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const startTrailStop = (trade: OpenTradeEnriched) => {
    setTrailingId(trade.id);
    setTrailValue(String(trade.stop_loss));
    setTrailError(null);
  };

  const handleSaveTrailStop = async (tradeId: number) => {
    const parsed = Number(trailValue);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setTrailError('Enter a valid positive stop-loss.');
      return;
    }
    setTrailSaving(true);
    setTrailError(null);
    try {
      await apiClient.trailOpenStop(tradeId, parsed);
      setTrailingId(null);
      await loadAll(true);
    } catch (err: unknown) {
      setTrailError(
        err instanceof Error ? err.message : 'Failed to update stop-loss',
      );
    } finally {
      setTrailSaving(false);
    }
  };

  const startPartialExit = (trade: OpenTradeEnriched) => {
    const defaultHalf = Math.max(1, Math.floor(trade.quantity / 2));
    const twoRPrice =
      trade.entry_price + 2 * (trade.entry_price - trade.initial_stop_loss);
    const suggestedPrice =
      trade.current_price > trade.entry_price ? trade.current_price : twoRPrice;
    setPartialTrade(trade);
    setPartialQty(String(defaultHalf));
    setPartialPrice(String(Math.round(suggestedPrice * 100) / 100));
    setPartialDate(new Date().toISOString().slice(0, 10));
    setPartialError(null);
  };

  const handleConfirmPartialExit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partialTrade) return;
    const qtyNum = Number(partialQty);
    const priceNum = Number(partialPrice);
    if (!Number.isInteger(qtyNum) || qtyNum <= 0 || qtyNum >= partialTrade.quantity) {
      setPartialError(
        `Qty must be between 1 and ${partialTrade.quantity - 1}.`,
      );
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setPartialError('Fill price must be positive.');
      return;
    }
    setPartialSaving(true);
    setPartialError(null);
    try {
      await apiClient.recordPartialExit(partialTrade.id, {
        partial_exit_qty: qtyNum,
        partial_exit_price: priceNum,
        partial_exit_date: partialDate,
      });
      setPartialTrade(null);
      await loadAll(true);
    } catch (err: unknown) {
      setPartialError(
        err instanceof Error ? err.message : 'Failed to book partial exit',
      );
    } finally {
      setPartialSaving(false);
    }
  };

  const availableSectors = useMemo(() => {
    return Array.from(new Set(closedTrades.map((t) => t.sector))).sort();
  }, [closedTrades]);

  const filteredClosed = useMemo(() => {
    return closedTrades.filter((t) => {
      if (filterSetup && t.setup_type !== filterSetup) return false;
      if (filterSector && t.sector !== filterSector) return false;
      return true;
    });
  }, [closedTrades, filterSetup, filterSector]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 py-16 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
        Loading trade journal and breaker analytics...
      </div>
    );
  }

  const breakerUsagePct = summary
    ? Math.min(
        100,
        summary.month_net_pnl < 0
          ? (Math.abs(summary.monthly_drawdown_pct) /
              Math.max(0.1, summary.monthly_breaker_pct)) *
              100
          : 0,
      )
    : 0;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-08
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Trade Journal &amp; Drawdown Breaker
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Position trailing stops, Indian equity delivery charge tracking,
            expectancy analytics, and monthly risk circuit breaker.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
          />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Monthly Drawdown Breaker Banner */}
      {summary &&
        (summary.breaker_triggered ? (
          <section className="rounded-xl border border-rose-500/50 bg-rose-500/15 p-4 shadow-lg">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
              <div className="flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-rose-200">
                    MONTHLY DRAWDOWN BREAKER TRIGGERED ({summary.month})
                  </h2>
                  <span className="font-mono text-xs font-bold tabular-nums text-rose-300">
                    {summary.monthly_drawdown_pct.toFixed(2)}% / -
                    {summary.monthly_breaker_pct.toFixed(1)}% (
                    {formatSignedInr(summary.month_net_pnl, 2)})
                  </span>
                </div>
                <p className="mt-1 text-xs text-rose-200/90">
                  Monthly drawdown limit breached (
                  {summary.monthly_drawdown_pct.toFixed(2)}% / -
                  {summary.monthly_breaker_pct.toFixed(1)}%). Pause new entries
                  for the rest of the month and review closed trades.
                </p>
              </div>
            </div>
          </section>
        ) : (
          <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 px-5 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span className="font-medium text-slate-200">
                  Monthly Drawdown Breaker ({summary.month})
                </span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-400">
                  Limit: -{summary.monthly_breaker_pct.toFixed(1)}% (
                  {formatInr(summary.breaker_limit_rupees)})
                </span>
              </div>
              <div className="flex items-center gap-3 tabular-nums">
                <span
                  className={`font-semibold ${
                    summary.month_net_pnl >= 0
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }`}
                >
                  Month Net P&amp;L: {formatSignedInr(summary.month_net_pnl, 2)} (
                  {summary.monthly_drawdown_pct.toFixed(2)}%)
                </span>
              </div>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${
                  breakerUsagePct >= 75
                    ? 'bg-rose-400'
                    : breakerUsagePct >= 40
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.max(2, breakerUsagePct)}%` }}
              />
            </div>
          </section>
        ))}

      {/* Summary KPI Strip */}
      {summary && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Closed Trades
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-lg font-semibold tabular-nums text-slate-100">
                {summary.total_trades}
              </span>
              <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                {summary.trades_to_review_milestone > 0
                  ? `${summary.trades_to_review_milestone} to 20`
                  : '20+ Ready'}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Win Rate
            </div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-slate-100">
              {summary.win_rate_pct.toFixed(1)}%
            </div>
            <div className="text-[11px] tabular-nums text-slate-500">
              {summary.wins}W / {summary.losses}L
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Net P&amp;L
            </div>
            <div
              className={`mt-1 text-lg font-semibold tabular-nums ${
                summary.total_net_pnl >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              {formatSignedInr(summary.total_net_pnl, 2)}
            </div>
            <div className="text-[11px] tabular-nums text-slate-500">
              Gross: {formatSignedInr(summary.total_gross_pnl, 0)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Avg R / Expectancy
            </div>
            <div
              className={`mt-1 text-lg font-semibold tabular-nums ${
                summary.expectancy_r >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              {summary.expectancy_r >= 0 ? '+' : ''}
              {summary.expectancy_r.toFixed(2)}R
            </div>
            <div className="text-[11px] tabular-nums text-slate-500">
              Win +{summary.avg_win_r.toFixed(2)}R · Loss{' '}
              {summary.avg_loss_r.toFixed(2)}R
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Profit Factor
            </div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-slate-100">
              {summary.profit_factor !== null
                ? summary.profit_factor.toFixed(2)
                : summary.wins > 0
                  ? '∞'
                  : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Total Charges
            </div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-amber-300">
              {formatInr(summary.total_charges, 2)}
            </div>
          </div>
        </section>
      )}

      {/* Tabs */}
      <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-1">
        {(
          [
            {
              key: 'open',
              label: `Open Positions (${openTrades.length})`,
              icon: TrendingUp,
            },
            {
              key: 'closed',
              label: `Closed Trades (${closedTrades.length})`,
              icon: BookOpen,
            },
            { key: 'analytics', label: 'Analytics', icon: ArrowUpRight },
          ] as const
        ).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
              activeTab === key
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* OPEN POSITIONS TAB */}
      {activeTab === 'open' && (
        <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
          {trailError && (
            <div className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-5 py-2.5 text-xs text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{trailError}</span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Symbol</th>
                  <th className="px-4 py-2.5 font-medium">Setup</th>
                  <th className="px-4 py-2.5 text-right font-medium">Qty</th>
                  <th className="px-4 py-2.5 text-right font-medium">Entry</th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Current
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Initial SL
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Active SL
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">Days</th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Unrealized
                  </th>
                  <th className="px-4 py-2.5 font-medium">Signal</th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {openTrades.length === 0 ? (
                  <tr>
                    <td
                      colSpan={11}
                      className="px-4 py-10 text-center text-xs text-slate-500"
                    >
                      No open positions. Promote a planned trade from Trade
                      Planner to track it here.
                    </td>
                  </tr>
                ) : (
                  openTrades.map((trade) => {
                    const sig = signalBadge(trade.management_signal);
                    const isTrailing = trailingId === trade.id;

                    return (
                      <tr key={trade.id} className="hover:bg-slate-950/40">
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="font-mono font-semibold text-slate-100">
                            {trade.symbol}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {trade.sector}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-300">
                          <div>{trade.setup_type}</div>
                          {trade.secondary_setups && (
                            <div className="mt-0.5 text-[10px] text-violet-300">
                              +{trade.secondary_setups}
                            </div>
                          )}
                          {trade.exit_mode === 'PARTIAL_TRAIL' && (
                            <div className="mt-1 flex flex-wrap items-center gap-1 font-sans">
                              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300">
                                2-Part · {trade.trail_ema} EMA
                                {trade.trail_ema_value !== null
                                  ? `: ₹${trade.trail_ema_value.toFixed(2)}`
                                  : ''}
                              </span>
                              {trade.partial_exit_qty !== null &&
                                trade.partial_exit_price !== null && (
                                  <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                    50% Booked @ ₹
                                    {trade.partial_exit_price.toFixed(2)} ·
                                    Runner: {trade.remaining_qty} qty
                                  </span>
                                )}
                            </div>
                          )}
                          {trade.setup_type === 'GAP_UP_PULLBACK' && (
                            <div className="mt-1 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-sans text-[10px] text-amber-200">
                              Trail SL to candle low after close below 9 EMA
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-200">
                          {trade.partial_exit_qty !== null ? (
                            <div>
                              <span className="font-semibold">
                                {trade.remaining_qty}
                              </span>
                              <span className="text-[10px] text-slate-500">
                                {' '}
                                / {trade.quantity}
                              </span>
                            </div>
                          ) : (
                            trade.quantity
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-200">
                          {formatInr(trade.entry_price, 2)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                          <div className="font-medium text-slate-100">
                            {formatInr(trade.current_price, 2)}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {trade.price_as_of ?? 'Entry fallback'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-400">
                          {formatInr(trade.initial_stop_loss, 2)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                          {isTrailing ? (
                            <input
                              type="number"
                              step="any"
                              value={trailValue}
                              onChange={(e) => setTrailValue(e.target.value)}
                              aria-label={`New stop loss for ${trade.symbol}`}
                              className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                            />
                          ) : (
                            <span className="font-medium text-rose-300">
                              {formatInr(trade.stop_loss, 2)}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-300">
                          {trade.trading_days_held}d
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                          <div
                            className={`font-semibold ${
                              trade.unrealized_pnl >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {formatSignedInr(trade.unrealized_pnl, 0)}
                          </div>
                          <div
                            className={`text-[11px] ${
                              trade.unrealized_r >= 0
                                ? 'text-emerald-300'
                                : 'text-rose-300'
                            }`}
                          >
                            {trade.unrealized_r >= 0 ? '+' : ''}
                            {trade.unrealized_r.toFixed(2)}R
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              title={`Breakeven w/ buffer: ₹${trade.breakeven_price.toFixed(2)}`}
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${sig.className}`}
                            >
                              {sig.label}
                            </span>
                            {trade.trail_alert && (
                              <span
                                title={`Latest close ₹${trade.latest_close?.toFixed(2)} < ${trade.trail_ema} EMA ₹${trade.trail_ema_value?.toFixed(2)}`}
                                className="inline-flex rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300"
                              >
                                TRAIL EXIT (&lt;{trade.trail_ema} EMA)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            {isTrailing ? (
                              <>
                                <button
                                  type="button"
                                  disabled={trailSaving}
                                  onClick={() =>
                                    void handleSaveTrailStop(trade.id)
                                  }
                                  className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                                >
                                  Save Stop
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTrailingId(null);
                                    setTrailError(null);
                                  }}
                                  className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setChartTrade(trade)}
                                  title={`View ${trade.symbol} chart`}
                                  aria-label={`View ${trade.symbol} chart`}
                                  className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-emerald-300"
                                >
                                  <CandlestickChart className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startTrailStop(trade)}
                                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800"
                                >
                                  Trail Stop
                                </button>
                                {trade.exit_mode === 'PARTIAL_TRAIL' &&
                                  trade.partial_exit_qty === null &&
                                  trade.quantity > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => startPartialExit(trade)}
                                      className="rounded-lg border border-sky-500/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 transition hover:bg-sky-500/25"
                                    >
                                      Book 50% @ +2R
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => setClosingTrade(trade)}
                                  className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
                                >
                                  Close Trade
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* CLOSED TRADES TAB */}
      {activeTab === 'closed' && (
        <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={filterSetup}
                onChange={(e) => setFilterSetup(e.target.value)}
                aria-label="Filter closed trades by setup"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 outline-none focus:border-emerald-500"
              >
                <option value="">All Setups</option>
                <option value="VCP">VCP</option>
                <option value="GAP_UP_PULLBACK">GAP_UP_PULLBACK</option>
                <option value="BASE_BREAKOUT">BASE_BREAKOUT</option>
                <option value="EMA20_PULLBACK">EMA20_PULLBACK</option>
                <option value="MANUAL">MANUAL</option>
              </select>

              <select
                value={filterSector}
                onChange={(e) => setFilterSector(e.target.value)}
                aria-label="Filter closed trades by sector"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 outline-none focus:border-emerald-500"
              >
                <option value="">All Sectors</option>
                {availableSectors.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </div>

            <a
              href={apiClient.getJournalExportCsvUrl()}
              download="swing_desk_closed_trades.csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" />
              Export CSV
            </a>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Symbol</th>
                  <th className="px-4 py-2.5 font-medium">Setup</th>
                  <th className="px-4 py-2.5 font-medium">Dates</th>
                  <th className="px-4 py-2.5 text-right font-medium">Qty</th>
                  <th className="px-4 py-2.5 text-right font-medium">Entry</th>
                  <th className="px-4 py-2.5 text-right font-medium">Exit</th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Charges
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Net P&amp;L
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">R</th>
                  <th className="px-4 py-2.5 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredClosed.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-10 text-center text-xs text-slate-500"
                    >
                      No closed trades match the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredClosed.map((trade) => {
                    const net = trade.net_pnl ?? 0;
                    const rMult = trade.r_multiple ?? 0;
                    return (
                      <tr key={trade.id} className="hover:bg-slate-950/40">
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="font-mono font-semibold text-slate-100">
                            {trade.symbol}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {trade.sector}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-300">
                          <div>{trade.setup_type}</div>
                          {trade.secondary_setups && (
                            <div className="mt-0.5 text-[10px] text-violet-300">
                              +{trade.secondary_setups}
                            </div>
                          )}
                          {trade.setup_type === 'GAP_UP_PULLBACK' && (
                            <div className="mt-1 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-sans text-[10px] text-amber-200">
                              Trail SL to candle low after close below 9 EMA
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-400">
                          <div>{trade.entry_date}</div>
                          <div className="text-[10px] text-slate-500">
                            → {trade.exit_date ?? '—'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-200">
                          {trade.quantity}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-200">
                          {formatInr(trade.entry_price, 2)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-200">
                          {trade.exit_price !== null
                            ? formatInr(trade.exit_price, 2)
                            : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-400">
                          {formatInr(trade.charges, 2)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${
                            net >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatSignedInr(net, 2)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                              rMult >= 0
                                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                                : 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {rMult >= 0 ? '+' : ''}
                            {rMult.toFixed(2)}R
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-300">
                          {trade.exit_reason ?? '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ANALYTICS TAB */}
      {activeTab === 'analytics' && summary && (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
            <div className="border-b border-slate-800/80 pb-3">
              <h2 className="text-sm font-semibold text-slate-100">
                Cumulative Net P&amp;L Curve
              </h2>
              <p className="text-xs text-slate-400">
                Realized net equity curve across closed trades (after statutory
                &amp; DP charges)
              </p>
            </div>

            {summary.equity_curve.length > 0 ? (
              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={summary.equity_curve}
                    margin={{ top: 10, right: 16, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="exit_date"
                      stroke="#64748b"
                      tick={{ fontSize: 11, fill: '#94a3b8' }}
                    />
                    <YAxis
                      stroke="#64748b"
                      tick={{ fontSize: 11, fill: '#94a3b8' }}
                      tickFormatter={(v: number) => `₹${v.toLocaleString('en-IN')}`}
                    />
                    <ReferenceLine y={0} stroke="#475569" strokeDasharray="4 4" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#020617',
                        borderColor: '#334155',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                        color: '#e2e8f0',
                      }}
                      formatter={(value) => [
                        formatSignedInr(Number(value), 2),
                        'Cumulative Net P&L',
                      ]}
                    />
                    <Line
                      type="monotone"
                      dataKey="cumulative_net_pnl"
                      stroke="#34d399"
                      strokeWidth={2.25}
                      dot={{ r: 3, fill: '#34d399' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                Close at least one trade to plot the cumulative equity curve.
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
            <div className="border-b border-slate-800/80 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-100">
                Setup Performance Breakdown
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Setup Type</th>
                    <th className="px-4 py-2.5 text-right font-medium">
                      Trades
                    </th>
                    <th className="px-4 py-2.5 text-right font-medium">
                      Win Rate
                    </th>
                    <th className="px-4 py-2.5 text-right font-medium">
                      Net P&amp;L
                    </th>
                    <th className="px-4 py-2.5 text-right font-medium">
                      Avg R
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {summary.setup_breakdown.map((row) => (
                    <tr key={row.setup_type} className="hover:bg-slate-950/40">
                      <td className="px-4 py-3 font-mono font-medium text-slate-200">
                        {row.setup_type}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-300">
                        {row.count}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-300">
                        {row.win_rate_pct.toFixed(1)}%
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold tabular-nums ${
                          row.net_pnl >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {formatSignedInr(row.net_pnl, 2)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold tabular-nums ${
                          row.avg_r >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {row.avg_r >= 0 ? '+' : ''}
                        {row.avg_r.toFixed(2)}R
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/90 bg-slate-900/50 px-5 py-3.5 text-xs text-slate-300">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              <strong>Weekly Review Rule:</strong> Review open stops, sector
              concentration, and closed R-multiples every weekend — wait for at
              least <strong>20–30 logged trades</strong> before tweaking entry
              or stop rules.
            </span>
          </div>
        </div>
      )}

      <CloseTradeModal
        trade={closingTrade}
        onClose={() => setClosingTrade(null)}
        onClosed={() => void loadAll(true)}
      />

      {partialTrade && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="partial-exit-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <h2
              id="partial-exit-modal-title"
              className="text-base font-semibold text-slate-100"
            >
              Book 50% @ +2R · {partialTrade.symbol}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Recording Leg 1 automatically raises your active stop-loss to
              Breakeven (₹{partialTrade.entry_price.toFixed(2)}).
            </p>

            <form onSubmit={handleConfirmPartialExit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="partial-qty"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Leg 1 Qty (of {partialTrade.quantity})
                  </label>
                  <input
                    id="partial-qty"
                    type="number"
                    min="1"
                    max={partialTrade.quantity - 1}
                    value={partialQty}
                    onChange={(e) => setPartialQty(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="partial-price"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Fill Price (₹)
                  </label>
                  <input
                    id="partial-price"
                    type="number"
                    step="any"
                    min="0.05"
                    value={partialPrice}
                    onChange={(e) => setPartialPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="partial-date"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Fill Date
                </label>
                <input
                  id="partial-date"
                  type="date"
                  value={partialDate}
                  onChange={(e) => setPartialDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              {partialError && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{partialError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setPartialTrade(null)}
                  className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={partialSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
                >
                  {partialSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Partial Exit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <StockChartModal
        symbol={chartTrade?.symbol ?? null}
        entryPrice={chartTrade?.entry_price}
        stopLoss={chartTrade?.stop_loss}
        targetPrice={chartTrade?.target_price}
        onClose={() => setChartTrade(null)}
      />
    </div>
  );
}
