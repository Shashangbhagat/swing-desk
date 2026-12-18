import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Database,
  DownloadCloud,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  UploadCloud,
} from 'lucide-react';
import {
  apiClient,
  type BhavcopyActionResponse,
  type DataStatusResponse,
  type MarketIndicesSyncResponse,
} from '../api/client';

function todayIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function DataSyncPage() {
  const [statusData, setStatusData] = useState<DataStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [syncingIndices, setSyncingIndices] = useState(false);
  const [indicesResult, setIndicesResult] =
    useState<MarketIndicesSyncResponse | null>(null);
  const [indicesError, setIndicesError] = useState<string | null>(null);

  const [targetDate, setTargetDate] = useState<string>(todayIso);
  const [fetchingBhavcopy, setFetchingBhavcopy] = useState(false);
  const [uploadingBhavcopy, setUploadingBhavcopy] = useState(false);
  const [bhavcopyResult, setBhavcopyResult] =
    useState<BhavcopyActionResponse | null>(null);
  const [bhavcopyError, setBhavcopyError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusError(null);
    try {
      const data = await apiClient.getDataStatus();
      setStatusData(data);
    } catch (err: unknown) {
      setStatusError(
        err instanceof Error ? err.message : 'Failed to load data sync status',
      );
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSyncIndices = async () => {
    setSyncingIndices(true);
    setIndicesResult(null);
    setIndicesError(null);
    try {
      const res = await apiClient.syncMarketIndices();
      setIndicesResult(res);
      await loadStatus();
    } catch (err: unknown) {
      setIndicesError(
        err instanceof Error ? err.message : 'Market index sync failed',
      );
    } finally {
      setSyncingIndices(false);
    }
  };

  const handleAutoFetch = async () => {
    setFetchingBhavcopy(true);
    setBhavcopyResult(null);
    setBhavcopyError(null);
    try {
      const res = await apiClient.fetchBhavcopy(targetDate);
      setBhavcopyResult(res);
      await loadStatus();
    } catch (err: unknown) {
      setBhavcopyError(
        err instanceof Error ? err.message : 'Bhavcopy fetch failed',
      );
    } finally {
      setFetchingBhavcopy(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setUploadingBhavcopy(true);
    setBhavcopyResult(null);
    setBhavcopyError(null);
    try {
      const res = await apiClient.uploadBhavcopy(file);
      setBhavcopyResult(res);
      await loadStatus();
    } catch (err: unknown) {
      setBhavcopyError(
        err instanceof Error ? err.message : 'Bhavcopy CSV upload failed',
      );
    } finally {
      setUploadingBhavcopy(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  };

  const busyBhavcopy = fetchingBhavcopy || uploadingBhavcopy;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-02
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Market Data &amp; Bhavcopy Sync
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Local SQLite cache for NSE EOD Equity Bhavcopy (EQ series + delivery)
            and 1Y benchmark/sectoral daily OHLCV bars.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
          />
          Refresh Status
        </button>
      </div>

      {statusError && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{statusError}</span>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Latest Bhavcopy Date
          </div>
          <div className="mt-1.5 text-lg font-semibold tabular-nums text-slate-100">
            {statusData?.latest_bhavcopy_date ?? 'Not Synced'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Bhavcopy Trading Days Cached
          </div>
          <div className="mt-1.5 text-lg font-semibold tabular-nums text-emerald-400">
            {statusData?.bhavcopy_dates_count ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Latest Index Date
          </div>
          <div className="mt-1.5 text-lg font-semibold tabular-nums text-slate-100">
            {statusData?.latest_index_date ?? 'Not Synced'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Cached Indices Count
          </div>
          <div className="mt-1.5 text-lg font-semibold tabular-nums text-emerald-400">
            {statusData?.cached_indices_count ?? 0}
          </div>
        </div>
      </div>

      {/* Sync & Ingestion Cards */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Indices Sync Card */}
        <section className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
                  <Database className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Indices Sync (yfinance)
                  </h2>
                  <p className="text-xs text-slate-400">
                    1Y daily OHLCV for Nifty 50, Midcap 150, India VIX &amp; 7
                    sectoral indices
                  </p>
                </div>
              </div>
            </div>

            {statusData && statusData.index_symbol_counts.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {statusData.index_symbol_counts.map((item) => (
                  <span
                    key={item.symbol}
                    title={`Latest: ${item.latest_date ?? 'N/A'}`}
                    className="rounded border border-slate-800 bg-slate-950/80 px-2 py-1 text-[11px] tabular-nums text-slate-300"
                  >
                    {item.display_name}:{' '}
                    <span className="font-semibold text-emerald-400">
                      {item.bar_count}d
                    </span>
                  </span>
                ))}
              </div>
            )}

            {indicesResult && (
              <div
                className={`mt-4 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                  indicesResult.status === 'SUCCESS'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {indicesResult.status === 'SUCCESS' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{indicesResult.message}</span>
              </div>
            )}

            {indicesError && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{indicesError}</span>
              </div>
            )}
          </div>

          <div className="mt-5 border-t border-slate-800/80 pt-4">
            <button
              type="button"
              onClick={() => void handleSyncIndices()}
              disabled={syncingIndices}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {syncingIndices ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {syncingIndices
                ? 'Syncing Indices...'
                : 'Sync Market Indices (1Y Daily)'}
            </button>
          </div>
        </section>

        {/* Bhavcopy Ingestion Card */}
        <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Bhavcopy Ingestion (EQ Series)
              </h2>
              <p className="text-xs text-slate-400">
                Auto-fetch from NSE archives or upload{' '}
                <code className="text-slate-300">sec_bhavdata_full_*.csv</code>
              </p>
            </div>
          </div>

          {/* Auto-fetch bar */}
          <div className="mt-4 flex flex-wrap items-end gap-2.5">
            <div className="flex-1 min-w-[160px]">
              <label
                htmlFor="bhavcopy-date"
                className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-400"
              >
                <Calendar className="h-3 w-3" />
                Trade Date
              </label>
              <input
                id="bhavcopy-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs tabular-nums text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="button"
              onClick={() => void handleAutoFetch()}
              disabled={busyBhavcopy || !targetDate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {fetchingBhavcopy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DownloadCloud className="h-3.5 w-3.5 text-emerald-400" />
              )}
              {fetchingBhavcopy ? 'Fetching...' : 'Try Auto-Fetch'}
            </button>
          </div>

          {/* Drag & Drop / File Upload */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => !busyBhavcopy && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-5 text-center transition ${
              isDragging
                ? 'border-emerald-400 bg-emerald-500/10'
                : 'border-slate-700 bg-slate-950/60 hover:border-slate-500'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileInputChange}
              className="hidden"
              aria-label="Upload Bhavcopy CSV"
            />
            {uploadingBhavcopy ? (
              <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
            ) : (
              <UploadCloud className="h-6 w-6 text-slate-400" />
            )}
            <p className="mt-2 text-xs font-medium text-slate-200">
              {uploadingBhavcopy
                ? 'Parsing and upserting EQ rows...'
                : 'Drop sec_bhavdata_full_*.csv here or click to browse'}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Filters to SERIES = EQ, handles &quot;-&quot; delivery safely,
              idempotent upsert
            </p>
          </div>

          {bhavcopyResult && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                bhavcopyResult.status === 'SUCCESS'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              }`}
            >
              {bhavcopyResult.status === 'SUCCESS' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{bhavcopyResult.message}</span>
            </div>
          )}

          {bhavcopyError && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{bhavcopyError}</span>
            </div>
          )}
        </section>
      </div>

      {/* Recent Sync Logs Table */}
      <section className="rounded-xl border border-slate-800/90 bg-slate-900/70">
        <div className="border-b border-slate-800/80 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-100">
            Recent Sync Logs
          </h2>
          <p className="text-xs text-slate-400">
            Last 10 ingestion runs persisted in SQLite (`data_sync_logs`)
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/50 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Timestamp</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 font-medium">Target Date</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Rows</th>
                <th className="px-4 py-2.5 font-medium">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {statusData?.recent_logs.length ? (
                statusData.recent_logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-950/40">
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-slate-300">
                      {formatTimestamp(log.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-300">
                      {log.sync_type}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-slate-300">
                      {log.target_date ?? '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          log.status === 'SUCCESS'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-slate-200">
                      {log.rows_ingested.toLocaleString('en-IN')}
                    </td>
                    <td className="max-w-md px-4 py-2.5 text-slate-400">
                      {log.message ?? '—'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    {loadingStatus
                      ? 'Loading sync logs...'
                      : 'No sync runs recorded yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
