import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Compass,
  Database,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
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
  type SectorRelativeStrengthItem,
  type SectorRelativeStrengthResponse,
} from '../api/client';

type SortKey =
  | 'rank'
  | 'name'
  | 'latest_close'
  | 'day_change_pct'
  | 'ret_1m_pct'
  | 'ret_3m_pct'
  | 'rs_1m'
  | 'rs_3m'
  | 'rs_score'
  | 'trend_status';

type SortDir = 'asc' | 'desc';
type ChartMode = 'normalized' | 'rs_line';

const TREND_BADGE_MAP: Record<string, string> = {
  LEADING: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  IMPROVING: 'border-sky-500/35 bg-sky-500/15 text-sky-300',
  WEAKENING: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
  LAGGING: 'border-rose-500/35 bg-rose-500/15 text-rose-300',
};

function formatNumber(val: number, digits = 2): string {
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatSignedPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function formatShortDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function valueColor(val: number): string {
  if (val > 0) return 'text-emerald-400';
  if (val < 0) return 'text-rose-400';
  return 'text-slate-300';
}

export function SectorsPage() {
  const [data, setData] = useState<SectorRelativeStrengthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sortKey, setSortKey] = useState<SortKey>('rank');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<ChartMode>('normalized');

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await apiClient.getSectorRelativeStrength();
      setData(res);
      if (res.sectors.length > 0) {
        setSelectedSymbol((prev) => {
          if (prev && res.sectors.some((s) => s.symbol === prev)) {
            return prev;
          }
          return res.sectors[0].symbol;
        });
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load sector relative strength',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'rank' || key === 'name' ? 'asc' : 'desc');
    }
  };

  const sortedSectors = useMemo(() => {
    if (!data?.sectors) return [];
    const copy = [...data.sectors];
    copy.sort((a, b) => {
      const aVal = a[sortKey];
      const bVal = b[sortKey];
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortDir === 'asc'
          ? aVal.localeCompare(bVal)
          : bVal.localeCompare(aVal);
      }
      const diff = Number(aVal) - Number(bVal);
      return sortDir === 'asc' ? diff : -diff;
    });
    return copy;
  }, [data?.sectors, sortKey, sortDir]);

  const selectedSector: SectorRelativeStrengthItem | null = useMemo(() => {
    if (!data?.sectors.length) return null;
    return (
      data.sectors.find((s) => s.symbol === selectedSymbol) ?? data.sectors[0]
    );
  }, [data?.sectors, selectedSymbol]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 py-16 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
        Ranking sectoral relative strength...
      </div>
    );
  }

  const columns: {
    key: SortKey;
    label: string;
    align?: 'left' | 'right';
  }[] = [
    { key: 'rank', label: 'Rank', align: 'left' },
    { key: 'name', label: 'Sector', align: 'left' },
    { key: 'latest_close', label: 'Close', align: 'right' },
    { key: 'day_change_pct', label: '1D %', align: 'right' },
    { key: 'ret_1m_pct', label: '1M Ret %', align: 'right' },
    { key: 'ret_3m_pct', label: '3M Ret %', align: 'right' },
    { key: 'rs_1m', label: '1M RS vs Nifty', align: 'right' },
    { key: 'rs_3m', label: '3M RS vs Nifty', align: 'right' },
    { key: 'rs_score', label: 'RS Score', align: 'right' },
    { key: 'trend_status', label: 'Status', align: 'left' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-04
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Sector Strength &amp; Relative Rotation
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Nifty sectoral indices ranked vs Nifty 50 over 1-Month (21d) and
            3-Month (63d) excess return windows.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {data?.as_of_date && (
            <span className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-400">
              As of {data.as_of_date}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data?.status === 'NO_DATA' && (
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-6">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
              <BarChart3 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                No Cached Sectoral Index Data
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                {data.message ?? 'Sync market indices on /data first.'}
              </p>
              <Link
                to="/data"
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <Database className="h-3.5 w-3.5" />
                Go to Data Sync (/data)
              </Link>
            </div>
          </div>
        </div>
      )}

      {data && data.status === 'OK' && (
        <>
          {/* Benchmark + Focus Sectors Strip */}
          <div className="grid gap-4 lg:grid-cols-12">
            {data.benchmark && (
              <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 lg:col-span-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Benchmark · {data.benchmark.name} ({data.benchmark.symbol})
                  </span>
                  <span
                    className={`text-xs font-semibold tabular-nums ${valueColor(data.benchmark.day_change_pct)}`}
                  >
                    1D: {formatSignedPct(data.benchmark.day_change_pct)}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-4">
                  <div className="text-xl font-semibold tabular-nums text-slate-100">
                    {formatNumber(data.benchmark.latest_close)}
                  </div>
                  <div className="flex items-center gap-4 text-xs tabular-nums">
                    <div>
                      <span className="text-slate-500">1M: </span>
                      <span
                        className={`font-semibold ${valueColor(data.benchmark.ret_1m_pct)}`}
                      >
                        {formatSignedPct(data.benchmark.ret_1m_pct)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">3M: </span>
                      <span
                        className={`font-semibold ${valueColor(data.benchmark.ret_3m_pct)}`}
                      >
                        {formatSignedPct(data.benchmark.ret_3m_pct)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 lg:col-span-7">
              <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                Focus Sectors (Top 3 Qualifying Leaders)
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {data.focus_sectors.length > 0 ? (
                  data.focus_sectors.map((sec) => (
                    <button
                      key={sec.symbol}
                      type="button"
                      onClick={() => setSelectedSymbol(sec.symbol)}
                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        selectedSector?.symbol === sec.symbol
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                      }`}
                    >
                      <span className="font-mono text-[11px] text-emerald-400">
                        #{sec.rank}
                      </span>
                      <span>{sec.name}</span>
                      <span className="tabular-nums text-emerald-200">
                        {formatSignedPct(sec.rs_score)}
                      </span>
                    </button>
                  ))
                ) : (
                  <span className="text-xs text-slate-400">
                    No sectoral indices currently show positive composite RS vs
                    Nifty 50.
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Ranked Sector Table */}
          <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/70">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Ranked Sectoral Indices
                </h2>
                <p className="text-xs text-slate-400">
                  Click any column header to sort; click a row to inspect its
                  60-day relative performance chart below.
                </p>
              </div>
              <span className="text-[11px] text-slate-500">
                Composite RS = 0.4 × 1M RS + 0.6 × 3M RS
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    {columns.map((col) => {
                      const active = sortKey === col.key;
                      return (
                        <th
                          key={col.key}
                          className={`whitespace-nowrap px-4 py-2.5 font-medium ${
                            col.align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSort(col.key)}
                            className={`inline-flex items-center gap-1 transition hover:text-slate-100 ${
                              col.align === 'right' ? 'flex-row-reverse' : ''
                            } ${active ? 'text-emerald-400' : ''}`}
                          >
                            <span>{col.label}</span>
                            {active ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="h-3 w-3" />
                              ) : (
                                <ArrowDown className="h-3 w-3" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-40" />
                            )}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-800/70">
                  {sortedSectors.map((row) => {
                    const isSelected = selectedSector?.symbol === row.symbol;
                    const badgeStyle =
                      TREND_BADGE_MAP[row.trend_status] ??
                      'border-slate-700 bg-slate-800 text-slate-300';

                    return (
                      <tr
                        key={row.symbol}
                        onClick={() => setSelectedSymbol(row.symbol)}
                        className={`cursor-pointer transition ${
                          row.is_focus_sector
                            ? 'border-l-2 border-l-emerald-400'
                            : 'border-l-2 border-l-transparent'
                        } ${
                          isSelected
                            ? 'bg-emerald-500/10'
                            : 'hover:bg-slate-950/60'
                        }`}
                      >
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold tabular-nums text-slate-300">
                          #{row.rank}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-100">
                              {row.name}
                            </span>
                            {row.is_focus_sector && (
                              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                FOCUS
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {row.symbol}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-200">
                          {formatNumber(row.latest_close)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums ${valueColor(row.day_change_pct)}`}
                        >
                          {formatSignedPct(row.day_change_pct)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${valueColor(row.ret_1m_pct)}`}
                        >
                          {formatSignedPct(row.ret_1m_pct)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${valueColor(row.ret_3m_pct)}`}
                        >
                          {formatSignedPct(row.ret_3m_pct)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${valueColor(row.rs_1m)}`}
                        >
                          {formatSignedPct(row.rs_1m)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${valueColor(row.rs_3m)}`}
                        >
                          {formatSignedPct(row.rs_3m)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums ${valueColor(row.rs_score)}`}
                        >
                          {formatSignedPct(row.rs_score)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide ${badgeStyle}`}
                          >
                            {row.trend_status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 60-Day Interactive Comparison Chart */}
          {selectedSector && (
            <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    {selectedSector.name} vs. Nifty 50 (60-Day Window)
                  </h2>
                  <p className="text-xs text-slate-400">
                    {chartMode === 'normalized'
                      ? 'Rebased to 100 on day 0 of the 60-session window'
                      : `Relative Strength ratio (${selectedSector.symbol} / ^NSEI · latest ${selectedSector.rs_ratio_now.toFixed(4)})`}
                  </p>
                </div>

                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1">
                  <button
                    type="button"
                    onClick={() => setChartMode('normalized')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      chartMode === 'normalized'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Normalized vs. Nifty 50
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('rs_line')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      chartMode === 'rs_line'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    RS Ratio Line
                  </button>
                </div>
              </div>

              <div className="mt-4 h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={selectedSector.history_60d}
                    margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatShortDate}
                      stroke="#64748b"
                      tick={{ fontSize: 11, fill: '#94a3b8' }}
                      minTickGap={24}
                    />
                    <YAxis
                      domain={['auto', 'auto']}
                      stroke="#64748b"
                      tick={{ fontSize: 11, fill: '#94a3b8' }}
                      width={62}
                      tickFormatter={(v: number) =>
                        chartMode === 'normalized'
                          ? v.toFixed(0)
                          : v.toFixed(3)
                      }
                    />
                    {chartMode === 'normalized' && (
                      <ReferenceLine
                        y={100}
                        stroke="#475569"
                        strokeDasharray="4 4"
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#020617',
                        borderColor: '#334155',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                        color: '#e2e8f0',
                      }}
                      labelFormatter={(label) => `Date: ${String(label)}`}
                      formatter={(value, name) => [
                        chartMode === 'normalized'
                          ? formatNumber(Number(value), 2)
                          : Number(value).toFixed(4),
                        String(name),
                      ]}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                    />
                    {chartMode === 'normalized' ? (
                      <>
                        <Line
                          type="monotone"
                          dataKey="sector_norm"
                          name={selectedSector.name}
                          stroke="#34d399"
                          strokeWidth={2.25}
                          dot={false}
                          activeDot={{ r: 4 }}
                        />
                        <Line
                          type="monotone"
                          dataKey="nifty_norm"
                          name="Nifty 50"
                          stroke="#94a3b8"
                          strokeWidth={1.75}
                          strokeDasharray="4 4"
                          dot={false}
                        />
                      </>
                    ) : (
                      <Line
                        type="monotone"
                        dataKey="rs_line"
                        name={`${selectedSector.name} / Nifty 50`}
                        stroke="#38bdf8"
                        strokeWidth={2.25}
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* Quick Handoff Callout */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800/90 bg-slate-900/50 px-5 py-3.5 text-xs text-slate-300">
            <div className="flex items-center gap-2.5">
              <Compass className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                <strong>Rulebook Step 4:</strong> Pick swing setups primarily
                from the top 2–3 Leading sectors.
              </span>
            </div>
            <Link
              to="/screener"
              className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-medium text-emerald-300 transition hover:bg-slate-800"
            >
              Open Setup Screener →
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
