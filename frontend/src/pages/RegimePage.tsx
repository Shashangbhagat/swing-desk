import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Database,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldMinus,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  apiClient,
  type IndexRegimeMetrics,
  type RegimeSummaryResponse,
} from '../api/client';

type ChartTab = 'nifty_50' | 'midcap_150' | 'india_vix';

const STATUS_BADGE_STYLES: Record<
  string,
  { border: string; bg: string; text: string; dot: string }
> = {
  GREEN: {
    border: 'border-emerald-500/40',
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-300',
    dot: 'bg-emerald-400',
  },
  YELLOW: {
    border: 'border-amber-500/40',
    bg: 'bg-amber-500/15',
    text: 'text-amber-300',
    dot: 'bg-amber-400',
  },
  RED: {
    border: 'border-rose-500/40',
    bg: 'bg-rose-500/15',
    text: 'text-rose-300',
    dot: 'bg-rose-400',
  },
};

function getStatusStyle(status: string) {
  return (
    STATUS_BADGE_STYLES[status] ?? {
      border: 'border-slate-700',
      bg: 'bg-slate-800/80',
      text: 'text-slate-300',
      dot: 'bg-slate-400',
    }
  );
}

function formatNumber(val: number): string {
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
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

interface IndexCardProps {
  title: string;
  metrics: IndexRegimeMetrics | null;
  isVix?: boolean;
}

function IndexMetricCard({ title, metrics, isVix = false }: IndexCardProps) {
  if (!metrics) {
    return (
      <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
        <div className="text-sm font-semibold text-slate-200">{title}</div>
        <p className="mt-3 text-xs text-slate-400">
          No cached bars available. Run Indices Sync on{' '}
          <Link to="/data" className="text-emerald-400 underline">
            /data
          </Link>
          .
        </p>
      </div>
    );
  }

  const badge = getStatusStyle(metrics.individual_status);
  const dayPositive = metrics.day_change_pct >= 0;
  const ema20Rising = metrics.ema_20_slope > 0;
  const ema50Rising = metrics.ema_50_slope > 0;

  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
            {metrics.fallback_used && (
              <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {metrics.symbol}
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
            {metrics.symbol} · {metrics.as_of_date}
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.border} ${badge.bg} ${badge.text}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
          {metrics.individual_status}
        </span>
      </div>

      <div className="mt-4 flex items-baseline justify-between border-b border-slate-800/80 pb-4">
        <div className="text-2xl font-semibold tabular-nums text-slate-100">
          {formatNumber(metrics.close)}
        </div>
        <div
          className={`inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums ${
            isVix
              ? metrics.day_change_pct > 0
                ? 'text-rose-400'
                : 'text-emerald-400'
              : dayPositive
                ? 'text-emerald-400'
                : 'text-rose-400'
          }`}
        >
          {dayPositive ? (
            <ArrowUpRight className="h-3.5 w-3.5" />
          ) : (
            <ArrowDownRight className="h-3.5 w-3.5" />
          )}
          {formatSignedPct(metrics.day_change_pct)} (1D)
        </div>
      </div>

      {isVix ? (
        <div className="mt-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">5-Day Change</span>
            <span
              className={`font-semibold tabular-nums ${
                (metrics.vix_5d_change_pct ?? 0) >= 25
                  ? 'text-rose-400'
                  : (metrics.vix_5d_change_pct ?? 0) > 0
                    ? 'text-amber-300'
                    : 'text-emerald-400'
              }`}
            >
              {formatSignedPct(metrics.vix_5d_change_pct ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">20 EMA / 50 EMA</span>
            <span className="tabular-nums text-slate-300">
              {formatNumber(metrics.ema_20)} / {formatNumber(metrics.ema_50)}
            </span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-400">
            &lt;18 Normal · 18–20 Caution · ≥20 Spike
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">20 EMA</span>
            <div className="flex items-center gap-2 tabular-nums">
              <span className="font-medium text-slate-200">
                {formatNumber(metrics.ema_20)}
              </span>
              <span
                className={
                  metrics.distance_from_20ema_pct >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                ({formatSignedPct(metrics.distance_from_20ema_pct)})
              </span>
              <span
                className={ema20Rising ? 'text-emerald-400' : 'text-rose-400'}
              >
                {ema20Rising ? '↗ Rising' : '↘ Falling'}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-slate-400">50 EMA</span>
            <div className="flex items-center gap-2 tabular-nums">
              <span className="font-medium text-slate-200">
                {formatNumber(metrics.ema_50)}
              </span>
              <span
                className={
                  metrics.distance_from_50ema_pct >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                ({formatSignedPct(metrics.distance_from_50ema_pct)})
              </span>
              <span
                className={ema50Rising ? 'text-emerald-400' : 'text-rose-400'}
              >
                {ema50Rising ? '↗ Rising' : '↘ Falling'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function RegimePage() {
  const [summary, setSummary] = useState<RegimeSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ChartTab>('nifty_50');

  const fetchSummary = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await apiClient.getRegimeSummary();
      setSummary(data);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to load market regime',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchSummary(false);
  }, [fetchSummary]);

  const selectedMetrics: IndexRegimeMetrics | null = summary
    ? activeTab === 'nifty_50'
      ? summary.nifty_50
      : activeTab === 'midcap_150'
        ? summary.midcap_150
        : summary.india_vix
    : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 py-16 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
        Computing market regime diagnostics...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-03
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Market Regime Dashboard
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Trend &amp; volatility posture across Nifty 50, Nifty Midcap 150,
            and India VIX.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/data"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800"
          >
            <Database className="h-3.5 w-3.5 text-slate-400" />
            Sync Data
          </Link>
          <button
            type="button"
            onClick={() => void fetchSummary(true)}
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

      {summary?.status === 'NO_DATA' && (
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-6">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                No Cached Benchmark Data Yet
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                {summary.action}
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

      {summary && summary.status !== 'NO_DATA' && (
        <>
          {/* Overall Regime Banner */}
          {(() => {
            const banner = getStatusStyle(summary.status);
            const Icon =
              summary.status === 'GREEN'
                ? ShieldCheck
                : summary.status === 'YELLOW'
                  ? ShieldMinus
                  : ShieldAlert;

            return (
              <section
                className={`rounded-xl border bg-slate-900/80 p-6 shadow-lg ${banner.border}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-6">
                  <div className="flex items-start gap-4">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border ${banner.border} ${banner.bg} ${banner.text}`}
                    >
                      <Icon className="h-6 w-6" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-xs font-bold tracking-wide ${banner.border} ${banner.bg} ${banner.text}`}
                        >
                          <span className={`h-2 w-2 rounded-full ${banner.dot}`} />
                          {summary.status}
                        </span>
                        <span className="text-lg font-semibold text-slate-100">
                          {summary.label}
                        </span>
                        {summary.as_of_date && (
                          <span className="font-mono text-xs text-slate-500">
                            As of {summary.as_of_date}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-sm text-slate-200">
                        {summary.action}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <div className="rounded-lg border border-slate-800 bg-slate-950/75 px-4 py-2.5">
                      <div className="text-[11px] uppercase tracking-wider text-slate-500">
                        Allowed Risk / Trade
                      </div>
                      <div className="mt-0.5 text-lg font-semibold tabular-nums text-slate-100">
                        {summary.allowed_risk_pct.toFixed(2)}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/75 px-4 py-2.5">
                      <div className="text-[11px] uppercase tracking-wider text-slate-500">
                        Max Open Positions
                      </div>
                      <div className="mt-0.5 text-lg font-semibold tabular-nums text-slate-100">
                        {summary.max_open_positions}
                      </div>
                    </div>
                  </div>
                </div>

                <ul className="mt-5 space-y-1.5 border-t border-slate-800/80 pt-4 text-xs text-slate-300">
                  {summary.reasons.map((reason, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-500" />
                      <span>{reason}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })()}

          {/* 3 Metric Cards */}
          <section className="grid gap-4 lg:grid-cols-3">
            <IndexMetricCard title="Nifty 50" metrics={summary.nifty_50} />
            <IndexMetricCard
              title="Nifty Midcap 150"
              metrics={summary.midcap_150}
            />
            <IndexMetricCard
              title="India VIX"
              metrics={summary.india_vix}
              isVix
            />
          </section>

          {/* 60-Day Interactive Chart */}
          <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  60-Day Price &amp; Moving Averages
                </h2>
                <p className="text-xs text-slate-400">
                  Daily close vs 20 EMA and 50 EMA (cached SQLite bars)
                </p>
              </div>

              <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1">
                {(
                  [
                    { key: 'nifty_50', label: 'Nifty 50' },
                    { key: 'midcap_150', label: 'Nifty Midcap 150' },
                    { key: 'india_vix', label: 'India VIX' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      activeTab === tab.key
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {selectedMetrics && selectedMetrics.history.length > 0 ? (
              <div className="mt-4 h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={selectedMetrics.history}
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
                      width={66}
                      tickFormatter={(v: number) =>
                        v >= 1000
                          ? v.toLocaleString('en-IN', {
                              maximumFractionDigits: 0,
                            })
                          : v.toFixed(1)
                      }
                    />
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
                        formatNumber(Number(value)),
                        String(name),
                      ]}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="close"
                      name="Close"
                      stroke="#f8fafc"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="ema_20"
                      name="20 EMA"
                      stroke="#34d399"
                      strokeWidth={1.75}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="ema_50"
                      name="50 EMA"
                      stroke="#fbbf24"
                      strokeWidth={1.75}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                No chart history available for this series.
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
