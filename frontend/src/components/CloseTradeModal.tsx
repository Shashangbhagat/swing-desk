import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import {
  apiClient,
  type ChargesBreakdown,
  type OpenTradeEnriched,
} from '../api/client';

interface CloseTradeModalProps {
  trade: OpenTradeEnriched | null;
  onClose: () => void;
  onClosed: () => void;
}

const EXIT_REASONS = [
  { value: 'TARGET', label: 'Target Hit' },
  { value: 'TRAILING_SL', label: 'Trailing Stop Hit' },
  { value: 'STOP_LOSS', label: 'Initial Stop-Loss' },
  { value: 'TIME_STOP', label: 'Time Stop (10–15d)' },
  { value: 'MANUAL', label: 'Manual Exit' },
];

function todayIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatInr(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}₹${Math.abs(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function CloseTradeModal({
  trade,
  onClose,
  onClosed,
}: CloseTradeModalProps) {
  const [exitPrice, setExitPrice] = useState('');
  const [exitDate, setExitDate] = useState(todayIso);
  const [exitReason, setExitReason] = useState('MANUAL');
  const [charges, setCharges] = useState('');
  const [chargesTouched, setChargesTouched] = useState(false);
  const [breakdown, setBreakdown] = useState<ChargesBreakdown | null>(null);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!trade) return;
    setExitPrice(String(trade.current_price));
    setExitDate(todayIso());
    setExitReason('MANUAL');
    setCharges('');
    setChargesTouched(false);
    setBreakdown(null);
    setNotes(trade.notes ?? '');
    setError(null);
  }, [trade]);

  const hasPartial =
    trade !== null &&
    trade.partial_exit_qty !== null &&
    trade.partial_exit_qty > 0 &&
    trade.partial_exit_price !== null;
  const activeQty = trade
    ? hasPartial
      ? trade.remaining_qty
      : trade.quantity
    : 0;

  useEffect(() => {
    if (!trade) return;
    const parsedExit = Number(exitPrice);
    if (!Number.isFinite(parsedExit) || parsedExit <= 0) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiClient
        .estimateCharges(
          trade.entry_price,
          parsedExit,
          activeQty,
          hasPartial ? trade.partial_exit_qty : null,
          hasPartial ? trade.partial_exit_price : null,
          trade.quantity,
        )
        .then((res) => {
          if (cancelled) return;
          setBreakdown(res);
          if (!chargesTouched) {
            setCharges(String(res.total));
          }
        })
        .catch(() => {
          // Ignore transient estimation errors
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trade, exitPrice, chargesTouched, hasPartial, activeQty]);

  if (!trade) return null;

  const parsedExit = Number(exitPrice);
  const parsedCharges = Number(charges);
  const validExit = Number.isFinite(parsedExit) && parsedExit > 0;
  const effectiveCharges =
    charges !== '' && Number.isFinite(parsedCharges) && parsedCharges >= 0
      ? parsedCharges
      : breakdown?.total ?? 0;

  const grossPnl = validExit
    ? hasPartial && trade.partial_exit_qty !== null && trade.partial_exit_price !== null
      ? trade.partial_exit_qty * trade.partial_exit_price +
        activeQty * parsedExit -
        trade.quantity * trade.entry_price
      : (parsedExit - trade.entry_price) * trade.quantity
    : 0;
  const netPnl = grossPnl - effectiveCharges;
  const initialRisk = (trade.entry_price - trade.initial_stop_loss) * trade.quantity;
  const previewR = initialRisk > 0 ? netPnl / initialRisk : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validExit) {
      setError('Exit price must be positive.');
      return;
    }
    if (
      charges !== '' &&
      (!Number.isFinite(parsedCharges) || parsedCharges < 0)
    ) {
      setError('Charges must be zero or positive.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await apiClient.closeOpenTrade(trade.id, {
        exit_price: parsedExit,
        exit_date: exitDate || undefined,
        exit_reason: exitReason,
        charges: charges !== '' ? parsedCharges : undefined,
        notes: notes.trim() || undefined,
      });
      onClosed();
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to close trade',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-trade-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2
              id="close-trade-modal-title"
              className="text-base font-semibold text-slate-100"
            >
              Close Position · {trade.symbol}
            </h2>
            <p className="text-xs text-slate-400">
              {hasPartial
                ? `Closing ${activeQty} runner shares (Leg 1 booked: ${trade.partial_exit_qty} @ ₹${trade.partial_exit_price?.toFixed(2)}) · Entry ₹${trade.entry_price.toFixed(2)}`
                : `${trade.quantity} shares @ Entry ₹${trade.entry_price.toFixed(2)} · Initial SL ₹${trade.initial_stop_loss.toFixed(2)}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="close-exit-price"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Exit Price (₹)
              </label>
              <input
                id="close-exit-price"
                type="number"
                step="any"
                min="0.05"
                value={exitPrice}
                onChange={(e) => setExitPrice(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label
                htmlFor="close-exit-date"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Exit Date
              </label>
              <input
                id="close-exit-date"
                type="date"
                value={exitDate}
                onChange={(e) => setExitDate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="close-exit-reason"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Exit Reason
              </label>
              <select
                id="close-exit-reason"
                value={exitReason}
                onChange={(e) => setExitReason(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
              >
                {EXIT_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="close-charges"
                className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-300"
              >
                <span>Charges (₹)</span>
                {chargesTouched && breakdown && (
                  <button
                    type="button"
                    onClick={() => {
                      setChargesTouched(false);
                      setCharges(String(breakdown.total));
                    }}
                    className="text-[10px] text-emerald-400 hover:underline"
                  >
                    Reset Est.
                  </button>
                )}
              </label>
              <input
                id="close-charges"
                type="number"
                step="any"
                min="0"
                value={charges}
                onChange={(e) => {
                  setChargesTouched(true);
                  setCharges(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {breakdown && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-[11px] text-slate-400">
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <span>STT: ₹{breakdown.stt.toFixed(2)}</span>
                <span>Exch: ₹{breakdown.exchange_txn_charge.toFixed(2)}</span>
                <span>Stamp: ₹{breakdown.stamp_duty.toFixed(2)}</span>
                <span>GST: ₹{breakdown.gst.toFixed(2)}</span>
                <span>DP: ₹{breakdown.dp_charge.toFixed(2)}</span>
              </div>
            </div>
          )}

          {validExit && (
            <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-slate-800 bg-slate-950/80 p-3 text-xs">
              <div>
                <div className="text-[10px] uppercase text-slate-500">
                  Gross P&amp;L
                </div>
                <div
                  className={`mt-0.5 font-semibold tabular-nums ${
                    grossPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatInr(grossPnl)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-500">
                  Net P&amp;L
                </div>
                <div
                  className={`mt-0.5 font-bold tabular-nums ${
                    netPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {formatInr(netPnl)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-500">
                  Realized R
                </div>
                <div
                  className={`mt-0.5 font-bold tabular-nums ${
                    previewR >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {previewR >= 0 ? '+' : ''}
                  {previewR.toFixed(2)}R
                </div>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="close-notes"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Closing Notes (optional)
            </label>
            <input
              id="close-notes"
              type="text"
              placeholder="e.g. Trailed stop under prior day low, partial target hit"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !validExit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Confirm Close Trade
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
