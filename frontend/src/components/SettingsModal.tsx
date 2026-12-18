import { useEffect, useState } from 'react';
import { X, Save, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { apiClient, type AppSettings } from '../api/client';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (updated: AppSettings) => void;
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function SettingsModal({ isOpen, onClose, onSaved }: SettingsModalProps) {
  const [portfolioCapital, setPortfolioCapital] = useState('200000');
  const [defaultRiskPct, setDefaultRiskPct] = useState('1');
  const [monthlyBreakerPct, setMonthlyBreakerPct] = useState('5');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSavedAt(null);

    apiClient
      .getSettings()
      .then((data) => {
        if (cancelled) return;
        setPortfolioCapital(String(data.portfolio_capital));
        setDefaultRiskPct(String(data.default_risk_pct));
        setMonthlyBreakerPct(String(data.monthly_breaker_pct));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load settings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const parsedCapital = Number(portfolioCapital);
  const parsedRisk = Number(defaultRiskPct);
  const parsedBreaker = Number(monthlyBreakerPct);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedAt(null);

    if (!Number.isFinite(parsedCapital) || parsedCapital <= 0) {
      setError('Portfolio capital must be a positive number.');
      return;
    }
    if (!Number.isFinite(parsedRisk) || parsedRisk <= 0 || parsedRisk > 100) {
      setError('Default risk % must be between 0 and 100.');
      return;
    }
    if (!Number.isFinite(parsedBreaker) || parsedBreaker <= 0 || parsedBreaker > 100) {
      setError('Monthly breaker % must be between 0 and 100.');
      return;
    }

    setSaving(true);
    try {
      const updated = await apiClient.updateSettings({
        portfolio_capital: parsedCapital,
        default_risk_pct: parsedRisk,
        monthly_breaker_pct: parsedBreaker,
      });
      setPortfolioCapital(String(updated.portfolio_capital));
      setDefaultRiskPct(String(updated.default_risk_pct));
      setMonthlyBreakerPct(String(updated.monthly_breaker_pct));
      setSavedAt(new Date(updated.updated_at).toLocaleTimeString());
      onSaved?.(updated);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 id="settings-modal-title" className="text-base font-semibold text-slate-100">
              Desk Risk & Capital Settings
            </h2>
            <p className="text-xs text-slate-400">
              Persisted to local SQLite (`app_settings`)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading settings...
            </div>
          ) : (
            <>
              <div>
                <label
                  htmlFor="portfolio-capital"
                  className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-300"
                >
                  <span>Portfolio Capital (INR)</span>
                  {Number.isFinite(parsedCapital) && parsedCapital > 0 && (
                    <span className="tabular-nums text-emerald-400">
                      {formatInr(parsedCapital)}
                    </span>
                  )}
                </label>
                <input
                  id="portfolio-capital"
                  type="number"
                  step="any"
                  min="1"
                  value={portfolioCapital}
                  onChange={(e) => setPortfolioCapital(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none transition focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="default-risk-pct"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Risk per Trade (%)
                  </label>
                  <input
                    id="default-risk-pct"
                    type="number"
                    step="any"
                    min="0.01"
                    max="100"
                    value={defaultRiskPct}
                    onChange={(e) => setDefaultRiskPct(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none transition focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="monthly-breaker-pct"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Monthly Breaker (%)
                  </label>
                  <input
                    id="monthly-breaker-pct"
                    type="number"
                    step="any"
                    min="0.01"
                    max="100"
                    value={monthlyBreakerPct}
                    onChange={(e) => setMonthlyBreakerPct(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none transition focus:border-emerald-500"
                  />
                </div>
              </div>

              {Number.isFinite(parsedCapital) &&
                parsedCapital > 0 &&
                Number.isFinite(parsedRisk) &&
                parsedRisk > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-400">
                    <div className="flex items-center justify-between">
                      <span>1R Risk Budget</span>
                      <span className="font-medium tabular-nums text-slate-200">
                        {formatInr((parsedCapital * parsedRisk) / 100)}
                      </span>
                    </div>
                    {Number.isFinite(parsedBreaker) && parsedBreaker > 0 && (
                      <div className="mt-1 flex items-center justify-between">
                        <span>Monthly Max Drawdown</span>
                        <span className="font-medium tabular-nums text-amber-300">
                          {formatInr((parsedCapital * parsedBreaker) / 100)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {savedAt && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Saved to SQLite at {savedAt}</span>
                </div>
              )}
            </>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={loading || saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
