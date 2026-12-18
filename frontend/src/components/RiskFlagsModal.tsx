import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  apiClient,
  type RiskFlagRow,
  type SectorExposureItem,
  type WatchlistItem,
} from '../api/client';

interface RiskFlagsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpdated: () => void;
}

export function RiskFlagsModal({
  isOpen,
  onClose,
  onUpdated,
}: RiskFlagsModalProps) {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [flagsMap, setFlagsMap] = useState<Record<string, RiskFlagRow>>({});
  const [sectorExposure, setSectorExposure] = useState<SectorExposureItem[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [syncingEarnings, setSyncingEarnings] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);

  const [selectedSymbol, setSelectedSymbol] = useState('');
  const [isAsmGsm, setIsAsmGsm] = useState(false);
  const [circuitRisk, setCircuitRisk] = useState(false);
  const [earningsDate, setEarningsDate] = useState('');
  const [savingFlag, setSavingFlag] = useState(false);

  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const loadRiskData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wl, riskRes] = await Promise.all([
        apiClient.getWatchlist(),
        apiClient.listRiskFlags(),
      ]);
      setWatchlist(wl);
      const map: Record<string, RiskFlagRow> = {};
      for (const row of riskRes.flags) {
        map[row.symbol] = row;
      }
      setFlagsMap(map);
      setSectorExposure(riskRes.sector_exposure);
      setSelectedSymbol((prev) => prev || wl[0]?.symbol || '');
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to load risk flags',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setBanner(null);
      void loadRiskData();
    }
  }, [isOpen, loadRiskData]);

  useEffect(() => {
    if (!selectedSymbol) return;
    const row = flagsMap[selectedSymbol];
    setIsAsmGsm(row?.is_asm_gsm ?? false);
    setCircuitRisk(row?.circuit_risk ?? false);
    setEarningsDate(row?.earnings_date ?? '');
  }, [selectedSymbol, flagsMap]);

  if (!isOpen) return null;

  const handleSyncEarnings = async () => {
    setSyncingEarnings(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiClient.syncEarningsDates();
      setBanner(res.message);
      await loadRiskData();
      onUpdated();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Earnings sync failed',
      );
    } finally {
      setSyncingEarnings(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCsv(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiClient.uploadAsmGsmCsv(file);
      setBanner(res.message);
      await loadRiskData();
      onUpdated();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'ASM/GSM CSV upload failed',
      );
    } finally {
      setUploadingCsv(false);
      if (csvInputRef.current) csvInputRef.current.value = '';
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSymbol) return;
    setSavingFlag(true);
    setError(null);
    setBanner(null);
    try {
      await apiClient.upsertRiskFlag(selectedSymbol, {
        is_asm_gsm: isAsmGsm,
        circuit_risk: circuitRisk,
        earnings_date: earningsDate ? earningsDate : null,
      });
      setBanner(`Updated risk flags for ${selectedSymbol}.`);
      await loadRiskData();
      onUpdated();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to save risk override',
      );
    } finally {
      setSavingFlag(false);
    }
  };

  const flaggedRows = Object.values(flagsMap).filter(
    (r) => r.is_asm_gsm || r.circuit_risk || r.earnings_date,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="risk-flags-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <div>
              <h2
                id="risk-flags-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                Risk Flags &amp; Exclusions (SW-06)
              </h2>
              <p className="text-xs text-slate-400">
                ASM/GSM surveillance, 10-day earnings window, circuit risk &amp;
                sector clustering
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close risk flags modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Quick Sync & CSV Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSyncEarnings()}
              disabled={syncingEarnings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {syncingEarnings ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {syncingEarnings ? 'Syncing Earnings...' : 'Sync Earnings Dates'}
            </button>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              disabled={uploadingCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
            >
              {uploadingCsv ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UploadCloud className="h-3.5 w-3.5 text-amber-400" />
              )}
              Upload ASM/GSM CSV
            </button>
          </div>

          {banner && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{banner}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Manual Override Form */}
          <form
            onSubmit={handleSaveOverride}
            className="rounded-xl border border-slate-800 bg-slate-950/60 p-4"
          >
            <div className="text-xs font-semibold text-slate-200">
              Manual Symbol Override
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="rf-symbol"
                  className="mb-1 block text-[11px] text-slate-400"
                >
                  Symbol
                </label>
                <select
                  id="rf-symbol"
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="w-40 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-100 outline-none focus:border-emerald-500"
                >
                  {watchlist.map((item) => (
                    <option key={item.symbol} value={item.symbol}>
                      {item.symbol}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="rf-earnings"
                  className="mb-1 flex items-center gap-1 text-[11px] text-slate-400"
                >
                  <Calendar className="h-3 w-3" />
                  Earnings Date
                </label>
                <input
                  id="rf-earnings"
                  type="date"
                  value={earningsDate}
                  onChange={(e) => setEarningsDate(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={isAsmGsm}
                  onChange={(e) => setIsAsmGsm(e.target.checked)}
                  className="accent-rose-500"
                />
                ASM/GSM
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={circuitRisk}
                  onChange={(e) => setCircuitRisk(e.target.checked)}
                  className="accent-amber-500"
                />
                Circuit Risk
              </label>

              <button
                type="submit"
                disabled={savingFlag || !selectedSymbol}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {savingFlag ? 'Saving...' : 'Save Override'}
              </button>
            </div>
          </form>

          {/* Sector Exposure */}
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-200">
              Current Sector Exposure (OPEN trades · max 2/sector)
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {sectorExposure.map((sec) => {
                const clustered = sec.open_count >= sec.max_allowed;
                return (
                  <div
                    key={sec.sector}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                      clustered
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    <span>{sec.sector}</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {sec.open_count}/{sec.max_allowed}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Flags Summary */}
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-200">
              Recorded Symbol Flags ({flaggedRows.length})
            </div>
            {loading ? (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading...
              </div>
            ) : flaggedRows.length === 0 ? (
              <div className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-4 text-center text-xs text-slate-500">
                No active ASM/GSM, circuit, or earnings flags recorded.
              </div>
            ) : (
              <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-950 text-[11px] text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Symbol</th>
                      <th className="px-3 py-2">ASM/GSM</th>
                      <th className="px-3 py-2">Circuit</th>
                      <th className="px-3 py-2">Earnings Date</th>
                      <th className="px-3 py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {flaggedRows.map((row) => (
                      <tr
                        key={row.symbol}
                        onClick={() => setSelectedSymbol(row.symbol)}
                        className="cursor-pointer hover:bg-slate-950/50"
                      >
                        <td className="px-3 py-2 font-mono font-semibold text-slate-100">
                          {row.symbol}
                        </td>
                        <td className="px-3 py-2">
                          {row.is_asm_gsm ? (
                            <span className="text-rose-300">
                              {row.surveillance_stage ?? 'Yes'}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {row.circuit_risk ? (
                            <span className="text-amber-300">Flagged</span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-slate-300">
                          {row.earnings_date ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                          {row.earnings_source ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
