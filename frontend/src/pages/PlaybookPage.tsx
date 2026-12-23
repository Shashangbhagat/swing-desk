import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FlaskConical,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  apiClient,
  type BacktestProfile,
  type JournalSummary,
  type RegimeSummaryResponse,
} from '../api/client';

function todayLocalIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getProfileAgeDays(generatedAt: string): number | null {
  const ms = Date.parse(generatedAt);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

const DAILY_CHECKLIST_ITEMS = [
  {
    id: 'sync_data',
    label: 'Sync Data & upload NSE Bhavcopy CSV',
    to: '/data',
    pathLabel: '/data',
  },
  {
    id: 'check_regime',
    label: 'Check Market Regime — stop if RED or -5% breaker hit',
    to: '/',
    pathLabel: '/',
  },
  {
    id: 'run_auto_plan',
    label: 'Run Auto-Plan (Dry Run) & verify top 1–2 charts',
    to: '/screener',
    pathLabel: '/screener',
  },
  {
    id: 'queue_planned',
    label: 'Queue PLANNED trades & copy Zerodha GTT values',
    to: '/planner',
    pathLabel: '/planner',
  },
  {
    id: 'check_open',
    label:
      'Check Open Positions for +1R Breakeven, 50% @ +2R, or TRAIL EXIT alerts',
    to: '/journal',
    pathLabel: '/journal',
  },
] as const;

function loadTodayChecklist(todayKey: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(
      `swing_desk.playbook_checklist.${todayKey}`,
    );
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, boolean> = {};
    for (const item of DAILY_CHECKLIST_ITEMS) {
      out[item.id] = Boolean(parsed[item.id]);
    }
    return out;
  } catch {
    return {};
  }
}

export function PlaybookPage() {
  const [todayKey] = useState(todayLocalIso);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() =>
    loadTodayChecklist(todayLocalIso()),
  );

  const [profile, setProfile] = useState<BacktestProfile | null>(null);
  const [regime, setRegime] = useState<RegimeSummaryResponse | null>(null);
  const [journal, setJournal] = useState<JournalSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadLiveStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [profRes, regRes, jrnRes] = await Promise.all([
        apiClient.getLatestBacktestProfile(),
        apiClient.getRegimeSummary(),
        apiClient.getJournalSummary(),
      ]);
      setProfile(profRes.profile);
      setRegime(regRes);
      setJournal(jrnRes);
    } catch {
      // Render guide gracefully even if API calls fail
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLiveStatus();
  }, [loadLiveStatus]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        `swing_desk.playbook_checklist.${todayKey}`,
        JSON.stringify(checkedMap),
      );
    } catch {
      // Ignore storage quota / private browsing errors
    }
  }, [checkedMap, todayKey]);

  const toggleItem = (id: string) => {
    setCheckedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetToday = () => {
    setCheckedMap({});
    try {
      window.localStorage.removeItem(
        `swing_desk.playbook_checklist.${todayKey}`,
      );
    } catch {
      // Ignore storage errors
    }
  };

  const completedCount = DAILY_CHECKLIST_ITEMS.filter(
    (item) => checkedMap[item.id],
  ).length;

  const ageDays = profile ? getProfileAgeDays(profile.generated_at) : null;
  const calibrationDue = !profile || ageDays === null || ageDays >= 30;

  let regimeGuidance = 'Sync market indices on /data before screening.';
  let regimePillClass = 'border-slate-700 bg-slate-800 text-slate-300';
  if (journal?.breaker_triggered) {
    regimeGuidance =
      'Monthly Drawdown Breaker triggered — Pause new entries for the rest of the month and review closed trades.';
    regimePillClass = 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  } else if (regime?.status === 'RED') {
    regimeGuidance =
      'RED — Cancel pending GTTs, check open stops, skip screener.';
    regimePillClass = 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  } else if (regime?.status === 'YELLOW') {
    regimeGuidance = `YELLOW — Half risk (${regime.allowed_risk_pct}%), max ${regime.max_open_positions} open positions, take A+ setups only.`;
    regimePillClass = 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  } else if (regime?.status === 'GREEN') {
    regimeGuidance = `GREEN — Risk-On (${regime.allowed_risk_pct}% risk), max ${regime.max_open_positions} open positions, focus on top 2–3 leading sectors.`;
    regimePillClass =
      'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              SW-13
            </span>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Playbook &amp; Routine
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Daily post-market execution cadence, intraday GTT rules, and when to
            Auto-Plan vs. Calibrate.
          </p>
        </div>

        <span className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-300">
          Session Date: {todayKey}
        </span>
      </div>

      {/* 1. Live Status Banner */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <FlaskConical className="h-3.5 w-3.5 text-sky-400" />
              Backtest Calibration Status
            </div>
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
            ) : calibrationDue ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                <AlertTriangle className="h-3 w-3" />
                Calibration Due
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Fresh (&lt; 30d)
              </span>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            {profile ? (
              <span className="text-slate-200">
                Last Calibrated:{' '}
                <strong className="font-mono text-slate-100">
                  {profile.generated_at.slice(0, 10)}
                </strong>{' '}
                <span className="text-slate-400">
                  ({ageDays !== null ? `${ageDays} day(s) ago` : 'unknown age'})
                </span>
              </span>
            ) : (
              <span className="text-amber-200">
                No calibrated backtest profile saved yet.
              </span>
            )}

            <Link
              to="/backtest"
              className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 transition hover:bg-sky-500/20"
            >
              {calibrationDue ? 'Calibrate on /backtest →' : 'View /backtest →'}
            </Link>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              Today&apos;s Regime Action
            </div>
            <span
              className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${regimePillClass}`}
            >
              {journal?.breaker_triggered
                ? 'BREAKER HIT'
                : regime?.status ?? 'NO_DATA'}
            </span>
          </div>

          <p className="mt-2.5 text-xs leading-relaxed text-slate-200">
            {regimeGuidance}
          </p>
        </div>
      </section>

      {/* 2. Auto-Plan vs. Save & Calibrate */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-emerald-500/30 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Click Auto-Plan Top Setups
              </h2>
            </div>
            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
              Daily · Post-Market
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-300">
            Run <strong>daily after 6:00 PM IST</strong> on{' '}
            <Link to="/screener" className="text-emerald-300 hover:underline">
              /screener
            </Link>{' '}
            when Regime is <strong>GREEN</strong> or <strong>YELLOW</strong> and
            the monthly breaker isn&apos;t hit.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-slate-400">
            <li>• Always run Preview Picks (Dry Run) first.</li>
            <li>• Visually inspect the top 1–2 candlestick charts.</li>
            <li>
              • Confirm Risk Flags &amp; RS rank, then{' '}
              <strong className="text-slate-200">
                Queue Selected as PLANNED
              </strong>
              .
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-sky-500/30 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Click Save &amp; Calibrate Auto-Planner
              </h2>
            </div>
            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              Monthly · Every 3–4 Weeks
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-300">
            Run <strong>once a month</strong> on{' '}
            <Link to="/backtest" className="text-sky-300 hover:underline">
              /backtest
            </Link>
            , or whenever you edit your watchlist or notice a major market
            regime shift.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-slate-400">
            <li>
              • Snapshots both <code className="text-slate-300">FIXED_OCO</code>{' '}
              and <code className="text-slate-300">PARTIAL_TRAIL</code>.
            </li>
            <li>
              • Blocks negative-expectancy setups while shielding{' '}
              <code className="text-slate-300">LOW_SAMPLE</code> (&lt; 10 trades).
            </li>
            <li>
              • <strong className="text-amber-300">Do not click daily</strong> —
              avoids curve-fitting to day-to-day noise.
            </li>
          </ul>
        </div>
      </section>

      {/* 3. Interactive Daily Post-Market Checklist + 4. Market Hours & Weekend/Monthly Cadence */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-emerald-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Daily Post-Market Checklist
                </h2>
                <p className="text-[11px] text-slate-400">
                  Saved locally for {todayKey} ({completedCount}/
                  {DAILY_CHECKLIST_ITEMS.length} completed)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={resetToday}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Today
            </button>
          </div>

          <div className="mt-4 space-y-2.5">
            {DAILY_CHECKLIST_ITEMS.map((item) => {
              const checked = Boolean(checkedMap[item.id]);
              return (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs transition ${
                    checked
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-slate-300'
                      : 'border-slate-800 bg-slate-950/60 text-slate-200'
                  }`}
                >
                  <label className="flex flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(item.id)}
                      className="h-4 w-4 accent-emerald-500"
                    />
                    <span className={checked ? 'line-through text-slate-400' : ''}>
                      {item.label}
                    </span>
                  </label>
                  <Link
                    to={item.to}
                    className="shrink-0 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-emerald-300 hover:border-emerald-500/40"
                  >
                    {item.pathLabel} →
                  </Link>
                </div>
              );
            })}
          </div>
        </div>

        {/* 4. Market Hours & Weekend/Monthly Cadence Card */}
        <div className="space-y-4 rounded-xl border border-slate-800/90 bg-slate-900/70 p-5 lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3.5">
            <CalendarClock className="h-4 w-4 text-amber-300" />
            <h2 className="text-sm font-semibold text-slate-100">
              Market Hours, Weekly &amp; Monthly Cadence
            </h2>
          </div>

          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
              <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                <Clock className="h-3.5 w-3.5" />
                Market Hours (9:15 AM – 3:30 PM IST)
              </div>
              <p className="mt-1.5 leading-relaxed text-slate-300">
                Place entry GTT before 9:15 AM. Skip entries if the stock gaps
                up <strong>&gt; +2.5%</strong> above your planned trigger. Once
                filled, mark <strong>OPEN</strong> in{' '}
                <Link to="/planner" className="text-emerald-300 hover:underline">
                  /planner
                </Link>{' '}
                and immediately arm your GTT OCO Stop &amp; Target.
              </p>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
              <div className="font-semibold text-sky-300">
                Weekly (Sat / Sun)
              </div>
              <p className="mt-1.5 leading-relaxed text-slate-300">
                Sync earnings dates on{' '}
                <Link
                  to="/screener"
                  className="text-emerald-300 hover:underline"
                >
                  /screener
                </Link>
                , review watchlist quality, and back up{' '}
                <code className="text-slate-200">
                  backend/data/swing_desk.db
                </code>
                .
              </p>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
              <div className="font-semibold text-emerald-300">Monthly</div>
              <p className="mt-1.5 leading-relaxed text-slate-300">
                Click <strong>Save &amp; Calibrate Auto-Planner</strong> on{' '}
                <Link
                  to="/backtest"
                  className="text-emerald-300 hover:underline"
                >
                  /backtest
                </Link>{' '}
                and review{' '}
                <Link
                  to="/journal"
                  className="text-emerald-300 hover:underline"
                >
                  /journal
                </Link>{' '}
                Analytics once 20–30 closed trades are logged.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
