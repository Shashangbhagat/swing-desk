import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  apiClient,
  type AutoPlanResponse,
  type BacktestProfile,
} from '../api/client';

interface AutoPlanModalProps {
  isOpen: boolean;
  onClose: () => void;
  onQueued?: (result: AutoPlanResponse) => void;
}

function formatInr(val: number, digits = 0): string {
  return `₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function AutoPlanModal({
  isOpen,
  onClose,
  onQueued,
}: AutoPlanModalProps) {
  const [maxNewPlans, setMaxNewPlans] = useState<1 | 2>(2);
  const [defaultRr, setDefaultRr] = useState<2 | 2.5 | 3>(2.5);
  const [requireFocusSector, setRequireFocusSector] = useState(true);
  const [requireDeliverySpike, setRequireDeliverySpike] = useState(false);
  const [useBacktestProfile, setUseBacktestProfile] = useState(true);
  const [autoSelectExitMode, setAutoSelectExitMode] = useState(true);
  const [profile, setProfile] = useState<BacktestProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [result, setResult] = useState<AutoPlanResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [queuing, setQueuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);

  const runPreview = useCallback(async () => {
    setPreviewing(true);
    setError(null);
    try {
      const res = await apiClient.runAutoPlan({
        dry_run: true,
        max_new_plans: maxNewPlans,
        default_rr: defaultRr,
        require_focus_sector: requireFocusSector,
        require_delivery_spike: requireDeliverySpike,
        use_backtest_profile: useBacktestProfile,
        auto_select_exit_mode: autoSelectExitMode,
      });
      setResult(res);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to preview auto-plan',
      );
    } finally {
      setPreviewing(false);
    }
  }, [
    maxNewPlans,
    defaultRr,
    requireFocusSector,
    requireDeliverySpike,
    useBacktestProfile,
    autoSelectExitMode,
  ]);

  useEffect(() => {
    if (!isOpen) {
      setResult(null);
      setError(null);
      setShowSkipped(false);
      setProfileLoaded(false);
      return;
    }
    let cancelled = false;
    apiClient
      .getLatestBacktestProfile()
      .then((res) => {
        if (cancelled) return;
        setProfile(res.profile);
        setProfileLoaded(true);
        if (!res.profile) {
          setUseBacktestProfile(false);
        }
      })
      .catch(() => {
        if (!cancelled) setProfileLoaded(true);
      });
    void runPreview();
    return () => {
      cancelled = true;
    };
  }, [isOpen, runPreview]);

  if (!isOpen) return null;

  const handleQueue = async () => {
    setQueuing(true);
    setError(null);
    try {
      const res = await apiClient.runAutoPlan({
        dry_run: false,
        max_new_plans: maxNewPlans,
        default_rr: defaultRr,
        require_focus_sector: requireFocusSector,
        require_delivery_spike: requireDeliverySpike,
        use_backtest_profile: useBacktestProfile,
        auto_select_exit_mode: autoSelectExitMode,
      });
      setResult(res);
      onQueued?.(res);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to queue planned trades',
      );
    } finally {
      setQueuing(false);
    }
  };

  const isGateBlocked =
    result !== null &&
    (result.status === 'BLOCKED_BY_BREAKER' ||
      result.status === 'BLOCKED_BY_REGIME' ||
      result.status === 'MAX_POSITIONS_REACHED');

  const canQueue =
    result !== null &&
    result.dry_run &&
    result.status === 'OK' &&
    result.selected.length > 0 &&
    !previewing &&
    !queuing;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auto-plan-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <div>
              <h2
                id="auto-plan-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                Rule-Enforced Auto-Planner (SW-10)
              </h2>
              <p className="text-xs text-slate-400">
                Deterministic dry-run &amp; queue obeying Regime, Sector RS, Risk
                Flags, Sizing, and Monthly Breaker
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close auto-plan modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Controls Strip */}
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <div className="mb-1 text-[11px] font-medium text-slate-400">
                  Max New Plans
                </div>
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs">
                  {([1, 2] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxNewPlans(n)}
                      className={`rounded-md px-3 py-1 font-medium transition ${
                        maxNewPlans === n
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] font-medium text-slate-400">
                  Default Target R:R
                </div>
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs">
                  {([2, 2.5, 3] as const).map((rr) => (
                    <button
                      key={rr}
                      type="button"
                      onClick={() => setDefaultRr(rr)}
                      className={`rounded-md px-2.5 py-1 font-medium tabular-nums transition ${
                        defaultRr === rr
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {rr}R
                    </button>
                  ))}
                </div>
              </div>

              <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={requireFocusSector}
                  onChange={(e) => setRequireFocusSector(e.target.checked)}
                  className="accent-emerald-500"
                />
                Focus Sectors Only
              </label>

              <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={requireDeliverySpike}
                  onChange={(e) => setRequireDeliverySpike(e.target.checked)}
                  className="accent-emerald-500"
                />
                Require Delivery Spike
              </label>

              <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={useBacktestProfile}
                  onChange={(e) => setUseBacktestProfile(e.target.checked)}
                  className="accent-emerald-500"
                />
                Use Backtest Edge Filter
              </label>

              <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={autoSelectExitMode}
                  onChange={(e) => setAutoSelectExitMode(e.target.checked)}
                  className="accent-emerald-500"
                />
                Auto-Select Best Exit Mode
              </label>
            </div>

            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={previewing || queuing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:bg-slate-700 disabled:opacity-50"
            >
              {previewing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              )}
              Preview Picks (Dry Run)
            </button>
          </div>

          {/* Active Backtest Calibration Strip */}
          {profileLoaded &&
            (() => {
              const ageDays = profile
                ? Math.max(
                    0,
                    Math.floor(
                      (Date.now() - Date.parse(profile.generated_at)) /
                        86_400_000,
                    ),
                  )
                : null;
              const isStale =
                !profile || ageDays === null || ageDays >= 30;
              return (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs ${
                    isStale
                      ? 'border-amber-500/35 bg-amber-500/10'
                      : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div className="flex items-center gap-2 text-slate-300">
                    <FlaskConical
                      className={`h-3.5 w-3.5 ${
                        isStale ? 'text-amber-300' : 'text-sky-400'
                      }`}
                    />
                    {profile ? (
                      <span>
                        Backtest Profile #{profile.id} active (calibrated{' '}
                        <span className="font-mono text-slate-200">
                          {profile.generated_at.slice(0, 19).replace('T', ' ')}{' '}
                          UTC
                        </span>
                        {ageDays !== null ? ` · ${ageDays}d ago` : ''})
                      </span>
                    ) : (
                      <span className="text-amber-200">
                        No calibrated backtest profile saved yet.
                      </span>
                    )}
                  </div>
                  <Link
                    to="/backtest"
                    onClick={onClose}
                    className={`font-medium hover:underline ${
                      isStale ? 'text-amber-300' : 'text-sky-300'
                    }`}
                  >
                    {!profile
                      ? 'No profile yet — Calibrate in /backtest →'
                      : isStale
                        ? `Profile is ${ageDays} days old — Recalibrate in /backtest →`
                        : 'Recalibrate on Backtest →'}
                  </Link>
                </div>
              );
            })()}

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Global Gate Banner */}
          {result && isGateBlocked && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/15 p-4 text-xs text-rose-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <div className="font-bold">{result.status}</div>
                <p className="mt-0.5">{result.message}</p>
              </div>
            </div>
          )}

          {/* Saved Confirmation Banner */}
          {result && !result.dry_run && result.saved_trade_ids.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs text-emerald-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  Queued {result.saved_trade_ids.length} PLANNED trade(s) (IDs:{' '}
                  {result.saved_trade_ids.map((id) => `#${id}`).join(', ')}).
                </span>
              </div>
              <Link
                to="/planner"
                onClick={onClose}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-3 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/30"
              >
                Open Trade Planner →
              </Link>
            </div>
          )}

          {/* Status Metadata Strip */}
          {result && !isGateBlocked && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>{result.message}</span>
              <span className="font-mono text-[11px] text-slate-300">
                Regime: {result.regime_status} ({result.allowed_risk_pct}% risk)
                · Remaining Slots: {result.remaining_slots}
              </span>
            </div>
          )}

          {/* Selected Picks Table */}
          {result && !isGateBlocked && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Selected Picks ({result.selected.length})
              </h3>
              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Symbol</th>
                      <th className="px-3 py-2">Setup(s)</th>
                      <th className="px-3 py-2">Exit / Edge</th>
                      <th className="px-3 py-2 text-right">RS</th>
                      <th className="px-3 py-2 text-right">Entry</th>
                      <th className="px-3 py-2 text-right">SL</th>
                      <th className="px-3 py-2 text-right">Target</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Risk ₹</th>
                      <th className="px-3 py-2 text-right">Alloc %</th>
                      <th className="px-3 py-2 text-right">Stop Dist</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {result.selected.length === 0 ? (
                      <tr>
                        <td
                          colSpan={11}
                          className="px-3 py-6 text-center text-xs text-slate-500"
                        >
                          No candidates passed every Rulebook gate under these
                          filters. Check Skipped Candidates below for details.
                        </td>
                      </tr>
                    ) : (
                      result.selected.map((item) => (
                        <tr key={item.symbol} className="hover:bg-slate-950/40">
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <div className="font-mono font-semibold text-slate-100">
                              {item.symbol}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {item.sector} (#{item.sector_rs_rank})
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {item.setup_types.map((t) => (
                                <span
                                  key={t}
                                  className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300"
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-[11px]">
                            <div className="font-mono font-semibold text-slate-200">
                              {item.chosen_exit_mode === 'PARTIAL_TRAIL'
                                ? 'PARTIAL TRAIL'
                                : 'FIXED OCO'}
                            </div>
                            {item.backtest_status && (
                              <span
                                className={`mt-0.5 inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  item.backtest_status === 'ALLOW'
                                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                                    : item.backtest_status === 'BLOCK'
                                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                                      : 'border-slate-700 bg-slate-800 text-slate-300'
                                }`}
                              >
                                {item.backtest_status === 'LOW_SAMPLE'
                                  ? 'LOW SAMPLE'
                                  : item.backtest_expectancy_r !== null
                                    ? `${item.backtest_status} · ${item.backtest_expectancy_r >= 0 ? '+' : ''}${item.backtest_expectancy_r.toFixed(2)}R`
                                    : item.backtest_status}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11px] tabular-nums">
                            {item.rs_vs_nifty !== null ? (
                              <span
                                title={
                                  item.rs_vs_sector !== null
                                    ? `vs ${item.sector}: ${item.rs_vs_sector > 0 ? '+' : ''}${item.rs_vs_sector.toFixed(1)}%`
                                    : undefined
                                }
                                className={
                                  item.rs_vs_nifty > 0
                                    ? 'text-emerald-300'
                                    : item.rs_vs_nifty < 0
                                      ? 'text-rose-300'
                                      : 'text-slate-400'
                                }
                              >
                                {item.rs_vs_nifty > 0 ? '+' : ''}
                                {item.rs_vs_nifty.toFixed(1)}%
                                {item.rs_percentile !== null
                                  ? ` · P${item.rs_percentile}`
                                  : ''}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-emerald-300">
                            {formatInr(item.entry_price, 2)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-rose-300">
                            {formatInr(item.stop_loss, 2)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-sky-300">
                            {formatInr(item.target_price, 2)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-100">
                            {item.quantity}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-rose-300">
                            {formatInr(item.actual_rupee_risk)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-300">
                            {item.capital_allocation_pct.toFixed(1)}%
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-300">
                            {item.stop_dist_pct.toFixed(2)}%
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Collapsible Skipped Candidates */}
          {result && result.skipped.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/50">
              <button
                type="button"
                onClick={() => setShowSkipped((prev) => !prev)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-slate-300 hover:bg-slate-900/60"
              >
                <span>Skipped Candidates ({result.skipped.length})</span>
                {showSkipped ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {showSkipped && (
                <div className="divide-y divide-slate-800/70 border-t border-slate-800">
                  {result.skipped.map((sk) => (
                    <div
                      key={sk.symbol}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-200">
                          {sk.symbol}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {sk.sector}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            sk.code === 'NEGATIVE_BACKTEST_EDGE'
                              ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                          }`}
                        >
                          {sk.code}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {sk.reason}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => void handleQueue()}
            disabled={!canQueue}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {queuing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <BookmarkPlus className="h-3.5 w-3.5" />
            )}
            Queue Selected as PLANNED
          </button>
        </div>
      </div>
    </div>
  );
}
