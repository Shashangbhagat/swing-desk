import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
} from 'lightweight-charts';
import { AlertCircle, CandlestickChart, Loader2, X } from 'lucide-react';
import { apiClient, type StockChartBar } from '../api/client';

export interface StockChartModalProps {
  symbol: string | null;
  entryPrice?: number | null;
  stopLoss?: number | null;
  targetPrice?: number | null;
  onClose: () => void;
}

function formatPrice(val: number): string {
  return `₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function StockChartModal({
  symbol,
  entryPrice,
  stopLoss,
  targetPrice,
  onClose,
}: StockChartModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [bars, setBars] = useState<StockChartBar[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showFastEmas, setShowFastEmas] = useState(false);

  useEffect(() => {
    if (!symbol) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [symbol, onClose]);

  useEffect(() => {
    if (!symbol) {
      setBars([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    apiClient
      .getStockChart(symbol, 120)
      .then((res) => {
        if (!cancelled) {
          setBars(res.bars);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Failed to load stock chart',
          );
          setBars([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [symbol]);

  useEffect(() => {
    const container = containerRef.current;
    if (!symbol || !container || bars.length === 0) return;

    const chart: IChartApi = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight || 420,
      layout: {
        background: { type: ColorType.Solid, color: '#020617' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#0f172a' },
        horzLines: { color: '#1e293b' },
      },
      crosshair: {
        vertLine: { color: '#475569', labelBackgroundColor: '#1e293b' },
        horzLine: { color: '#475569', labelBackgroundColor: '#1e293b' },
      },
      rightPriceScale: {
        borderColor: '#1e293b',
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: false,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    });

    candleSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.08, bottom: 0.24 },
    });

    const ema20Series = chart.addSeries(LineSeries, {
      color: '#fbbf24',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: '20 EMA',
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: '50 EMA',
    });

    const ema9Series = showFastEmas
      ? chart.addSeries(LineSeries, {
          color: '#22d3ee',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
          title: '9 EMA',
        })
      : null;

    const ema15Series = showFastEmas
      ? chart.addSeries(LineSeries, {
          color: '#e879f9',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
          title: '15 EMA',
        })
      : null;

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    candleSeries.setData(
      bars.map((b) => ({
        time: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      })),
    );

    ema20Series.setData(bars.map((b) => ({ time: b.time, value: b.ema_20 })));
    ema50Series.setData(bars.map((b) => ({ time: b.time, value: b.ema_50 })));
    if (ema9Series) {
      ema9Series.setData(bars.map((b) => ({ time: b.time, value: b.ema_9 })));
    }
    if (ema15Series) {
      ema15Series.setData(bars.map((b) => ({ time: b.time, value: b.ema_15 })));
    }
    volumeSeries.setData(
      bars.map((b) => ({
        time: b.time,
        value: b.volume,
        color:
          b.close >= b.open
            ? 'rgba(16, 185, 129, 0.28)'
            : 'rgba(244, 63, 94, 0.28)',
      })),
    );

    if (entryPrice && Number.isFinite(entryPrice) && entryPrice > 0) {
      candleSeries.createPriceLine({
        price: entryPrice,
        color: '#34d399',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Entry',
      });
    }

    if (stopLoss && Number.isFinite(stopLoss) && stopLoss > 0) {
      candleSeries.createPriceLine({
        price: stopLoss,
        color: '#f43f5e',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'SL',
      });
    }

    if (targetPrice && Number.isFinite(targetPrice) && targetPrice > 0) {
      candleSeries.createPriceLine({
        price: targetPrice,
        color: '#38bdf8',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Target',
      });
    }

    chart.timeScale().fitContent();

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
    };
  }, [symbol, bars, entryPrice, stopLoss, targetPrice, showFastEmas]);

  if (!symbol) return null;

  const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-chart-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <CandlestickChart className="h-4 w-4 text-emerald-400" />
              <h2
                id="stock-chart-modal-title"
                className="font-mono text-base font-semibold text-slate-100"
              >
                {symbol} · Daily (120D)
              </h2>
            </div>

            {latestBar && (
              <span className="font-mono text-xs tabular-nums text-slate-300">
                Close {formatPrice(latestBar.close)}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setShowFastEmas((prev) => !prev)}
                className={`rounded border px-2 py-0.5 font-medium transition ${
                  showFastEmas
                    ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                Show 9/15 EMA
              </button>
              {showFastEmas && (
                <>
                  <span className="rounded border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-cyan-300">
                    9 EMA
                  </span>
                  <span className="rounded border border-fuchsia-400/30 bg-fuchsia-400/10 px-2 py-0.5 text-fuchsia-300">
                    15 EMA
                  </span>
                </>
              )}
              <span className="rounded border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-amber-300">
                20 EMA
              </span>
              <span className="rounded border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-sky-300">
                50 EMA
              </span>
              {entryPrice && entryPrice > 0 ? (
                <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 tabular-nums text-emerald-300">
                  Entry {formatPrice(entryPrice)}
                </span>
              ) : null}
              {stopLoss && stopLoss > 0 ? (
                <span className="rounded border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 tabular-nums text-rose-300">
                  SL {formatPrice(stopLoss)}
                </span>
              ) : null}
              {targetPrice && targetPrice > 0 ? (
                <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 tabular-nums text-sky-300">
                  Target {formatPrice(targetPrice)}
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close chart modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4">
          {loading ? (
            <div className="flex h-[420px] items-center justify-center gap-2 rounded-lg border border-slate-800 bg-slate-950 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              Loading daily candlesticks for {symbol}...
            </div>
          ) : error ? (
            <div className="flex h-[420px] items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : (
            <div
              ref={containerRef}
              className="h-[420px] w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-950"
            />
          )}
        </div>
      </div>
    </div>
  );
}
