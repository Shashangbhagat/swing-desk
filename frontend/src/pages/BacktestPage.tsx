import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AreaSeries,
  ColorType,
  createChart,
  type IChartApi,
} from 'lightweight-charts';
import {
  AlertCircle,
  BookmarkCheck,
  FlaskConical,
  Loader2,
  Play,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  apiClient,
  type BacktestProfile,
  type BacktestRunResponse,
  type BacktestSetupFilter,
  type ExitMode,
} from '../api/client';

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

function reasonBadgeClass(reason: string): string {
  if (reason === 'TARGET') {
    return 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300';
  }
  if (reason === 'PARTIAL+TRAIL') {
    return 'border-sky-500/35 bg-sky-500/15 text-sky-300';
  }
  if (reason === 'TRAIL_EMA') {
    return 'border-amber-500/35 bg-amber-500/15 text-amber-300';
  }
  if (reason === 'SL') {
    return 'border-rose-500/35 bg-rose-500/15 text-rose-300';
  }
  return 'border-slate-700 bg-slate-800 text-slate-300';
}

export function BacktestPage() {
  const [setupFilter, setSetupFilter] = useState<BacktestSetupFilter>('ALL');
  const [exitMode, setExitMode] = useState<ExitMode>('PARTIAL_TRAIL');
  const [initialCapital, setInitialCapital] = useState('100000');
  const [riskPct, setRiskPct] = useState('1.0');
  const [maxStopPct, setMaxStopPct] = useState('8.0');
  const [fixedRr, setFixedRr] = useState('2.0');
  const [maxPositions, setMaxPositions] = useState('6');
  const [regimeFilter, setRegimeFilter] = useState(true);
  const [includeCharges, setIncludeCharges] = useState(true);

  const [result, setResult] = useState<BacktestRunResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<BacktestProfile | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrateBanner, setCalibrateBanner] = useState<string | null>(null);

  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  const handleRunBacktest = useCallback(async () => {
    const cap = Number(initialCapital);
    const rPct = Number(riskPct);
    const stopCap = Number(maxStopPct);
    const rr = Number(fixedRr);
    const maxPos = Number(maxPositions);

    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.runBacktest({
        setup_filter: setupFilter,
        exit_mode: exitMode,
        initial_capital: Number.isFinite(cap) && cap > 0 ? cap : 100000,
        risk_pct: Number.isFinite(rPct) && rPct > 0 ? rPct : 1.0,
        max_stop_pct: Number.isFinite(stopCap) && stopCap > 0 ? stopCap : 8.0,
        fixed_rr: Number.isFinite(rr) && rr >= 1 ? rr : 2.0,
        max_open_positions:
          Number.isFinite(maxPos) && maxPos >= 1 ? Math.floor(maxPos) : 6,
        include_charges: includeCharges,
        regime_filter: regimeFilter,
      });
      setResult(res);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to run backtest replay',
      );
    } finally {
      setLoading(false);
    }
  }, [
    setupFilter,
    exitMode,
    initialCapital,
    riskPct,
    maxStopPct,
    fixedRr,
    maxPositions,
    includeCharges,
    regimeFilter,
  ]);

  useEffect(() => {
    void handleRunBacktest();
    apiClient
      .getLatestBacktestProfile()
      .then((res) => setProfile(res.profile))
      .catch(() => {
        // Handled cleanly if unavailable
      });
    // Run initial baseline replay once on page open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCalibrateProfile = async () => {
    const cap = Number(initialCapital);
    const rPct = Number(riskPct);
    const stopCap = Number(maxStopPct);
    const rr = Number(fixedRr);
    const maxPos = Number(maxPositions);

    setCalibrating(true);
    setCalibrateBanner(null);
    setError(null);
    try {
      const saved = await apiClient.calibrateBacktestProfile({
        min_trades: 10,
        initial_capital: Number.isFinite(cap) && cap > 0 ? cap : 100000,
        risk_pct: Number.isFinite(rPct) && rPct > 0 ? rPct : 1.0,
        max_stop_pct: Number.isFinite(stopCap) && stopCap > 0 ? stopCap : 8.0,
        fixed_rr: Number.isFinite(rr) && rr >= 1 ? rr : 2.0,
        max_open_positions:
          Number.isFinite(maxPos) && maxPos >= 1 ? Math.floor(maxPos) : 6,
        include_charges: includeCharges,
        regime_filter: regimeFilter,
      });
      setProfile(saved);
      setCalibrateBanner(
        `Calibrated & saved Auto-Planner Profile #${saved.id} (${saved.window_bars_note}).`,
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to calibrate Auto-Planner profile',
      );
    } finally {
      setCalibrating(false);
    }
  };

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container || !result || result.equity_curve.length === 0) return;

    const isPositive = result.summary.net_pnl >= 0;
    const chart: IChartApi = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#020617' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#1e293b' },
        horzLines: { color: '#1e293b' },
      },
      width: container.clientWidth,
      height: 280,
      rightPriceScale: {
        borderColor: '#1e293b',
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: false,
      },
    });

    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: isPositive ? '#10b981' : '#f43f5e',
      topColor: isPositive
        ? 'rgba(16, 185, 129, 0.30)'
        : 'rgba(244, 63, 94, 0.30)',
      bottomColor: isPositive
        ? 'rgba(16, 185, 129, 0.02)'
        : 'rgba(244, 63, 94, 0.02)',
      lineWidth: 2,
    });

    areaSeries.setData(
      result.equity_curve.map((pt) => ({
        time: pt.date,
        value: pt.equity,
      })),
    );
    chart.timeScale().fitContent();

    const handleResize = () => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth });
      }
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, [result]);

  const summary = result?.summary;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-11c
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              1Y Historical Replay Backtester
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            In-memory zero-look-ahead simulation of Swing Desk setups, stop
            caps, market regime filter, exit modes, and Indian CNC delivery
            charges.
          </p>
        </div>

        {result && result.status === 'OK' && (
          <div className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 tabular-nums">
            {result.start_date} → {result.end_date} ({result.trading_days_replayed}{' '}
            days · {result.total_signals_generated} signals)
          </div>
        )}
      </div>

      {/* Parameter Bar */}
      <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label
              htmlFor="bt-setup"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Setup Filter
            </label>
            <select
              id="bt-setup"
              value={setupFilter}
              onChange={(e) =>
                setSetupFilter(e.target.value as BacktestSetupFilter)
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500"
            >
              <option value="ALL">All Setups</option>
              <option value="BASE_BREAKOUT">Base Breakout</option>
              <option value="EMA20_PULLBACK">20 EMA Pullback</option>
              <option value="VCP">VCP</option>
              <option value="GAP_UP_PULLBACK">Gap-Up Pullback</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="bt-exit-mode"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Exit Mode
            </label>
            <select
              id="bt-exit-mode"
              value={exitMode}
              onChange={(e) => setExitMode(e.target.value as ExitMode)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500"
            >
              <option value="PARTIAL_TRAIL">2-Part (50% @ +2R + Trail)</option>
              <option value="FIXED_OCO">Fixed OCO Target</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="bt-capital"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Capital (₹)
            </label>
            <input
              id="bt-capital"
              type="number"
              min="1000"
              step="10000"
              value={initialCapital}
              onChange={(e) => setInitialCapital(e.target.value)}
              className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="bt-risk"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Risk %
            </label>
            <input
              id="bt-risk"
              type="number"
              min="0.1"
              max="20"
              step="0.25"
              value={riskPct}
              onChange={(e) => setRiskPct(e.target.value)}
              className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="bt-stop-cap"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Max Stop %
            </label>
            <input
              id="bt-stop-cap"
              type="number"
              min="1"
              max="30"
              step="0.5"
              value={maxStopPct}
              onChange={(e) => setMaxStopPct(e.target.value)}
              className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          {exitMode === 'FIXED_OCO' && (
            <div>
              <label
                htmlFor="bt-fixed-rr"
                className="mb-1 block text-[11px] font-medium text-slate-400"
              >
                Fixed R:R
              </label>
              <input
                id="bt-fixed-rr"
                type="number"
                min="1"
                max="10"
                step="0.5"
                value={fixedRr}
                onChange={(e) => setFixedRr(e.target.value)}
                className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="bt-max-pos"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Max Pos
            </label>
            <input
              id="bt-max-pos"
              type="number"
              min="1"
              max="20"
              step="1"
              value={maxPositions}
              onChange={(e) => setMaxPositions(e.target.value)}
              className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={regimeFilter}
              onChange={(e) => setRegimeFilter(e.target.checked)}
              className="accent-emerald-500"
            />
            Regime Filter
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={includeCharges}
              onChange={(e) => setIncludeCharges(e.target.checked)}
              className="accent-emerald-500"
            />
            Include Charges
          </label>

          <div className="ml-auto flex flex-col items-end gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCalibrateProfile()}
                disabled={loading || calibrating}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50"
              >
                {calibrating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Save &amp; Calibrate Auto-Planner
              </button>

              <button
                type="button"
                onClick={() => void handleRunBacktest()}
                disabled={loading || calibrating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Run Backtest
              </button>
            </div>
            <span className="text-[11px] text-slate-500">
              Run monthly or after watchlist changes —{' '}
              {profile
                ? `last snapshot ${Math.max(0, Math.floor((Date.now() - Date.parse(profile.generated_at)) / 86_400_000))}d ago.`
                : 'no snapshot saved yet.'}
            </span>
          </div>
        </div>
      </section>

      {calibrateBanner && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <BookmarkCheck className="h-4 w-4 shrink-0" />
          <span>{calibrateBanner}</span>
        </div>
      )}

      {/* Auto-Planner Calibrated Profile Card */}
      {profile && (
        <section className="overflow-hidden rounded-xl border border-sky-500/30 bg-slate-900/80">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-5 py-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Auto-Planner Calibrated Profile (#{profile.id})
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              {profile.window_bars_note} ·{' '}
              {profile.generated_at.slice(0, 19).replace('T', ' ')} UTC
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2">Setup</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Best Exit Mode</th>
                  <th className="px-4 py-2 text-right">Trades</th>
                  <th className="px-4 py-2 text-right">Profit Factor</th>
                  <th className="px-4 py-2 text-right">Expectancy (R)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {Object.entries(profile.recommended_rules).map(
                  ([setupName, rule]) => {
                    const badgeClass =
                      rule.status === 'ALLOW'
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : rule.status === 'BLOCK'
                          ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                          : 'border-slate-700 bg-slate-800 text-slate-300';

                    return (
                      <tr key={setupName} className="hover:bg-slate-950/40">
                        <td className="px-4 py-2 font-mono font-medium text-slate-200">
                          {setupName}
                        </td>
                        <td className="px-4 py-2">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${badgeClass}`}
                          >
                            {rule.status}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-mono text-[11px] text-sky-300">
                          {rule.best_exit_mode === 'PARTIAL_TRAIL'
                            ? 'PARTIAL TRAIL'
                            : 'FIXED OCO'}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-300">
                          {rule.total_trades}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-300">
                          {rule.profit_factor !== null
                            ? rule.profit_factor.toFixed(2)
                            : '—'}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-semibold tabular-nums ${
                            rule.expectancy_r >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {rule.expectancy_r >= 0 ? '+' : ''}
                          {rule.expectancy_r.toFixed(2)}R
                        </td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result?.status === 'NO_DATA' && (
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-6">
          <div className="flex items-start gap-3">
            <FlaskConical className="mt-0.5 h-5 w-5 text-amber-300" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Insufficient Cached History for Backtest
              </h2>
              <p className="mt-1 text-xs text-slate-400">{result.message}</p>
              <div className="mt-3 flex gap-2">
                <Link
                  to="/screener"
                  className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  Go to Screener
                </Link>
                <Link
                  to="/data"
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Go to Data Sync
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {result?.status === 'OK' && summary && (
        <>
          {/* KPI Cards */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Net P&amp;L / Return
              </div>
              <div
                className={`mt-1 text-lg font-bold tabular-nums ${
                  summary.net_pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatSignedInr(summary.net_pnl, 0)}
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                {summary.return_pct >= 0 ? '+' : ''}
                {summary.return_pct.toFixed(2)}% ({formatInr(summary.ending_equity)})
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Win Rate
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-slate-100">
                {summary.win_rate_pct.toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                {summary.wins}W / {summary.losses}L ({summary.total_trades}{' '}
                trades)
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Profit Factor
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-slate-100">
                {summary.profit_factor !== null
                  ? summary.profit_factor.toFixed(2)
                  : '—'}
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                Avg hold: {summary.avg_holding_days.toFixed(1)}d
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Expectancy (R)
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
              <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                Avg R: {summary.avg_r >= 0 ? '+' : ''}
                {summary.avg_r.toFixed(2)}R
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Max Drawdown
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-rose-400">
                {summary.max_drawdown_pct.toFixed(2)}%
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                Peak-to-trough MTM
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Total Charges
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-amber-300">
                {formatInr(summary.total_charges, 2)}
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                Gross: {formatSignedInr(summary.gross_pnl, 0)}
              </div>
            </div>
          </section>

          {/* Equity Curve */}
          <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-slate-100">
                  Simulated Portfolio Equity Curve
                </h2>
              </div>
              <span className="text-xs text-slate-400">{result.message}</span>
            </div>
            <div ref={chartContainerRef} className="w-full" />
          </section>

          {/* Breakdown Tables */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
              <div className="border-b border-slate-800/80 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-100">
                  By Setup Type
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Setup</th>
                      <th className="px-4 py-2.5 text-right">Trades</th>
                      <th className="px-4 py-2.5 text-right">Win %</th>
                      <th className="px-4 py-2.5 text-right">PF</th>
                      <th className="px-4 py-2.5 text-right">Avg R</th>
                      <th className="px-4 py-2.5 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {result.by_setup.map((row) => (
                      <tr key={row.setup_type} className="hover:bg-slate-950/40">
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-200">
                          {row.setup_type}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">
                          {row.count}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">
                          {row.win_rate_pct.toFixed(1)}%
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">
                          {row.profit_factor !== null
                            ? row.profit_factor.toFixed(2)
                            : '—'}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                            row.avg_r >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {row.avg_r >= 0 ? '+' : ''}
                          {row.avg_r.toFixed(2)}R
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                            row.net_pnl >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatSignedInr(row.net_pnl, 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
              <div className="border-b border-slate-800/80 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-100">
                  By Market Regime
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Regime</th>
                      <th className="px-4 py-2.5 text-right">Trades</th>
                      <th className="px-4 py-2.5 text-right">Win %</th>
                      <th className="px-4 py-2.5 text-right">PF</th>
                      <th className="px-4 py-2.5 text-right">Avg R</th>
                      <th className="px-4 py-2.5 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {result.by_regime.map((row) => (
                      <tr key={row.regime} className="hover:bg-slate-950/40">
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                              row.regime === 'GREEN'
                                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                                : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {row.regime}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">
                          {row.count}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">
                          {row.win_rate_pct.toFixed(1)}%
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">
                          {row.profit_factor !== null
                            ? row.profit_factor.toFixed(2)
                            : '—'}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                            row.avg_r >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {row.avg_r >= 0 ? '+' : ''}
                          {row.avg_r.toFixed(2)}R
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                            row.net_pnl >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatSignedInr(row.net_pnl, 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Simulated Trade Log */}
          <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
            <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Simulated Trade Log ({result.trades.length} shown)
                </h2>
                <p className="text-xs text-slate-400">
                  Newest exits first (in-memory only — SQLite trades table is
                  never modified).
                </p>
              </div>
            </div>

            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-800 bg-slate-950 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Symbol</th>
                    <th className="px-4 py-2.5">Setup</th>
                    <th className="px-4 py-2.5">Regime</th>
                    <th className="px-4 py-2.5 text-right">Entry</th>
                    <th className="px-4 py-2.5 text-right">Exit</th>
                    <th className="px-4 py-2.5">Reason</th>
                    <th className="px-4 py-2.5 text-right">R</th>
                    <th className="px-4 py-2.5 text-right">Hold</th>
                    <th className="px-4 py-2.5 text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {result.trades.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-4 py-10 text-center text-xs text-slate-500"
                      >
                        No simulated trades triggered with these settings.
                      </td>
                    </tr>
                  ) : (
                    result.trades.map((tr, idx) => (
                      <tr
                        key={`${tr.symbol}-${tr.entry_date}-${idx}`}
                        className="hover:bg-slate-950/40"
                      >
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <div className="font-mono font-semibold text-slate-100">
                            {tr.symbol}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {tr.quantity} qty
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-300">
                          {tr.setup_type}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                              tr.regime_at_entry === 'GREEN'
                                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                                : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {tr.regime_at_entry}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">
                          <div className="text-slate-200">
                            {formatInr(tr.entry_price, 2)}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {tr.entry_date}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">
                          <div className="text-slate-200">
                            {formatInr(tr.exit_price, 2)}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {tr.exit_date}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${reasonBadgeClass(tr.exit_reason)}`}
                          >
                            {tr.exit_reason}
                          </span>
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            tr.r_multiple >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {tr.r_multiple >= 0 ? '+' : ''}
                          {tr.r_multiple.toFixed(2)}R
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-slate-400">
                          {tr.holding_days}d
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums ${
                            tr.net_pnl >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatSignedInr(tr.net_pnl, 2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
