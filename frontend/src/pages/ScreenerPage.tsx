import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CandlestickChart,
  CheckCircle2,
  Database,
  Filter,
  Flame,
  ListChecks,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiClient,
  type ScreenerCandidate,
  type ScreenerScanResponse,
  type ScreenerSetupType,
  type WatchlistItem,
  type WatchlistSyncResponse,
} from '../api/client';
import { AutoPlanModal } from '../components/AutoPlanModal';
import { RiskFlagsModal } from '../components/RiskFlagsModal';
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

const SCREENER_FILTERS_KEY = 'swing_desk.screener_filters.v1';

const VALID_SETUP_FILTERS = new Set<ScreenerSetupType>([
  'VCP',
  'GAP_UP_PULLBACK',
  'BASE_BREAKOUT',
  'EMA20_PULLBACK',
]);

interface PersistedScreenerFilters {
  selectedSetups: ScreenerSetupType[];
  confluenceOnly: boolean;
  focusOnly: boolean;
  deliveryOnly: boolean;
  leadersOnly: boolean;
  hideBlocked: boolean;
  includeAll: boolean;
  minPrice: string;
  minTurnoverCr: string;
}

const DEFAULT_SCREENER_FILTERS: PersistedScreenerFilters = {
  selectedSetups: [],
  confluenceOnly: false,
  focusOnly: false,
  deliveryOnly: false,
  leadersOnly: false,
  hideBlocked: false,
  includeAll: false,
  minPrice: '100',
  minTurnoverCr: '10',
};

function loadSavedFilters(): PersistedScreenerFilters {
  try {
    const raw = window.localStorage.getItem(SCREENER_FILTERS_KEY);
    if (!raw) return DEFAULT_SCREENER_FILTERS;
    const parsed = JSON.parse(raw) as Partial<PersistedScreenerFilters>;
    const validSetups = Array.isArray(parsed.selectedSetups)
      ? parsed.selectedSetups.filter((s): s is ScreenerSetupType =>
          VALID_SETUP_FILTERS.has(s as ScreenerSetupType),
        )
      : [];
    return {
      selectedSetups: validSetups,
      confluenceOnly: Boolean(parsed.confluenceOnly),
      focusOnly: Boolean(parsed.focusOnly),
      deliveryOnly: Boolean(parsed.deliveryOnly),
      leadersOnly: Boolean(parsed.leadersOnly),
      hideBlocked: Boolean(parsed.hideBlocked),
      includeAll: Boolean(parsed.includeAll),
      minPrice:
        typeof parsed.minPrice === 'string' && parsed.minPrice !== ''
          ? parsed.minPrice
          : DEFAULT_SCREENER_FILTERS.minPrice,
      minTurnoverCr:
        typeof parsed.minTurnoverCr === 'string' && parsed.minTurnoverCr !== ''
          ? parsed.minTurnoverCr
          : DEFAULT_SCREENER_FILTERS.minTurnoverCr,
    };
  } catch {
    return DEFAULT_SCREENER_FILTERS;
  }
}

function formatPrice(val: number): string {
  return `₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function setupBadge(setupType: string) {
  if (setupType === 'VCP') {
    return {
      label: 'VCP',
      className: 'border-violet-500/35 bg-violet-500/15 text-violet-300',
    };
  }
  if (setupType === 'GAP_UP_PULLBACK') {
    return {
      label: 'GAP-UP PULLBACK',
      className: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
    };
  }
  if (setupType === 'BASE_BREAKOUT') {
    return {
      label: 'BASE BREAKOUT',
      className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (setupType === 'EMA20_PULLBACK') {
    return {
      label: '20 EMA PULLBACK',
      className: 'border-sky-500/35 bg-sky-500/15 text-sky-300',
    };
  }
  return {
    label: 'WATCHLIST',
    className: 'border-slate-700 bg-slate-800 text-slate-300',
  };
}

function buildPlannerUrl(row: ScreenerCandidate): string {
  const qs = new URLSearchParams({
    symbol: row.symbol,
    entry: String(row.suggested_entry),
    stop: String(row.suggested_stop),
    setup: row.setup_type,
    sector: row.sector,
  });
  if (row.setup_types && row.setup_types.length > 1) {
    qs.set('secondary_setups', row.setup_types.slice(1).join(','));
  }
  return `/planner?${qs.toString()}`;
}

function formatSetupMeta(row: ScreenerCandidate): string | null {
  const parts: string[] = [];
  const vcpMeta = row.setup_details?.VCP?.meta as
    | { leg_depths_pct?: number[] }
    | undefined;
  const depths = vcpMeta?.leg_depths_pct ?? row.pattern_meta?.leg_depths_pct;
  if (depths && depths.length === 3) {
    parts.push(depths.map((d) => `${d.toFixed(0)}%`).join(' → '));
  }

  const gapMeta = row.setup_details?.GAP_UP_PULLBACK?.meta as
    | { gap_close_pct?: number; pullback_ema?: string }
    | undefined;
  if (gapMeta?.gap_close_pct !== undefined) {
    parts.push(
      `Gap +${gapMeta.gap_close_pct.toFixed(1)}% · ${gapMeta.pullback_ema ?? 'EMA'}`,
    );
  }
  return parts.length > 0 ? parts.join(' | ') : null;
}

export function ScreenerPage() {
  const [scanData, setScanData] = useState<ScreenerScanResponse | null>(null);
  const [loadingScan, setLoadingScan] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);

  const [syncingBars, setSyncingBars] = useState(false);
  const [syncResult, setSyncResult] = useState<WatchlistSyncResponse | null>(
    null,
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  // Filters (restored from localStorage)
  const initialFilters = useMemo(() => loadSavedFilters(), []);
  const [selectedSetups, setSelectedSetups] = useState<ScreenerSetupType[]>(
    initialFilters.selectedSetups,
  );
  const [confluenceOnly, setConfluenceOnly] = useState(
    initialFilters.confluenceOnly,
  );
  const [focusOnly, setFocusOnly] = useState(initialFilters.focusOnly);
  const [deliveryOnly, setDeliveryOnly] = useState(initialFilters.deliveryOnly);
  const [leadersOnly, setLeadersOnly] = useState(initialFilters.leadersOnly);
  const [hideBlocked, setHideBlocked] = useState(initialFilters.hideBlocked);
  const [includeAll, setIncludeAll] = useState(initialFilters.includeAll);
  const [minPrice, setMinPrice] = useState(initialFilters.minPrice);
  const [minTurnoverCr, setMinTurnoverCr] = useState(
    initialFilters.minTurnoverCr,
  );

  useEffect(() => {
    try {
      const payload: PersistedScreenerFilters = {
        selectedSetups,
        confluenceOnly,
        focusOnly,
        deliveryOnly,
        leadersOnly,
        hideBlocked,
        includeAll,
        minPrice,
        minTurnoverCr,
      };
      window.localStorage.setItem(
        SCREENER_FILTERS_KEY,
        JSON.stringify(payload),
      );
    } catch {
      // Ignore storage quota / private mode errors
    }
  }, [
    selectedSetups,
    confluenceOnly,
    focusOnly,
    deliveryOnly,
    leadersOnly,
    hideBlocked,
    includeAll,
    minPrice,
    minTurnoverCr,
  ]);

  const hasNonDefaultFilters =
    selectedSetups.length > 0 ||
    confluenceOnly ||
    focusOnly ||
    deliveryOnly ||
    leadersOnly ||
    hideBlocked ||
    includeAll ||
    minPrice !== DEFAULT_SCREENER_FILTERS.minPrice ||
    minTurnoverCr !== DEFAULT_SCREENER_FILTERS.minTurnoverCr;

  const resetFilters = () => {
    setSelectedSetups(DEFAULT_SCREENER_FILTERS.selectedSetups);
    setConfluenceOnly(DEFAULT_SCREENER_FILTERS.confluenceOnly);
    setFocusOnly(DEFAULT_SCREENER_FILTERS.focusOnly);
    setDeliveryOnly(DEFAULT_SCREENER_FILTERS.deliveryOnly);
    setLeadersOnly(DEFAULT_SCREENER_FILTERS.leadersOnly);
    setHideBlocked(DEFAULT_SCREENER_FILTERS.hideBlocked);
    setIncludeAll(DEFAULT_SCREENER_FILTERS.includeAll);
    setMinPrice(DEFAULT_SCREENER_FILTERS.minPrice);
    setMinTurnoverCr(DEFAULT_SCREENER_FILTERS.minTurnoverCr);
  };

  // Watchlist & Risk Flags Modals
  const [showWatchlist, setShowWatchlist] = useState(false);
  const [showRiskModal, setShowRiskModal] = useState(false);
  const [showAutoPlanModal, setShowAutoPlanModal] = useState(false);
  const [chartTarget, setChartTarget] = useState<ScreenerCandidate | null>(
    null,
  );
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [loadingWatchlist, setLoadingWatchlist] = useState(false);
  const [newSymbol, setNewSymbol] = useState('');
  const [newSector, setNewSector] = useState(SECTOR_OPTIONS[0]);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);
  const [addingSymbol, setAddingSymbol] = useState(false);

  const runScan = useCallback(async () => {
    setLoadingScan(true);
    setScanError(null);
    const parsedPrice = Number(minPrice);
    const parsedTurnover = Number(minTurnoverCr);

    try {
      const res = await apiClient.scanSetups({
        setup: selectedSetups.length > 0 ? selectedSetups : 'ALL',
        match_mode: 'ANY',
        min_setups: confluenceOnly ? 2 : 1,
        focus_only: focusOnly,
        delivery_only: deliveryOnly,
        leaders_only: leadersOnly,
        min_price:
          Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 100,
        min_turnover_cr:
          Number.isFinite(parsedTurnover) && parsedTurnover >= 0
            ? parsedTurnover
            : 10,
        include_all: includeAll,
        hide_blocked: hideBlocked,
      });
      setScanData(res);
    } catch (err: unknown) {
      setScanError(
        err instanceof Error ? err.message : 'Failed to run setup scan',
      );
    } finally {
      setLoadingScan(false);
    }
  }, [
    selectedSetups,
    confluenceOnly,
    focusOnly,
    deliveryOnly,
    leadersOnly,
    hideBlocked,
    includeAll,
    minPrice,
    minTurnoverCr,
  ]);

  const loadWatchlist = useCallback(async () => {
    setLoadingWatchlist(true);
    setWatchlistError(null);
    try {
      const items = await apiClient.getWatchlist();
      setWatchlist(items);
    } catch (err: unknown) {
      setWatchlistError(
        err instanceof Error ? err.message : 'Failed to load watchlist',
      );
    } finally {
      setLoadingWatchlist(false);
    }
  }, []);

  useEffect(() => {
    void runScan();
  }, [runScan]);

  useEffect(() => {
    if (showWatchlist) {
      void loadWatchlist();
    }
  }, [showWatchlist, loadWatchlist]);

  const handleSyncBars = async () => {
    setSyncingBars(true);
    setSyncResult(null);
    setSyncError(null);
    try {
      const res = await apiClient.syncWatchlistBars();
      setSyncResult(res);
      await runScan();
    } catch (err: unknown) {
      setSyncError(
        err instanceof Error ? err.message : 'Stock bars sync failed',
      );
    } finally {
      setSyncingBars(false);
    }
  };

  const handleAddSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newSymbol.trim().toUpperCase();
    if (!cleaned) return;
    setAddingSymbol(true);
    setWatchlistError(null);
    try {
      await apiClient.addWatchlistItem(cleaned, newSector);
      setNewSymbol('');
      await loadWatchlist();
      await runScan();
    } catch (err: unknown) {
      setWatchlistError(
        err instanceof Error ? err.message : 'Failed to add symbol',
      );
    } finally {
      setAddingSymbol(false);
    }
  };

  const handleDeleteSymbol = async (symbol: string) => {
    setWatchlistError(null);
    try {
      await apiClient.deleteWatchlistItem(symbol);
      await loadWatchlist();
      await runScan();
    } catch (err: unknown) {
      setWatchlistError(
        err instanceof Error ? err.message : 'Failed to delete symbol',
      );
    }
  };

  const focusMatchesCount = useMemo(() => {
    if (!scanData) return 0;
    return scanData.matches.filter((m) => m.in_focus_sector).length;
  }, [scanData]);

  const needsInitialSync =
    !loadingScan &&
    scanData !== null &&
    scanData.scanned_count === 0 &&
    scanData.missing_bars.length > 0;

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-05
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Setup Screener
            </h1>
            {scanData?.as_of_date && (
              <span className="rounded border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                As of {scanData.as_of_date}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Scans liquid NSE cash watchlist stocks for VCP, Gap-Up Pullbacks,
            Tight Base Breakouts &amp; Rising 20 EMA Pullbacks with Bhavcopy
            delivery confirmation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowAutoPlanModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Auto-Plan Top Setups
          </button>

          <button
            type="button"
            onClick={() => setShowRiskModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            Manage Risk Flags
          </button>

          <button
            type="button"
            onClick={() => setShowWatchlist((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              showWatchlist
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-slate-700/90 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            Manage Watchlist
          </button>

          <button
            type="button"
            onClick={() => void handleSyncBars()}
            disabled={syncingBars}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            {syncingBars ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            ) : (
              <Database className="h-3.5 w-3.5 text-emerald-400" />
            )}
            {syncingBars ? 'Syncing 1Y Bars...' : 'Sync Stock Bars (1Y)'}
          </button>

          <button
            type="button"
            onClick={() => void runScan()}
            disabled={loadingScan}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingScan ? 'animate-spin' : ''}`}
            />
            Run Scan
          </button>
        </div>
      </div>

      {syncResult && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{syncResult.message}</span>
        </div>
      )}

      {(syncError || scanError) && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{syncError ?? scanError}</span>
        </div>
      )}

      {/* Manage Watchlist Drawer */}
      {showWatchlist && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Watchlist Symbols ({watchlist.length})
              </h2>
              <p className="text-xs text-slate-400">
                Add or remove NSE cash equity symbols (without .NS suffix).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowWatchlist(false)}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
              aria-label="Close watchlist drawer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form
            onSubmit={handleAddSymbol}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <div>
              <label
                htmlFor="wl-symbol"
                className="mb-1 block text-[11px] font-medium text-slate-400"
              >
                NSE Symbol
              </label>
              <input
                id="wl-symbol"
                type="text"
                placeholder="e.g. BEL"
                value={newSymbol}
                onChange={(e) => setNewSymbol(e.target.value)}
                className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs uppercase text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label
                htmlFor="wl-sector"
                className="mb-1 block text-[11px] font-medium text-slate-400"
              >
                Sector
              </label>
              <select
                id="wl-sector"
                value={newSector}
                onChange={(e) => setNewSector(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500"
              >
                {SECTOR_OPTIONS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={addingSymbol || !newSymbol.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {addingSymbol ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Add Symbol
            </button>
          </form>

          {watchlistError && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{watchlistError}</span>
            </div>
          )}

          {loadingWatchlist ? (
            <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading watchlist...
            </div>
          ) : (
            <div className="mt-4 flex max-h-56 flex-wrap gap-2 overflow-y-auto pr-1">
              {watchlist.map((item) => (
                <div
                  key={item.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-mono font-semibold text-slate-100">
                    {item.symbol}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {item.sector}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSymbol(item.symbol)}
                    className="rounded p-0.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                    aria-label={`Remove ${item.symbol}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Filter Strip */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            <Filter className="h-3 w-3" />
            Setup
          </span>
          <button
            type="button"
            onClick={() => setSelectedSetups([])}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              selectedSetups.length === 0
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            All Setups
          </button>
          {(
            [
              { value: 'BASE_BREAKOUT', label: 'Base Breakout' },
              { value: 'EMA20_PULLBACK', label: '20 EMA Pullback' },
              { value: 'VCP', label: 'VCP' },
              { value: 'GAP_UP_PULLBACK', label: 'Gap-Up Pullback' },
            ] as const
          ).map((opt) => {
            const active = selectedSetups.includes(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  setSelectedSetups((prev) =>
                    prev.includes(opt.value)
                      ? prev.filter((item) => item !== opt.value)
                      : [...prev, opt.value],
                  )
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={confluenceOnly}
              onChange={(e) => setConfluenceOnly(e.target.checked)}
              className="accent-emerald-500"
            />
            Confluence (2+)
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={focusOnly}
              onChange={(e) => setFocusOnly(e.target.checked)}
              className="accent-emerald-500"
            />
            Focus Sectors Only
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={deliveryOnly}
              onChange={(e) => setDeliveryOnly(e.target.checked)}
              className="accent-emerald-500"
            />
            Delivery Spike Only
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={leadersOnly}
              onChange={(e) => setLeadersOnly(e.target.checked)}
              className="accent-emerald-500"
            />
            Leaders Only (RS &gt; 0)
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={hideBlocked}
              onChange={(e) => setHideBlocked(e.target.checked)}
              className="accent-emerald-500"
            />
            Hide Blocked (ASM/Earnings)
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={includeAll}
              onChange={(e) => setIncludeAll(e.target.checked)}
              className="accent-emerald-500"
            />
            Include All Filtered
          </label>

          <div className="flex items-center gap-1.5 text-xs">
            <label htmlFor="min-price" className="text-slate-400">
              Min ₹
            </label>
            <input
              id="min-price"
              type="number"
              min="0"
              step="10"
              value={minPrice}
              onChange={(e) => setMinPrice(e.target.value)}
              className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <label htmlFor="min-turnover" className="text-slate-400">
              Min Turnover (Cr)
            </label>
            <input
              id="min-turnover"
              type="number"
              min="0"
              step="5"
              value={minTurnoverCr}
              onChange={(e) => setMinTurnoverCr(e.target.value)}
              className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          {hasNonDefaultFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100"
            >
              Reset Filters
            </button>
          )}
        </div>
      </section>

      {/* Summary KPI Row */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Scanned Stocks
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-slate-100">
            {scanData?.scanned_count ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Passed Trend &amp; Liquidity
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-slate-100">
            {scanData?.passed_filters_count ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Matches Found
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-400">
            {scanData?.matches.length ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Focus Sector Matches
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-400">
            {focusMatchesCount}
          </div>
        </div>
      </section>

      {/* Empty / No-Bars State */}
      {needsInitialSync ? (
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-6">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                No Watchlist Stock Bars Cached Yet
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                {scanData.missing_bars.length} watchlist stocks need 1 year of
                daily OHLCV bars in SQLite before setup detection can run.
              </p>
              <button
                type="button"
                onClick={() => void handleSyncBars()}
                disabled={syncingBars}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                {syncingBars ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Database className="h-3.5 w-3.5" />
                )}
                Sync Stock Bars (1Y)
              </button>
            </div>
          </div>
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Screener Candidates
              </h2>
              <p className="text-xs text-slate-400">
                {scanData?.focus_sectors.length
                  ? `Focus Sectors (SW-04): ${scanData.focus_sectors.join(', ')}`
                  : 'Sync market indices on /data to highlight Focus Sectors.'}
              </p>
            </div>
            {scanData && scanData.missing_bars.length > 0 && (
              <span className="text-[11px] text-amber-300">
                {scanData.missing_bars.length} watchlist symbol(s) missing
                &ge;60 bars
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Symbol</th>
                  <th className="px-4 py-2.5 font-medium">Setup</th>
                  <th className="px-4 py-2.5 text-right font-medium">RS</th>
                  <th className="px-4 py-2.5 font-medium">Risk Check</th>
                  <th className="px-4 py-2.5 text-right font-medium">Close</th>
                  <th className="px-4 py-2.5 text-right font-medium">1D %</th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Turnover (Cr)
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Delivery %
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Sug. Entry
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Sug. Stop
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Stop Dist %
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {loadingScan ? (
                  <tr>
                    <td
                      colSpan={12}
                      className="px-4 py-10 text-center text-xs text-slate-400"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                        Scanning watchlist setups...
                      </span>
                    </td>
                  </tr>
                ) : scanData?.matches.length ? (
                  scanData.matches.map((row) => {
                    const tags =
                      row.setup_types && row.setup_types.length > 0
                        ? row.setup_types
                        : [row.setup_type];
                    const metaText = formatSetupMeta(row);
                    const isBlocked = row.risk_status === 'BLOCKED';
                    const isCaution = row.risk_status === 'CAUTION';
                    const riskClass = isBlocked
                      ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                      : isCaution
                        ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
                    const stopWarnClass =
                      row.stop_dist_pct > 8
                        ? 'text-rose-400 font-semibold'
                        : row.stop_dist_pct > 6
                          ? 'text-amber-300 font-semibold'
                          : 'text-slate-300';

                    return (
                      <tr
                        key={`${row.symbol}-${row.setup_type}`}
                        title={row.note}
                        className={`hover:bg-slate-950/50 ${
                          row.in_focus_sector
                            ? 'border-l-2 border-l-emerald-400'
                            : 'border-l-2 border-l-transparent'
                        }`}
                      >
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            {row.in_focus_sector && (
                              <Star className="h-3.5 w-3.5 fill-emerald-400 text-emerald-400" />
                            )}
                            <button
                              type="button"
                              onClick={() => setChartTarget(row)}
                              className="inline-flex items-center gap-1 font-mono font-semibold text-slate-100 transition hover:text-emerald-300"
                              title={`View ${row.symbol} daily candlestick chart`}
                            >
                              <span>{row.symbol}</span>
                              <CandlestickChart className="h-3.5 w-3.5 text-slate-500" />
                            </button>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {row.sector}
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <div className="flex flex-wrap items-center gap-1">
                              {tags.map((tag) => {
                                const badge = setupBadge(tag);
                                return (
                                  <span
                                    key={tag}
                                    title={row.note}
                                    className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                );
                              })}
                              {row.setup_count >= 2 && (
                                <span
                                  title={`${row.setup_count} setups matched simultaneously`}
                                  className="inline-flex rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300"
                                >
                                  +{row.setup_count - 1}
                                </span>
                              )}
                            </div>
                            {metaText && (
                              <span
                                title={row.note}
                                className="font-mono text-[10px] tabular-nums text-slate-400"
                              >
                                {metaText}
                              </span>
                            )}
                          </div>
                        </td>

                        <td
                          className="whitespace-nowrap px-4 py-3 text-right tabular-nums"
                          title={
                            row.rs_vs_sector !== null
                              ? `vs ${row.sector}: ${row.rs_vs_sector > 0 ? '+' : ''}${row.rs_vs_sector.toFixed(1)}%`
                              : 'Sector index history unavailable'
                          }
                        >
                          {row.rs_vs_nifty !== null ? (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <div className="inline-flex items-center gap-1.5">
                                <span
                                  className={`font-semibold ${
                                    row.rs_vs_nifty > 0
                                      ? 'text-emerald-400'
                                      : row.rs_vs_nifty < 0
                                        ? 'text-rose-400'
                                        : 'text-slate-400'
                                  }`}
                                >
                                  {row.rs_vs_nifty > 0 ? '+' : ''}
                                  {row.rs_vs_nifty.toFixed(1)}%
                                </span>
                                {row.rs_percentile !== null && (
                                  <span
                                    className={`rounded border px-1 py-0.2 font-mono text-[10px] font-semibold ${
                                      row.rs_percentile >= 75
                                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                                        : 'border-slate-700 bg-slate-800/80 text-slate-400'
                                    }`}
                                  >
                                    P{row.rs_percentile}
                                  </span>
                                )}
                              </div>
                              {row.rs_vs_sector !== null && (
                                <span className="text-[10px] text-slate-500">
                                  vs Sec: {row.rs_vs_sector > 0 ? '+' : ''}
                                  {row.rs_vs_sector.toFixed(1)}%
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${riskClass}`}
                            >
                              {row.risk_status}
                            </span>
                            {row.risk_flags.length > 0 && (
                              <span
                                title={row.risk_flags
                                  .map((f) => f.detail)
                                  .join(' | ')}
                                className="text-[10px] text-slate-400"
                              >
                                {row.risk_flags.map((f) => f.label).join(' · ')}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-200">
                          {formatPrice(row.close)}
                        </td>

                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums ${
                            row.day_change_pct >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatSignedPct(row.day_change_pct)}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-200">
                          <div>₹{row.avg_turnover_20d_cr.toFixed(1)}</div>
                          <div className="text-[10px] text-slate-500">
                            {row.turnover_source === 'BHAVCOPY'
                              ? 'Bhavcopy'
                              : 'Est.'}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                          {row.delivery_pct !== null ? (
                            <div className="inline-flex flex-col items-end">
                              <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                                {row.delivery_spike && (
                                  <Flame className="h-3 w-3 text-amber-400" />
                                )}
                                {row.delivery_pct.toFixed(1)}%
                              </span>
                              <span className="text-[10px] text-slate-500">
                                avg{' '}
                                {row.avg_delivery_pct_20d !== null
                                  ? `${row.avg_delivery_pct_20d.toFixed(1)}%`
                                  : '—'}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              No Bhavcopy
                            </span>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-emerald-300">
                          {formatPrice(row.suggested_entry)}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-rose-300">
                          {formatPrice(row.suggested_stop)}
                        </td>

                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${stopWarnClass}`}
                        >
                          {row.stop_dist_pct.toFixed(2)}%
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <Link
                            to={buildPlannerUrl(row)}
                            title={
                              isBlocked
                                ? `Blocked risk flag(s): ${row.risk_flags.map((f) => f.label).join(', ')} — click only to override manually`
                                : 'Open in Trade Planner'
                            }
                            className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                              isBlocked
                                ? 'border-slate-700 bg-slate-900 text-slate-400 opacity-60 hover:opacity-90'
                                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                            }`}
                          >
                            Plan Trade →
                          </Link>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={12}
                      className="px-4 py-10 text-center text-xs text-slate-500"
                    >
                      No setups matched your active filters. Try relaxing
                      toggles or enabling &quot;Include All Filtered&quot; to
                      inspect trend-passing candidates.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <RiskFlagsModal
        isOpen={showRiskModal}
        onClose={() => setShowRiskModal(false)}
        onUpdated={() => void runScan()}
      />

      <StockChartModal
        symbol={chartTarget?.symbol ?? null}
        entryPrice={chartTarget?.suggested_entry}
        stopLoss={chartTarget?.suggested_stop}
        onClose={() => setChartTarget(null)}
      />

      <AutoPlanModal
        isOpen={showAutoPlanModal}
        onClose={() => setShowAutoPlanModal(false)}
      />
    </div>
  );
}
