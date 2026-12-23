import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  Calculator,
  CandlestickChart,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldMinus,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  apiClient,
  type ExitMode,
  type PlannedTrade,
  type PlannerCalculateResponse,
} from '../api/client';
import type { LayoutOutletContext } from '../components/Layout';
import { AutoPlanModal } from '../components/AutoPlanModal';
import { StockChartModal } from '../components/StockChartModal';

const SECTOR_OPTIONS = [
  'Nifty Bank',
  'Nifty IT',
  'Nifty Pharma',
  'Nifty Auto',
  'Nifty Realty',
  'Nifty Metal',
  'Nifty PSU Bank',
  'Other',
];

const SETUP_OPTIONS = [
  { value: 'VCP', label: 'VCP (Volatility Contraction)' },
  { value: 'GAP_UP_PULLBACK', label: 'Gap-Up Pullback (9/15 EMA)' },
  { value: 'BASE_BREAKOUT', label: 'Tight Base Breakout' },
  { value: 'EMA20_PULLBACK', label: '20 EMA Pullback' },
  { value: 'MANUAL', label: 'Manual Setup' },
];

function formatInr(val: number, digits = 0): string {
  return `₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function PlannerPage() {
  const { settings } = useOutletContext<LayoutOutletContext>();
  const [searchParams] = useSearchParams();

  // Hydrate initial inputs from URL query params
  const initialHydration = useMemo(() => {
    const qSym = (searchParams.get('symbol') ?? '').trim().toUpperCase();
    const qSector = (searchParams.get('sector') ?? '').trim();
    const qSetupRaw = (searchParams.get('setup') ?? '').trim().toUpperCase();
    const qSetup =
      qSetupRaw === 'VCP' ||
      qSetupRaw === 'GAP_UP_PULLBACK' ||
      qSetupRaw === 'BASE_BREAKOUT' ||
      qSetupRaw === 'EMA20_PULLBACK'
        ? qSetupRaw
        : 'MANUAL';
    const qSecondary = (searchParams.get('secondary_setups') ?? '').trim();
    const qEntry = Number(searchParams.get('entry'));
    const qStop = Number(searchParams.get('stop'));
    const qTarget = Number(searchParams.get('target'));

    const hasEntry = Number.isFinite(qEntry) && qEntry > 0;
    const hasStop = Number.isFinite(qStop) && qStop > 0;

    let computedTarget = '';
    if (Number.isFinite(qTarget) && qTarget > 0) {
      computedTarget = String(round2(qTarget));
    } else if (hasEntry && hasStop && qEntry > qStop) {
      computedTarget = String(round2(qEntry + 2.5 * (qEntry - qStop)));
    }

    return {
      symbol: qSym,
      sector: SECTOR_OPTIONS.includes(qSector) ? qSector : SECTOR_OPTIONS[0],
      hasExplicitSector: Boolean(qSector),
      setupType: qSetup,
      secondarySetups: qSecondary,
      entryPrice: hasEntry ? String(round2(qEntry)) : '',
      stopLoss: hasStop ? String(round2(qStop)) : '',
      targetPrice: computedTarget,
    };
  }, [searchParams]);

  const [symbol, setSymbol] = useState(initialHydration.symbol);
  const [sector, setSector] = useState(initialHydration.sector);
  const [setupType, setSetupType] = useState(initialHydration.setupType);
  const [secondarySetups] = useState(initialHydration.secondarySetups);
  const [entryPrice, setEntryPrice] = useState(initialHydration.entryPrice);
  const [stopLoss, setStopLoss] = useState(initialHydration.stopLoss);
  const [targetPrice, setTargetPrice] = useState(initialHydration.targetPrice);
  const [portfolioCapital, setPortfolioCapital] = useState('');
  const [riskPct, setRiskPct] = useState('');
  const [exitMode, setExitMode] = useState<ExitMode>('FIXED_OCO');
  const [notes, setNotes] = useState('');

  const [plan, setPlan] = useState<PlannerCalculateResponse | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedGtt, setCopiedGtt] = useState(false);
  const [copiedLeg, setCopiedLeg] = useState<'leg1' | 'leg2' | null>(null);

  const [plannedTrades, setPlannedTrades] = useState<PlannedTrade[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [fillPrice, setFillPrice] = useState('');
  const [fillQty, setFillQty] = useState('');
  const [queueBusyId, setQueueBusyId] = useState<number | null>(null);
  const [showChart, setShowChart] = useState(false);
  const [showAutoPlanModal, setShowAutoPlanModal] = useState(false);

  // Sync defaults from Settings & Regime on mount
  useEffect(() => {
    let cancelled = false;
    Promise.all([apiClient.getSettings(), apiClient.getRegimeSummary()])
      .then(([s, r]) => {
        if (cancelled) return;
        setPortfolioCapital((prev) => prev || String(s.portfolio_capital));
        const defaultRisk =
          r.status === 'NO_DATA' ? s.default_risk_pct : r.allowed_risk_pct;
        setRiskPct((prev) => prev || String(defaultRisk));
      })
      .catch(() => {
        // Fallback handled by layout / API status
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Also fill portfolioCapital if Layout loaded settings after mount
  useEffect(() => {
    if (settings && !portfolioCapital) {
      setPortfolioCapital(String(settings.portfolio_capital));
    }
  }, [settings, portfolioCapital]);

  const loadPlannedTrades = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const rows = await apiClient.listPlannedTrades();
      setPlannedTrades(rows);
    } catch {
      // Handled gracefully
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  useEffect(() => {
    void loadPlannedTrades();
  }, [loadPlannedTrades]);

  const runCalculate = useCallback(async () => {
    const cleanSym = symbol.trim().toUpperCase();
    const ePx = Number(entryPrice);
    const sPx = Number(stopLoss);
    const tPx = Number(targetPrice);
    const cap = Number(portfolioCapital);
    const rPct = Number(riskPct);

    if (
      !cleanSym ||
      !Number.isFinite(ePx) ||
      !Number.isFinite(sPx) ||
      !Number.isFinite(tPx) ||
      ePx <= 0 ||
      sPx <= 0 ||
      tPx <= 0
    ) {
      setPlan(null);
      setCalcError(null);
      return;
    }

    if (sPx >= ePx) {
      setPlan(null);
      setCalcError('Stop-loss must be strictly below Entry Price.');
      return;
    }

    if (tPx <= ePx) {
      setPlan(null);
      setCalcError('Target Price must be strictly above Entry Price.');
      return;
    }

    setCalculating(true);
    setCalcError(null);
    try {
      const res = await apiClient.calculateTradePlan({
        symbol: cleanSym,
        sector,
        setup_type: setupType,
        entry_price: ePx,
        stop_loss: sPx,
        target_price: tPx,
        portfolio_capital:
          Number.isFinite(cap) && cap > 0 ? cap : undefined,
        risk_pct:
          riskPct !== '' && Number.isFinite(rPct) && rPct >= 0
            ? rPct
            : undefined,
        exit_mode: exitMode,
      });
      setPlan(res);
    } catch (err: unknown) {
      setCalcError(
        err instanceof Error ? err.message : 'Failed to calculate plan',
      );
    } finally {
      setCalculating(false);
    }
  }, [
    symbol,
    sector,
    setupType,
    entryPrice,
    stopLoss,
    targetPrice,
    portfolioCapital,
    riskPct,
    exitMode,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runCalculate();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [runCalculate]);

  const handleLookupSymbol = async () => {
    const cleanSym = symbol.trim().toUpperCase();
    if (!cleanSym) return;
    try {
      const risk = await apiClient.checkStockRisk(cleanSym);
      if (risk.sector && SECTOR_OPTIONS.includes(risk.sector)) {
        setSector(risk.sector);
      }
      await runCalculate();
    } catch {
      await runCalculate();
    }
  };

  const handleSetRMultipleTarget = (multiple: number) => {
    const ePx = Number(entryPrice);
    const sPx = Number(stopLoss);
    if (!Number.isFinite(ePx) || !Number.isFinite(sPx) || ePx <= sPx) return;
    setTargetPrice(String(round2(ePx + multiple * (ePx - sPx))));
  };

  const handleCopyGtt = async () => {
    if (!plan) return;
    const gtt = plan.gtt_levels;
    const summaryText = [
      `${plan.symbol} (${plan.sector}) | ${plan.setup_type} | Qty: ${plan.recommended_qty}`,
      `Entry GTT (Buy Limit): Trigger ₹${gtt.buy_trigger.toFixed(2)} | Limit ₹${gtt.buy_limit.toFixed(2)} (Skip above ₹${plan.max_gap_entry_price.toFixed(2)})`,
      `OCO Stop-Loss: Trigger ₹${gtt.sl_trigger.toFixed(2)} | Limit ₹${gtt.sl_limit.toFixed(2)} (-${plan.stop_distance_pct.toFixed(2)}%)`,
      `OCO Target: Trigger ₹${gtt.target_trigger.toFixed(2)} | Limit ₹${gtt.target_limit.toFixed(2)} (1:${plan.rr_ratio.toFixed(2)} R:R)`,
      `Milestones: +1R Breakeven ₹${plan.breakeven_1r_price.toFixed(2)} | +2R Trail ₹${plan.trail_2r_price.toFixed(2)}`,
      ...(plan.exit_mode === 'PARTIAL_TRAIL' && plan.leg1_gtt_copy && plan.leg2_gtt_copy
        ? ['', plan.leg1_gtt_copy, plan.leg2_gtt_copy]
        : []),
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedGtt(true);
      window.setTimeout(() => setCopiedGtt(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts; ignore silently
    }
  };

  const handleCopyLegText = async (leg: 'leg1' | 'leg2', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLeg(leg);
      window.setTimeout(() => setCopiedLeg(null), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts; ignore silently
    }
  };

  const handleSavePlanned = async () => {
    if (!plan) return;
    setSaving(true);
    setSaveBanner(null);
    setSaveError(null);
    try {
      const saved = await apiClient.saveTradePlan({
        symbol: plan.symbol,
        sector: plan.sector,
        setup_type: plan.setup_type,
        secondary_setups: secondarySetups || undefined,
        entry_price: plan.entry_price,
        stop_loss: plan.stop_loss,
        target_price: plan.target_price,
        portfolio_capital: plan.portfolio_capital,
        risk_pct: plan.risk_pct,
        exit_mode: exitMode,
        quantity: plan.recommended_qty,
        status: 'PLANNED',
        notes: notes.trim() || undefined,
      });
      setSaveBanner(
        `Saved #${saved.id} (${saved.symbol} · ${saved.quantity} shares @ ${formatInr(saved.entry_price, 2)}) as PLANNED.`,
      );
      setNotes('');
      await loadPlannedTrades();
      await runCalculate();
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save planned trade',
      );
    } finally {
      setSaving(false);
    }
  };

  const startMarkOpen = (trade: PlannedTrade) => {
    setOpeningId(trade.id);
    setFillPrice(String(trade.entry_price));
    setFillQty(String(trade.quantity));
  };

  const handleConfirmOpen = async (tradeId: number) => {
    const parsedPrice = Number(fillPrice);
    const parsedQty = Number(fillQty);
    setQueueBusyId(tradeId);
    try {
      await apiClient.openPlannedTrade(tradeId, {
        entry_price:
          Number.isFinite(parsedPrice) && parsedPrice > 0
            ? parsedPrice
            : undefined,
        quantity:
          Number.isFinite(parsedQty) && parsedQty >= 1
            ? Math.floor(parsedQty)
            : undefined,
      });
      setOpeningId(null);
      await loadPlannedTrades();
      await runCalculate();
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to mark trade OPEN',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const handleDeletePlanned = async (tradeId: number) => {
    setQueueBusyId(tradeId);
    try {
      await apiClient.deletePlannedTrade(tradeId);
      await loadPlannedTrades();
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to delete planned trade',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const verdictBadge =
    plan?.overall_status === 'READY'
      ? {
          style: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
          icon: ShieldCheck,
        }
      : plan?.overall_status === 'CAUTION'
        ? {
            style: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
            icon: ShieldMinus,
          }
        : {
            style: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
            icon: ShieldAlert,
          };

  const canSave =
    plan !== null &&
    plan.recommended_qty >= 1 &&
    plan.entry_price > plan.stop_loss &&
    plan.target_price > plan.entry_price &&
    !saving;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-07
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Trade Planner &amp; Position Sizer
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Rulebook Step 5 &amp; 6 validator with fixed-fractional share sizing
            and Zerodha GTT OCO trigger levels.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowAutoPlanModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Auto-Plan Top Setups
          </button>

          {plan && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs">
              <span className="text-slate-400">Regime:</span>
              <span
                className={`font-semibold ${
                  plan.regime_status === 'GREEN'
                    ? 'text-emerald-400'
                    : plan.regime_status === 'YELLOW'
                      ? 'text-amber-300'
                      : 'text-rose-400'
                }`}
              >
                {plan.regime_status} ({plan.regime_label})
              </span>
              <span className="text-slate-600">|</span>
              <span className="tabular-nums text-slate-300">
                Open: {plan.open_positions_count}/{plan.max_open_positions}
              </span>
            </div>
          )}
        </div>
      </div>

      {saveBanner && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{saveBanner}</span>
        </div>
      )}

      {saveError && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Two-Column Planner */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left — Trade Inputs Card */}
        <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5 lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3.5">
            <Calculator className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Trade Parameters
            </h2>
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <label
                htmlFor="planner-symbol"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                NSE Symbol
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="planner-symbol"
                  type="text"
                  placeholder="e.g. INFY"
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                  className="min-w-[110px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm uppercase text-slate-100 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void handleLookupSymbol()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                  title="Lookup sector and refresh risk check"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                  Check
                </button>
                <button
                  type="button"
                  disabled={!symbol.trim()}
                  onClick={() => setShowChart(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                  title="View daily candlestick chart"
                >
                  <CandlestickChart className="h-3.5 w-3.5 text-emerald-400" />
                  View Chart
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="planner-sector"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Sector
                </label>
                <select
                  id="planner-sector"
                  value={sector}
                  onChange={(e) => setSector(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
                >
                  {SECTOR_OPTIONS.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="planner-setup"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Setup Type
                </label>
                <select
                  id="planner-setup"
                  value={setupType}
                  onChange={(e) => setSetupType(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
                >
                  {SETUP_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="planner-entry"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Entry Price (₹)
                </label>
                <input
                  id="planner-entry"
                  type="number"
                  step="any"
                  min="0.05"
                  placeholder="1500"
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label
                  htmlFor="planner-stop"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Stop-Loss (₹)
                </label>
                <input
                  id="planner-stop"
                  type="number"
                  step="any"
                  min="0.05"
                  placeholder="1425"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label
                  htmlFor="planner-target"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Target Price (₹)
                </label>
                <input
                  id="planner-target"
                  type="number"
                  step="any"
                  min="0.05"
                  placeholder="1687.5"
                  value={targetPrice}
                  onChange={(e) => setTargetPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Quick R-Multiple Target Pills */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400">Quick Target:</span>
              {[2, 2.5, 3].map((mult) => (
                <button
                  key={mult}
                  type="button"
                  onClick={() => handleSetRMultipleTarget(mult)}
                  className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300"
                >
                  Set {mult}R
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-slate-800/80 pt-4">
              <div>
                <label
                  htmlFor="planner-capital"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Portfolio Capital (₹)
                </label>
                <input
                  id="planner-capital"
                  type="number"
                  step="any"
                  min="1"
                  value={portfolioCapital}
                  onChange={(e) => setPortfolioCapital(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label
                  htmlFor="planner-risk"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Risk % (Regime Default)
                </label>
                <input
                  id="planner-risk"
                  type="number"
                  step="any"
                  min="0"
                  max="100"
                  value={riskPct}
                  onChange={(e) => setRiskPct(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Exit Mode Segmented Toggle */}
            <div className="border-t border-slate-800/80 pt-4">
              <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-300">
                <span>Exit Strategy</span>
                <span className="text-[11px] font-normal text-slate-500">
                  Trail EMA: {setupType === 'GAP_UP_PULLBACK' ? '9 EMA' : '20 EMA'}
                </span>
              </div>
              <div className="grid grid-cols-2 rounded-lg border border-slate-700 bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => setExitMode('FIXED_OCO')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    exitMode === 'FIXED_OCO'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Fixed OCO Target
                </button>
                <button
                  type="button"
                  onClick={() => setExitMode('PARTIAL_TRAIL')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    exitMode === 'PARTIAL_TRAIL'
                      ? 'bg-sky-500/15 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  2-Part Exit (50% @ +2R + Trail)
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="planner-notes"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Plan Notes (optional)
              </label>
              <input
                id="planner-notes"
                type="text"
                placeholder="e.g. Base breakout above 15d range on rising delivery"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            {calcError && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{calcError}</span>
              </div>
            )}
          </div>
        </section>

        {/* Right — Live Sizing, Checks & GTT Helper */}
        <section className="space-y-5 rounded-xl border border-slate-800/90 bg-slate-900/70 p-5 lg:col-span-7">
          {!plan ? (
            <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center text-xs text-slate-500">
              {calculating ? (
                <span className="inline-flex items-center gap-2 text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Calculating position size and Rulebook checks...
                </span>
              ) : (
                <p className="max-w-sm">
                  Enter a valid NSE symbol, Entry Price, Stop-Loss, and Target
                  Price on the left (or click <strong>Plan Trade →</strong> from
                  the Setup Screener).
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Verdict Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
                <div className="flex items-center gap-3">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold tracking-wide ${verdictBadge.style}`}
                  >
                    <verdictBadge.icon className="h-3.5 w-3.5" />
                    {plan.overall_status}
                  </span>
                  <span className="font-mono text-sm font-semibold text-slate-100">
                    {plan.symbol}
                  </span>
                  <span className="text-xs text-slate-400">{plan.sector}</span>
                  {secondarySetups && (
                    <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium text-violet-300">
                      Also matched: {secondarySetups}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleSavePlanned()}
                  disabled={!canSave}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    plan.overall_status === 'BLOCKED'
                      ? 'border border-rose-500/40 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                      : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  }`}
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                  Save as Planned Trade
                </button>
              </div>

              {plan.overall_status === 'BLOCKED' && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>
                    One or more hard Rulebook checks failed. Review failures
                    below before saving.
                  </span>
                </div>
              )}

              {/* Big Numeric KPI Cards */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Recommended Qty
                  </div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-emerald-400">
                    {plan.recommended_qty} shares
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Risk cap: {plan.qty_by_risk} · 25% cap: {plan.qty_by_cap}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Position Value
                  </div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-slate-100">
                    {formatInr(plan.position_value)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {plan.capital_allocation_pct.toFixed(1)}% of capital
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Max Rupee Risk
                  </div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-rose-300">
                    {formatInr(plan.actual_rupee_risk)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Budget: {formatInr(plan.max_rupee_risk)} ({plan.risk_pct}%)
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Potential Reward
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-300">
                    {formatInr(plan.actual_rupee_reward)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    +{plan.target_distance_pct.toFixed(2)}% upside
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    R:R Ratio
                  </div>
                  <div
                    className={`mt-1 text-lg font-semibold tabular-nums ${
                      plan.rr_ratio >= 2
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    1 : {plan.rr_ratio.toFixed(2)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Stop dist: {plan.stop_distance_pct.toFixed(2)}%
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Skip If Gap Above (+2.5%)
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-amber-300">
                    {formatInr(plan.max_gap_entry_price, 2)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Do not chase past ceiling
                  </div>
                </div>
              </div>

              {/* Rulebook Checks List */}
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Rulebook Checklist
                </div>
                <div className="divide-y divide-slate-800/70 rounded-lg border border-slate-800 bg-slate-950/50">
                  {plan.checks.map((chk) => {
                    const icon =
                      chk.status === 'PASS' ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : chk.status === 'WARN' ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                      );
                    const tagClass =
                      chk.status === 'PASS'
                        ? 'text-emerald-300'
                        : chk.status === 'WARN'
                          ? 'text-amber-300'
                          : 'text-rose-300';

                    return (
                      <div
                        key={chk.code}
                        className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5">{icon}</span>
                          <div>
                            <div className="font-medium text-slate-200">
                              {chk.label}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {chk.detail}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`font-mono text-[11px] font-semibold ${tagClass}`}
                        >
                          {chk.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Zerodha GTT OCO Helper Box */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                      Zerodha GTT (Single Entry &amp; OCO Stop/Target)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      +1R Breakeven:{' '}
                      <span className="font-semibold tabular-nums text-slate-200">
                        {formatInr(plan.breakeven_1r_price, 2)}
                      </span>{' '}
                      · +2R Trail:{' '}
                      <span className="font-semibold tabular-nums text-emerald-300">
                        {formatInr(plan.trail_2r_price, 2)}
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyGtt()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
                  >
                    {copiedGtt ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-slate-400" />
                        Copy GTT Summary
                      </>
                    )}
                  </button>
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-3 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                    <div className="text-[11px] font-medium text-slate-400">
                      Single Buy Entry
                    </div>
                    <div className="mt-1.5 flex justify-between tabular-nums">
                      <span className="text-slate-500">Trigger</span>
                      <span className="font-semibold text-slate-100">
                        {formatInr(plan.gtt_levels.buy_trigger, 2)}
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between tabular-nums">
                      <span className="text-slate-500">Limit</span>
                      <span className="font-semibold text-slate-100">
                        {formatInr(plan.gtt_levels.buy_limit, 2)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-rose-500/20 bg-slate-900/70 p-3">
                    <div className="text-[11px] font-medium text-rose-300">
                      OCO Stop-Loss
                    </div>
                    <div className="mt-1.5 flex justify-between tabular-nums">
                      <span className="text-slate-500">Trigger</span>
                      <span className="font-semibold text-rose-200">
                        {formatInr(plan.gtt_levels.sl_trigger, 2)}
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between tabular-nums">
                      <span className="text-slate-500">Limit</span>
                      <span className="font-semibold text-rose-200">
                        {formatInr(plan.gtt_levels.sl_limit, 2)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-emerald-500/20 bg-slate-900/70 p-3">
                    <div className="text-[11px] font-medium text-emerald-300">
                      OCO Target
                    </div>
                    <div className="mt-1.5 flex justify-between tabular-nums">
                      <span className="text-slate-500">Trigger</span>
                      <span className="font-semibold text-emerald-200">
                        {formatInr(plan.gtt_levels.target_trigger, 2)}
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between tabular-nums">
                      <span className="text-slate-500">Limit</span>
                      <span className="font-semibold text-emerald-200">
                        {formatInr(plan.gtt_levels.target_limit, 2)}
                      </span>
                    </div>
                  </div>
                </div>

                {plan.exit_mode === 'PARTIAL_TRAIL' && (
                  <div className="mt-3 grid gap-3 border-t border-slate-800/80 pt-3 sm:grid-cols-2 text-xs">
                    <div className="rounded-lg border border-sky-500/30 bg-slate-900/80 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sky-300">
                          Leg 1 (50% @ +2R) · {plan.tp1_qty} qty
                        </span>
                        {plan.leg1_gtt_copy && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyLegText('leg1', plan.leg1_gtt_copy!)
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                          >
                            {copiedLeg === 'leg1' ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy Leg 1
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-300 tabular-nums">
                        Sell <strong className="text-slate-100">{plan.tp1_qty}</strong>{' '}
                        OCO · SL{' '}
                        <strong className="text-rose-300">
                          {formatInr(plan.stop_loss, 2)}
                        </strong>{' '}
                        · +2R Target{' '}
                        <strong className="text-emerald-300">
                          {formatInr(plan.tp1_price, 2)}
                        </strong>
                      </p>
                    </div>

                    <div className="rounded-lg border border-amber-500/30 bg-slate-900/80 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-amber-300">
                          Leg 2 (50% Runner) · {plan.runner_qty} qty
                        </span>
                        {plan.leg2_gtt_copy && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyLegText('leg2', plan.leg2_gtt_copy!)
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                          >
                            {copiedLeg === 'leg2' ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy Leg 2
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-300 tabular-nums">
                        Initial SL{' '}
                        <strong className="text-rose-300">
                          {formatInr(plan.stop_loss, 2)}
                        </strong>{' '}
                        → move to Breakeven{' '}
                        <strong className="text-slate-100">
                          {formatInr(plan.entry_price, 2)}
                        </strong>{' '}
                        after Leg 1 fills &amp; trail close &lt;{' '}
                        <strong className="text-amber-200">
                          {plan.trail_ema} EMA
                        </strong>
                        .
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Bottom Section — Planned Trades Queue */}
      <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Planned Trades Queue ({plannedTrades.length})
            </h2>
            <p className="text-xs text-slate-400">
              Pending GTT triggers persisted in SQLite (`trades` status:
              PLANNED)
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPlannedTrades()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Symbol</th>
                <th className="px-4 py-2.5 font-medium">Setup</th>
                <th className="px-4 py-2.5 text-right font-medium">Qty</th>
                <th className="px-4 py-2.5 text-right font-medium">Entry</th>
                <th className="px-4 py-2.5 text-right font-medium">Stop</th>
                <th className="px-4 py-2.5 text-right font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loadingQueue ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-8 text-center text-xs text-slate-400"
                  >
                    Loading planned trades...
                  </td>
                </tr>
              ) : plannedTrades.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    No planned trades in queue yet.
                  </td>
                </tr>
              ) : (
                plannedTrades.map((trade) => {
                  const isEditing = openingId === trade.id;
                  const isBusy = queueBusyId === trade.id;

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
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-300">
                        <div>{trade.setup_type}</div>
                        {trade.exit_mode === 'PARTIAL_TRAIL' && (
                          <span className="mt-0.5 inline-block rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-sans text-[10px] text-sky-300">
                            2-Part · {trade.trail_ema} EMA
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-slate-100">
                        {isEditing ? (
                          <input
                            type="number"
                            min="1"
                            value={fillQty}
                            onChange={(e) => setFillQty(e.target.value)}
                            aria-label="Actual fill quantity"
                            className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                          />
                        ) : (
                          trade.quantity
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-300">
                        {isEditing ? (
                          <input
                            type="number"
                            step="any"
                            min="0.05"
                            value={fillPrice}
                            onChange={(e) => setFillPrice(e.target.value)}
                            aria-label="Actual fill price"
                            className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                          />
                        ) : (
                          formatInr(trade.entry_price, 2)
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-rose-300">
                        {formatInr(trade.stop_loss, 2)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-300">
                        {formatInr(trade.target_price, 2)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-400">
                        {trade.entry_date}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmOpen(trade.id)}
                                className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                              >
                                Confirm Open
                              </button>
                              <button
                                type="button"
                                onClick={() => setOpeningId(null)}
                                className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => startMarkOpen(trade)}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                              >
                                <Play className="h-3 w-3" />
                                Mark Open
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeletePlanned(trade.id)}
                                aria-label={`Delete planned trade ${trade.symbol}`}
                                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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

      <StockChartModal
        symbol={showChart && symbol.trim() ? symbol.trim().toUpperCase() : null}
        entryPrice={
          Number.isFinite(Number(entryPrice)) && Number(entryPrice) > 0
            ? Number(entryPrice)
            : undefined
        }
        stopLoss={
          Number.isFinite(Number(stopLoss)) && Number(stopLoss) > 0
            ? Number(stopLoss)
            : undefined
        }
        targetPrice={
          Number.isFinite(Number(targetPrice)) && Number(targetPrice) > 0
            ? Number(targetPrice)
            : undefined
        }
        onClose={() => setShowChart(false)}
      />

      <AutoPlanModal
        isOpen={showAutoPlanModal}
        onClose={() => setShowAutoPlanModal(false)}
        onQueued={() => {
          void loadPlannedTrades();
          void runCalculate();
        }}
      />
    </div>
  );
}
