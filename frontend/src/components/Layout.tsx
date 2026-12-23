import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BookOpen,
  Calculator,
  CandlestickChart,
  ClipboardCheck,
  Database,
  Filter,
  FlaskConical,
  Settings,
} from 'lucide-react';
import { apiClient, type AppSettings } from '../api/client';
import { SettingsModal, formatInr } from './SettingsModal';

export interface LayoutOutletContext {
  settings: AppSettings | null;
  openSettings: () => void;
}

const NAV_ITEMS = [
  { to: '/', label: 'Market Regime', icon: Activity, end: true },
  { to: '/sectors', label: 'Sector Strength', icon: BarChart3 },
  { to: '/screener', label: 'Setup Screener', icon: Filter },
  { to: '/planner', label: 'Trade Planner', icon: Calculator },
  { to: '/journal', label: 'Trade Journal', icon: BookOpen },
  { to: '/backtest', label: 'Backtest', icon: FlaskConical },
  { to: '/playbook', label: 'Playbook', icon: ClipboardCheck },
  { to: '/data', label: 'Data Sync', icon: Database },
];

type ApiStatus = 'checking' | 'connected' | 'offline';

export function Layout() {
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const checkHealth = useCallback(async () => {
    try {
      const health = await apiClient.getHealth();
      if (health.status === 'ok' && health.db === 'connected') {
        setApiStatus('connected');
        setLastChecked(health.timestamp);
      } else {
        setApiStatus('offline');
      }
    } catch {
      setApiStatus('offline');
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const data = await apiClient.getSettings();
      setSettings(data);
    } catch {
      // Handled by API status indicator
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    void loadSettings();

    const interval = window.setInterval(() => {
      void checkHealth();
    }, 15000);

    return () => window.clearInterval(interval);
  }, [checkHealth, loadSettings]);

  const statusPill =
    apiStatus === 'connected'
      ? {
          dot: 'bg-emerald-400',
          border: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
          label: 'API Connected',
        }
      : apiStatus === 'checking'
        ? {
            dot: 'bg-amber-400 animate-pulse',
            border: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
            label: 'Checking API...',
          }
        : {
            dot: 'bg-rose-400',
            border: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
            label: 'Offline',
          };

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800/90 bg-slate-950">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-800/90 px-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <CandlestickChart className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-slate-100">
              Swing Desk
            </div>
            <div className="text-[11px] font-medium text-slate-500">
              NSE Cash Equity
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary Navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'border border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    : 'border border-transparent text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-slate-800/90 p-3">
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Active Capital
            </div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-slate-100">
              {settings ? formatInr(settings.portfolio_capital) : '—'}
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
              <span>Risk: {settings ? `${settings.default_risk_pct}%` : '—'}</span>
              <span>Breaker: {settings ? `${settings.monthly_breaker_pct}%` : '—'}</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/90 bg-slate-950/90 px-6 backdrop-blur-xs">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold tracking-tight text-slate-100">
              Swing Desk — NSE Cash
            </span>
            <span className="hidden rounded border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-400 sm:inline-block">
              SW-01
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div
              title={lastChecked ? `Last checked: ${lastChecked}` : undefined}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${statusPill.border}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusPill.dot}`} />
              <span>{statusPill.label}</span>
            </div>

            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
            >
              <Settings className="h-3.5 w-3.5 text-slate-400" />
              <span>Settings</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6">
          <div className="mx-auto max-w-6xl">
            <Outlet
              context={
                {
                  settings,
                  openSettings: () => setIsSettingsOpen(true),
                } satisfies LayoutOutletContext
              }
            />
          </div>
        </main>
      </div>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onSaved={(updated) => setSettings(updated)}
      />
    </div>
  );
}
