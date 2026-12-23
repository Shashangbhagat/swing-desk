from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone
import json
import math
from typing import Optional

import pandas as pd
from sqlalchemy.orm import Session

from app.models import BacktestProfile, DailyBar, WatchlistItem
from app.services.journal import estimate_delivery_charges
from app.services.screener import (
    VALID_SETUPS,
    _detect_base_breakout,
    _detect_ema20_pullback,
    detect_gap_up_pullback,
    detect_vcp,
)
from app.services.sectors import BENCHMARK_SYMBOL


def _clean_float(val: object, digits: int = 2) -> float:
    num = float(val)
    if math.isnan(num) or math.isinf(num):
        return 0.0
    return round(num, digits)


@dataclass
class BacktestSummary:
    total_trades: int
    wins: int
    losses: int
    win_rate_pct: float
    gross_pnl: float
    total_charges: float
    net_pnl: float
    return_pct: float
    initial_capital: float
    ending_equity: float
    profit_factor: Optional[float]
    avg_r: float
    expectancy_r: float
    max_drawdown_pct: float
    avg_holding_days: float


@dataclass
class BacktestSetupBreakdown:
    setup_type: str
    count: int
    wins: int
    win_rate_pct: float
    profit_factor: Optional[float]
    avg_r: float
    net_pnl: float


@dataclass
class BacktestRegimeBreakdown:
    regime: str
    count: int
    wins: int
    win_rate_pct: float
    profit_factor: Optional[float]
    avg_r: float
    net_pnl: float


@dataclass
class BacktestEquityPoint:
    date: str
    equity: float


@dataclass
class BacktestTradeRecord:
    symbol: str
    setup_type: str
    regime_at_entry: str
    entry_date: str
    entry_price: float
    exit_date: str
    exit_price: float
    quantity: int
    exit_reason: str
    r_multiple: float
    gross_pnl: float
    charges: float
    net_pnl: float
    holding_days: int


@dataclass
class BacktestResult:
    status: str  # OK | NO_DATA
    message: str
    start_date: Optional[str]
    end_date: Optional[str]
    trading_days_replayed: int
    total_signals_generated: int
    summary: BacktestSummary
    by_setup: list[BacktestSetupBreakdown]
    by_regime: list[BacktestRegimeBreakdown]
    equity_curve: list[BacktestEquityPoint]
    trades: list[BacktestTradeRecord]


@dataclass
class _PendingSignal:
    symbol: str
    setup_type: str
    setup_count: int
    entry_trigger: float
    stop_loss: float
    stop_dist_pct: float


@dataclass
class _SimPosition:
    symbol: str
    setup_type: str
    regime_at_entry: str
    entry_date: date
    entry_idx: int
    entry_price: float
    initial_stop_loss: float
    stop_loss: float
    target_price: float
    tp1_price: float
    quantity: int
    remaining_qty: int
    trail_ema: int
    tp1_booked: bool = False
    partial_exit_qty: int = 0
    partial_exit_price: float = 0.0
    partial_exit_date: Optional[date] = None
    exit_scheduled_next_open: bool = False


def _prepare_stock_df(bars: list[DailyBar]) -> pd.DataFrame:
    df = pd.DataFrame(
        {
            "trade_date": [b.trade_date for b in bars],
            "open": [float(b.open) for b in bars],
            "high": [float(b.high) for b in bars],
            "low": [float(b.low) for b in bars],
            "close": [float(b.close) for b in bars],
            "volume": [float(b.volume) for b in bars],
        }
    )
    df["ema_9"] = df["close"].ewm(span=9, adjust=False).mean()
    df["ema_15"] = df["close"].ewm(span=15, adjust=False).mean()
    df["ema_20"] = df["close"].ewm(span=20, adjust=False).mean()
    df["ema_50"] = df["close"].ewm(span=50, adjust=False).mean()
    if len(df) >= 200:
        df["ema_200"] = df["close"].ewm(span=200, adjust=False).mean()

    prev_close = df["close"].shift(1)
    tr = pd.concat(
        [
            df["high"] - df["low"],
            (df["high"] - prev_close).abs(),
            (df["low"] - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    df["atr_14"] = tr.rolling(window=14).mean().bfill()
    df["avg_vol_20d"] = df["volume"].rolling(window=20).mean().bfill()
    df["est_turnover_20d_cr"] = (
        ((df["close"] * df["volume"]) / 1e7).rolling(window=20).mean().bfill()
    )
    return df


def _simulate_regime_for_day(
    nifty_df: Optional[pd.DataFrame],
    nifty_idx: Optional[int],
    regime_filter: bool,
    base_risk_pct: float,
    base_max_pos: int,
) -> tuple[str, float, int]:
    if not regime_filter:
        return "GREEN", base_risk_pct, base_max_pos
    if nifty_df is None or nifty_idx is None:
        return "YELLOW", round(base_risk_pct * 0.5, 4), max(1, base_max_pos // 2)

    row = nifty_df.iloc[nifty_idx]
    close = float(row["close"])
    ema_20 = float(row["ema_20"])
    ema_50 = float(row["ema_50"])
    prev5_idx = max(0, nifty_idx - 5)
    ema_50_prev5 = float(nifty_df.iloc[prev5_idx]["ema_50"])

    if close > ema_50 and ema_20 >= ema_50:
        return "GREEN", base_risk_pct, base_max_pos

    if (close > ema_50 and ema_20 < ema_50) or (
        close <= ema_50 and close >= ema_50 * 0.98 and ema_50 >= ema_50_prev5
    ):
        return "YELLOW", round(base_risk_pct * 0.5, 4), max(1, base_max_pos // 2)

    return "RED", 0.0, 0


def _compute_group_stats(
    group: list[BacktestTradeRecord],
) -> tuple[int, int, float, Optional[float], float, float]:
    cnt = len(group)
    if cnt == 0:
        return 0, 0, 0.0, None, 0.0, 0.0
    wins = sum(1 for t in group if t.net_pnl > 0)
    win_rate = _clean_float((wins / cnt) * 100.0, 2)
    net_sum = _clean_float(sum(t.net_pnl for t in group), 2)
    avg_r = _clean_float(sum(t.r_multiple for t in group) / cnt, 2)
    gross_wins = sum(t.net_pnl for t in group if t.net_pnl > 0)
    gross_losses = abs(sum(t.net_pnl for t in group if t.net_pnl < 0))
    pf: Optional[float] = (
        _clean_float(gross_wins / gross_losses, 2) if gross_losses > 0 else None
    )
    return cnt, wins, win_rate, pf, avg_r, net_sum


def run_backtest(
    db: Session,
    setup_filter: str = "ALL",
    exit_mode: str = "PARTIAL_TRAIL",
    initial_capital: float = 100000.0,
    risk_pct: float = 1.0,
    max_stop_pct: float = 8.0,
    fixed_rr: float = 2.0,
    max_open_positions: int = 6,
    include_charges: bool = True,
    regime_filter: bool = True,
) -> BacktestResult:
    """Replay historical cached daily_bars day-by-day with zero look-ahead bias."""
    clean_setup_filter = setup_filter.strip().upper() or "ALL"
    if clean_setup_filter != "ALL" and clean_setup_filter not in VALID_SETUPS:
        clean_setup_filter = "ALL"

    clean_exit_mode = (
        "FIXED_OCO"
        if exit_mode.strip().upper() == "FIXED_OCO"
        else "PARTIAL_TRAIL"
    )

    watchlist = (
        db.query(WatchlistItem)
        .filter(WatchlistItem.is_active.is_(True))
        .order_by(WatchlistItem.symbol.asc())
        .all()
    )
    stock_symbols = [f"{w.symbol}.NS" for w in watchlist]
    sym_map = {f"{w.symbol}.NS": w.symbol for w in watchlist}

    all_bars = (
        db.query(DailyBar)
        .filter(DailyBar.symbol.in_(stock_symbols + [BENCHMARK_SYMBOL]))
        .order_by(DailyBar.trade_date.asc())
        .all()
    )

    bars_by_symbol: dict[str, list[DailyBar]] = {}
    for b in all_bars:
        bars_by_symbol.setdefault(b.symbol, []).append(b)

    nifty_df: Optional[pd.DataFrame] = None
    nifty_date_idx: dict[date, int] = {}
    if BENCHMARK_SYMBOL in bars_by_symbol and len(bars_by_symbol[BENCHMARK_SYMBOL]) >= 60:
        nifty_df = _prepare_stock_df(bars_by_symbol[BENCHMARK_SYMBOL])
        nifty_date_idx = {
            d: i for i, d in enumerate(nifty_df["trade_date"].tolist())
        }

    stock_dfs: dict[str, pd.DataFrame] = {}
    stock_date_idx: dict[str, dict[date, int]] = {}
    all_stock_dates: set[date] = set()

    for db_sym, clean_sym in sym_map.items():
        s_bars = bars_by_symbol.get(db_sym, [])
        if len(s_bars) < 65:
            continue
        df = _prepare_stock_df(s_bars)
        stock_dfs[clean_sym] = df
        d_map = {d: i for i, d in enumerate(df["trade_date"].tolist())}
        stock_date_idx[clean_sym] = d_map
        all_stock_dates.update(d_map.keys())

    if nifty_df is not None and len(all_stock_dates) > 0:
        calendar_dates = sorted(d for d in nifty_date_idx if d in all_stock_dates)
    else:
        calendar_dates = sorted(all_stock_dates)

    if len(calendar_dates) <= 60 or not stock_dfs:
        empty_summary = BacktestSummary(
            total_trades=0,
            wins=0,
            losses=0,
            win_rate_pct=0.0,
            gross_pnl=0.0,
            total_charges=0.0,
            net_pnl=0.0,
            return_pct=0.0,
            initial_capital=_clean_float(initial_capital, 2),
            ending_equity=_clean_float(initial_capital, 2),
            profit_factor=None,
            avg_r=0.0,
            expectancy_r=0.0,
            max_drawdown_pct=0.0,
            avg_holding_days=0.0,
        )
        return BacktestResult(
            status="NO_DATA",
            message="Insufficient cached daily bars (need > 60 trading sessions). Sync stock bars on /screener and indices on /data.",
            start_date=None,
            end_date=None,
            trading_days_replayed=0,
            total_signals_generated=0,
            summary=empty_summary,
            by_setup=[],
            by_regime=[],
            equity_curve=[],
            trades=[],
        )

    realized_cash = float(initial_capital)
    peak_equity = float(initial_capital)
    max_drawdown_pct = 0.0
    total_signals_generated = 0

    open_positions: dict[str, _SimPosition] = {}
    pending_signals: list[_PendingSignal] = []
    closed_trades: list[BacktestTradeRecord] = []
    equity_curve: list[BacktestEquityPoint] = []

    def _close_position(
        pos: _SimPosition,
        exit_px: float,
        exit_dt: date,
        exit_idx: int,
        reason: str,
    ) -> None:
        nonlocal realized_cash
        if pos.tp1_booked and pos.partial_exit_qty > 0:
            gross = round(
                (pos.partial_exit_qty * pos.partial_exit_price)
                + (pos.remaining_qty * exit_px)
                - (pos.quantity * pos.entry_price),
                2,
            )
            chg = (
                estimate_delivery_charges(
                    buy_price=pos.entry_price,
                    sell_price=exit_px,
                    qty=pos.remaining_qty,
                    partial_exit_qty=pos.partial_exit_qty,
                    partial_exit_price=pos.partial_exit_price,
                    total_buy_qty=pos.quantity,
                ).total
                if include_charges
                else 0.0
            )
        else:
            gross = round((exit_px - pos.entry_price) * pos.quantity, 2)
            chg = (
                estimate_delivery_charges(
                    buy_price=pos.entry_price,
                    sell_price=exit_px,
                    qty=pos.quantity,
                ).total
                if include_charges
                else 0.0
            )

        net = round(gross - chg, 2)
        risk_amt = (pos.entry_price - pos.initial_stop_loss) * pos.quantity
        r_mult = round(net / risk_amt, 2) if risk_amt > 0 else 0.0
        hold_days = max(1, exit_idx - pos.entry_idx)

        realized_cash += net
        closed_trades.append(
            BacktestTradeRecord(
                symbol=pos.symbol,
                setup_type=pos.setup_type,
                regime_at_entry=pos.regime_at_entry,
                entry_date=pos.entry_date.isoformat(),
                entry_price=_clean_float(pos.entry_price, 2),
                exit_date=exit_dt.isoformat(),
                exit_price=_clean_float(exit_px, 2),
                quantity=pos.quantity,
                exit_reason=reason,
                r_multiple=_clean_float(r_mult, 2),
                gross_pnl=_clean_float(gross, 2),
                charges=_clean_float(chg, 2),
                net_pnl=_clean_float(net, 2),
                holding_days=hold_days,
            )
        )

    replay_dates = calendar_dates[60:]
    for day_idx, current_date in enumerate(replay_dates):
        regime_label, active_risk_pct, active_max_pos = _simulate_regime_for_day(
            nifty_df=nifty_df,
            nifty_idx=nifty_date_idx.get(current_date),
            regime_filter=regime_filter,
            base_risk_pct=risk_pct,
            base_max_pos=max_open_positions,
        )

        # 1. Manage existing open positions on day T
        to_close: list[tuple[str, float, str]] = []
        for sym, pos in open_positions.items():
            s_idx = stock_date_idx[sym].get(current_date)
            if s_idx is None:
                continue
            row = stock_dfs[sym].iloc[s_idx]
            bar_open = float(row["open"])
            bar_high = float(row["high"])
            bar_low = float(row["low"])
            bar_close = float(row["close"])
            ema_val = float(row["ema_9"] if pos.trail_ema == 9 else row["ema_20"])

            if pos.exit_scheduled_next_open:
                reason = "PARTIAL+TRAIL" if pos.tp1_booked else "TRAIL_EMA"
                to_close.append((sym, round(bar_open, 2), reason))
                continue

            if clean_exit_mode == "FIXED_OCO":
                if bar_low <= pos.stop_loss:
                    exit_px = round(min(bar_open, pos.stop_loss), 2)
                    to_close.append((sym, exit_px, "SL"))
                elif bar_high >= pos.target_price:
                    to_close.append((sym, round(pos.target_price, 2), "TARGET"))
            else:
                if not pos.tp1_booked:
                    if bar_low <= pos.stop_loss:
                        exit_px = round(min(bar_open, pos.stop_loss), 2)
                        to_close.append((sym, exit_px, "SL"))
                    elif bar_high >= pos.tp1_price:
                        if pos.quantity == 1:
                            to_close.append((sym, round(pos.tp1_price, 2), "TARGET"))
                        else:
                            tp1_qty = pos.quantity // 2
                            pos.tp1_booked = True
                            pos.partial_exit_qty = tp1_qty
                            pos.partial_exit_price = round(pos.tp1_price, 2)
                            pos.partial_exit_date = current_date
                            pos.remaining_qty = pos.quantity - tp1_qty
                            pos.stop_loss = max(pos.stop_loss, pos.entry_price)
                            if bar_close < ema_val:
                                pos.exit_scheduled_next_open = True
                else:
                    if bar_low <= pos.stop_loss:
                        exit_px = round(min(bar_open, pos.stop_loss), 2)
                        to_close.append((sym, exit_px, "PARTIAL+TRAIL"))
                    elif bar_close < ema_val:
                        pos.exit_scheduled_next_open = True

        for sym, exit_px, reason in to_close:
            pos = open_positions.pop(sym)
            _close_position(pos, exit_px, current_date, day_idx, reason)

        # Compute mark-to-market equity before triggering new T entries
        unrealized_mtm = 0.0
        for sym, pos in open_positions.items():
            s_idx = stock_date_idx[sym].get(current_date)
            if s_idx is not None:
                mark_px = float(stock_dfs[sym].iloc[s_idx]["close"])
            else:
                mark_px = pos.entry_price
            if pos.tp1_booked:
                unrealized_mtm += (
                    pos.partial_exit_qty * (pos.partial_exit_price - pos.entry_price)
                    + pos.remaining_qty * (mark_px - pos.entry_price)
                )
            else:
                unrealized_mtm += pos.quantity * (mark_px - pos.entry_price)
        current_equity = max(0.0, realized_cash + unrealized_mtm)

        # 2. Trigger pending signals generated on day T-1
        if active_max_pos > 0 and active_risk_pct > 0 and pending_signals:
            for sig in pending_signals:
                if len(open_positions) >= active_max_pos:
                    break
                if sig.symbol in open_positions:
                    continue
                s_idx = stock_date_idx[sig.symbol].get(current_date)
                if s_idx is None:
                    continue

                row = stock_dfs[sig.symbol].iloc[s_idx]
                bar_open = float(row["open"])
                bar_high = float(row["high"])

                # Anti-chase gap-up skip rule (> +2.5%)
                if bar_open > sig.entry_trigger * 1.025:
                    continue
                if bar_high < sig.entry_trigger:
                    continue

                fill_entry = round(max(bar_open, sig.entry_trigger), 2)
                if sig.stop_loss >= fill_entry or fill_entry <= 0:
                    continue

                actual_stop_dist = ((fill_entry - sig.stop_loss) / fill_entry) * 100.0
                if actual_stop_dist > max_stop_pct:
                    continue

                risk_per_share = fill_entry - sig.stop_loss
                max_rupee_risk = current_equity * (active_risk_pct / 100.0)
                qty_by_risk = math.floor(max_rupee_risk / risk_per_share)
                qty_by_cap = math.floor((current_equity * 0.25) / fill_entry)
                qty = min(qty_by_risk, qty_by_cap)
                if qty <= 0:
                    continue

                target_px = round(fill_entry + fixed_rr * risk_per_share, 2)
                tp1_px = round(fill_entry + 2.0 * risk_per_share, 2)
                trail_ema = 9 if sig.setup_type == "GAP_UP_PULLBACK" else 20

                open_positions[sig.symbol] = _SimPosition(
                    symbol=sig.symbol,
                    setup_type=sig.setup_type,
                    regime_at_entry=regime_label,
                    entry_date=current_date,
                    entry_idx=day_idx,
                    entry_price=fill_entry,
                    initial_stop_loss=round(sig.stop_loss, 2),
                    stop_loss=round(sig.stop_loss, 2),
                    target_price=target_px,
                    tp1_price=tp1_px,
                    quantity=qty,
                    remaining_qty=qty,
                    trail_ema=trail_ema,
                )

        # 3. Scan day T close for new signals (for day T+1), except on final bar
        pending_signals = []
        if day_idx < len(replay_dates) - 1 and active_max_pos > 0:
            new_sigs: list[_PendingSignal] = []
            for sym, df in stock_dfs.items():
                if sym in open_positions:
                    continue
                s_idx = stock_date_idx[sym].get(current_date)
                if s_idx is None or s_idx + 1 < 60:
                    continue

                sub_df = df.iloc[: s_idx + 1]
                latest = sub_df.iloc[-1]
                close = float(latest["close"])
                ema_50 = float(latest["ema_50"])
                est_turnover_cr = float(latest["est_turnover_20d_cr"])
                if close < 100.0 or close <= ema_50 or est_turnover_cr < 10.0:
                    continue

                atr_14 = float(latest["atr_14"])
                if math.isnan(atr_14) or atr_14 <= 0:
                    continue

                matched: list[tuple[str, float, float]] = []
                if clean_setup_filter in ("ALL", "VCP"):
                    res_vcp = detect_vcp(sub_df, close, atr_14)
                    if res_vcp is not None:
                        matched.append(("VCP", res_vcp[0], res_vcp[1]))

                if clean_setup_filter in ("ALL", "GAP_UP_PULLBACK"):
                    res_gap = detect_gap_up_pullback(sub_df, close, atr_14)
                    if res_gap is not None:
                        matched.append(("GAP_UP_PULLBACK", res_gap[0], res_gap[1]))

                if clean_setup_filter in ("ALL", "BASE_BREAKOUT"):
                    res_base = _detect_base_breakout(sub_df, close, atr_14)
                    if res_base is not None:
                        matched.append(("BASE_BREAKOUT", res_base[0], res_base[1]))

                if clean_setup_filter in ("ALL", "EMA20_PULLBACK"):
                    res_ema = _detect_ema20_pullback(sub_df, close, atr_14)
                    if res_ema is not None:
                        matched.append(("EMA20_PULLBACK", res_ema[0], res_ema[1]))

                if not matched:
                    continue

                primary_setup, entry_trig, stop_px = matched[0]
                if entry_trig <= 0 or stop_px >= entry_trig:
                    continue
                stop_dist = ((entry_trig - stop_px) / entry_trig) * 100.0
                if stop_dist > max_stop_pct:
                    continue

                new_sigs.append(
                    _PendingSignal(
                        symbol=sym,
                        setup_type=primary_setup,
                        setup_count=len(matched),
                        entry_trigger=entry_trig,
                        stop_loss=stop_px,
                        stop_dist_pct=round(stop_dist, 2),
                    )
                )

            new_sigs.sort(key=lambda s: (-s.setup_count, s.stop_dist_pct, s.symbol))
            pending_signals = new_sigs
            total_signals_generated += len(new_sigs)

        # Daily MTM equity snapshot
        day_unrealized = 0.0
        for sym, pos in open_positions.items():
            s_idx = stock_date_idx[sym].get(current_date)
            if s_idx is not None:
                mark_px = float(stock_dfs[sym].iloc[s_idx]["close"])
            else:
                mark_px = pos.entry_price
            if pos.tp1_booked:
                day_unrealized += (
                    pos.partial_exit_qty * (pos.partial_exit_price - pos.entry_price)
                    + pos.remaining_qty * (mark_px - pos.entry_price)
                )
            else:
                day_unrealized += pos.quantity * (mark_px - pos.entry_price)

        eq_end = realized_cash + day_unrealized
        if eq_end > peak_equity:
            peak_equity = eq_end
        if peak_equity > 0:
            dd_pct = ((eq_end - peak_equity) / peak_equity) * 100.0
            if dd_pct < max_drawdown_pct:
                max_drawdown_pct = dd_pct

        equity_curve.append(
            BacktestEquityPoint(
                date=current_date.isoformat(),
                equity=_clean_float(eq_end, 2),
            )
        )

    # Close out any still-open positions at final cached bar as MARK_TO_MARKET
    final_date = replay_dates[-1]
    final_day_idx = len(replay_dates) - 1
    for sym in list(open_positions.keys()):
        pos = open_positions.pop(sym)
        df = stock_dfs[sym]
        s_idx = stock_date_idx[sym].get(final_date)
        final_px = float(df.iloc[s_idx]["close"]) if s_idx is not None else float(df.iloc[-1]["close"])
        _close_position(pos, round(final_px, 2), final_date, final_day_idx, "MARK_TO_MARKET")

    if equity_curve:
        equity_curve[-1] = BacktestEquityPoint(
            date=equity_curve[-1].date,
            equity=_clean_float(realized_cash, 2),
        )
        if realized_cash > peak_equity:
            peak_equity = realized_cash
        if peak_equity > 0:
            dd_final = ((realized_cash - peak_equity) / peak_equity) * 100.0
            if dd_final < max_drawdown_pct:
                max_drawdown_pct = dd_final

    total_trades = len(closed_trades)
    wins_list = [t for t in closed_trades if t.net_pnl > 0]
    losses_list = [t for t in closed_trades if t.net_pnl <= 0]
    wins = len(wins_list)
    losses = len(losses_list)
    win_rate_pct = _clean_float((wins / total_trades) * 100.0, 2) if total_trades > 0 else 0.0

    gross_pnl = _clean_float(sum(t.gross_pnl for t in closed_trades), 2)
    total_charges = _clean_float(sum(t.charges for t in closed_trades), 2)
    net_pnl = _clean_float(gross_pnl - total_charges, 2)
    ending_equity = _clean_float(initial_capital + net_pnl, 2)
    return_pct = (
        _clean_float((net_pnl / initial_capital) * 100.0, 2)
        if initial_capital > 0
        else 0.0
    )

    gross_wins_amt = sum(t.net_pnl for t in wins_list)
    gross_losses_amt = abs(sum(t.net_pnl for t in closed_trades if t.net_pnl < 0))
    profit_factor: Optional[float] = (
        _clean_float(gross_wins_amt / gross_losses_amt, 2)
        if gross_losses_amt > 0
        else None
    )

    avg_r = (
        _clean_float(sum(t.r_multiple for t in closed_trades) / total_trades, 2)
        if total_trades > 0
        else 0.0
    )
    avg_win_r = (
        sum(t.r_multiple for t in wins_list) / len(wins_list) if wins_list else 0.0
    )
    avg_loss_r = (
        sum(t.r_multiple for t in losses_list) / len(losses_list) if losses_list else 0.0
    )
    win_prob = (wins / total_trades) if total_trades > 0 else 0.0
    expectancy_r = (
        _clean_float((win_prob * avg_win_r) + ((1.0 - win_prob) * avg_loss_r), 2)
        if total_trades > 0
        else 0.0
    )
    avg_holding_days = (
        _clean_float(sum(t.holding_days for t in closed_trades) / total_trades, 1)
        if total_trades > 0
        else 0.0
    )

    summary = BacktestSummary(
        total_trades=total_trades,
        wins=wins,
        losses=losses,
        win_rate_pct=win_rate_pct,
        gross_pnl=gross_pnl,
        total_charges=total_charges,
        net_pnl=net_pnl,
        return_pct=return_pct,
        initial_capital=_clean_float(initial_capital, 2),
        ending_equity=ending_equity,
        profit_factor=profit_factor,
        avg_r=avg_r,
        expectancy_r=expectancy_r,
        max_drawdown_pct=_clean_float(max_drawdown_pct, 2),
        avg_holding_days=avg_holding_days,
    )

    setup_order = ("BASE_BREAKOUT", "EMA20_PULLBACK", "VCP", "GAP_UP_PULLBACK")
    by_setup: list[BacktestSetupBreakdown] = []
    for st in setup_order:
        grp = [t for t in closed_trades if t.setup_type == st]
        cnt, w_cnt, wr, pf, ar, npnl = _compute_group_stats(grp)
        by_setup.append(
            BacktestSetupBreakdown(
                setup_type=st,
                count=cnt,
                wins=w_cnt,
                win_rate_pct=wr,
                profit_factor=pf,
                avg_r=ar,
                net_pnl=npnl,
            )
        )

    by_regime: list[BacktestRegimeBreakdown] = []
    for reg in ("GREEN", "YELLOW"):
        grp = [t for t in closed_trades if t.regime_at_entry == reg]
        cnt, w_cnt, wr, pf, ar, npnl = _compute_group_stats(grp)
        by_regime.append(
            BacktestRegimeBreakdown(
                regime=reg,
                count=cnt,
                wins=w_cnt,
                win_rate_pct=wr,
                profit_factor=pf,
                avg_r=ar,
                net_pnl=npnl,
            )
        )

    trades_out = sorted(
        closed_trades,
        key=lambda t: (t.exit_date, t.entry_date, t.symbol),
        reverse=True,
    )[:150]

    return BacktestResult(
        status="OK",
        message=(
            f"Replayed {len(replay_dates)} trading days across {len(stock_dfs)} stocks "
            f"({replay_dates[0].isoformat()} to {replay_dates[-1].isoformat()}). "
            f"Open end-of-period positions closed as MARK_TO_MARKET."
        ),
        start_date=replay_dates[0].isoformat(),
        end_date=replay_dates[-1].isoformat(),
        trading_days_replayed=len(replay_dates),
        total_signals_generated=total_signals_generated,
        summary=summary,
        by_setup=by_setup,
        by_regime=by_regime,
        equity_curve=equity_curve,
        trades=trades_out,
    )


def _pf_sort_val(row: BacktestSetupBreakdown) -> float:
    if row.count == 0:
        return -1.0
    if row.profit_factor is None:
        return float("inf") if row.net_pnl > 0 else 0.0
    return float(row.profit_factor)


def _serialize_profile_row(row: BacktestProfile) -> dict:
    return {
        "id": row.id,
        "generated_at": row.generated_at,
        "window_bars_note": row.window_bars_note,
        "regime_filter": row.regime_filter,
        "include_charges": row.include_charges,
        "fixed_oco": json.loads(row.fixed_oco_json),
        "partial_trail": json.loads(row.partial_trail_json),
        "recommended_rules": json.loads(row.recommended_rules_json),
    }


def calibrate_auto_plan_profile(
    db: Session,
    min_trades: int = 10,
    initial_capital: float = 100000.0,
    risk_pct: float = 1.0,
    max_stop_pct: float = 8.0,
    fixed_rr: float = 2.0,
    max_open_positions: int = 6,
    include_charges: bool = True,
    regime_filter: bool = True,
) -> dict:
    """Run both exit modes over 1Y cached data and persist calibrated setup rules."""
    fixed_res = run_backtest(
        db=db,
        setup_filter="ALL",
        exit_mode="FIXED_OCO",
        initial_capital=initial_capital,
        risk_pct=risk_pct,
        max_stop_pct=max_stop_pct,
        fixed_rr=fixed_rr,
        max_open_positions=max_open_positions,
        include_charges=include_charges,
        regime_filter=regime_filter,
    )
    partial_res = run_backtest(
        db=db,
        setup_filter="ALL",
        exit_mode="PARTIAL_TRAIL",
        initial_capital=initial_capital,
        risk_pct=risk_pct,
        max_stop_pct=max_stop_pct,
        fixed_rr=fixed_rr,
        max_open_positions=max_open_positions,
        include_charges=include_charges,
        regime_filter=regime_filter,
    )

    fixed_map = {r.setup_type: r for r in fixed_res.by_setup}
    partial_map = {r.setup_type: r for r in partial_res.by_setup}

    recommended_rules: dict[str, dict] = {}
    for setup_name in ("BASE_BREAKOUT", "EMA20_PULLBACK", "VCP", "GAP_UP_PULLBACK"):
        f_row = fixed_map.get(
            setup_name,
            BacktestSetupBreakdown(setup_name, 0, 0, 0.0, None, 0.0, 0.0),
        )
        p_row = partial_map.get(
            setup_name,
            BacktestSetupBreakdown(setup_name, 0, 0, 0.0, None, 0.0, 0.0),
        )

        if p_row.count == 0 and f_row.count == 0:
            best_mode = "PARTIAL_TRAIL"
            best_row = p_row
        elif f_row.count > 0 and p_row.count == 0:
            best_mode = "FIXED_OCO"
            best_row = f_row
        elif p_row.count > 0 and f_row.count == 0:
            best_mode = "PARTIAL_TRAIL"
            best_row = p_row
        elif p_row.avg_r > f_row.avg_r:
            best_mode = "PARTIAL_TRAIL"
            best_row = p_row
        elif f_row.avg_r > p_row.avg_r:
            best_mode = "FIXED_OCO"
            best_row = f_row
        else:
            if _pf_sort_val(f_row) > _pf_sort_val(p_row):
                best_mode = "FIXED_OCO"
                best_row = f_row
            else:
                best_mode = "PARTIAL_TRAIL"
                best_row = p_row

        if best_row.count < min_trades:
            status = "LOW_SAMPLE"
        elif best_row.avg_r < 0 or (
            best_row.profit_factor is not None and best_row.profit_factor < 1.0
        ):
            status = "BLOCK"
        else:
            status = "ALLOW"

        recommended_rules[setup_name] = {
            "status": status,
            "best_exit_mode": best_mode,
            "expectancy_r": _clean_float(best_row.avg_r, 2),
            "profit_factor": best_row.profit_factor,
            "total_trades": int(best_row.count),
            "win_rate_pct": _clean_float(best_row.win_rate_pct, 2),
            "net_pnl": _clean_float(best_row.net_pnl, 2),
        }

    fixed_payload = {
        "summary": asdict(fixed_res.summary),
        "by_setup": [asdict(x) for x in fixed_res.by_setup],
    }
    partial_payload = {
        "summary": asdict(partial_res.summary),
        "by_setup": [asdict(x) for x in partial_res.by_setup],
    }

    note = (
        f"1Y local daily_bars ({partial_res.start_date} to {partial_res.end_date}, "
        f"{partial_res.trading_days_replayed}d, min_trades={min_trades})"
        if partial_res.start_date and partial_res.end_date
        else f"1Y local daily_bars (no replay data, min_trades={min_trades})"
    )

    row = BacktestProfile(
        generated_at=datetime.now(timezone.utc).isoformat(),
        window_bars_note=note[:120],
        regime_filter=regime_filter,
        include_charges=include_charges,
        fixed_oco_json=json.dumps(fixed_payload, allow_nan=False),
        partial_trail_json=json.dumps(partial_payload, allow_nan=False),
        recommended_rules_json=json.dumps(recommended_rules, allow_nan=False),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_profile_row(row)


def get_latest_backtest_profile(db: Session) -> Optional[dict]:
    """Return the most recently saved BacktestProfile parsed as dict, or None."""
    row = db.query(BacktestProfile).order_by(BacktestProfile.id.desc()).first()
    if row is None:
        return None
    return _serialize_profile_row(row)
