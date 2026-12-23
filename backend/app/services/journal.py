import csv
from dataclasses import dataclass
from datetime import date, timedelta
import io
from typing import Optional

import pandas as pd
from sqlalchemy.orm import Session

from app.models import AppSettings, DailyBar, Trade, TradeStatus


@dataclass
class ChargesBreakdown:
    buy_value: float
    sell_value: float
    total_turnover: float
    brokerage: float
    stt: float
    exchange_txn_charge: float
    sebi_fee: float
    stamp_duty: float
    gst: float
    dp_charge: float
    total: float


@dataclass
class OpenTradeEnriched:
    id: int
    symbol: str
    sector: str
    setup_type: str
    secondary_setups: Optional[str]
    entry_price: float
    initial_stop_loss: float
    stop_loss: float
    target_price: float
    quantity: int
    entry_date: date
    notes: Optional[str]
    exit_mode: str
    partial_exit_qty: Optional[int]
    partial_exit_price: Optional[float]
    partial_exit_date: Optional[str]
    remaining_qty: int
    trail_ema: int
    trail_ema_value: Optional[float]
    latest_close: Optional[float]
    trail_alert: bool
    current_price: float
    price_as_of: Optional[date]
    price_source: str  # CACHED_BAR | ENTRY_FALLBACK
    unrealized_pnl: float
    unrealized_r: float
    trading_days_held: int
    management_signal: str  # HOLD | MOVE_TO_BREAKEVEN | TRAIL_2R | TIME_STOP_WARN
    breakeven_price: float


@dataclass
class SetupBreakdownItem:
    setup_type: str
    count: int
    wins: int
    win_rate_pct: float
    net_pnl: float
    avg_r: float


@dataclass
class EquityCurvePoint:
    exit_date: str
    symbol: str
    trade_net_pnl: float
    cumulative_net_pnl: float


@dataclass
class JournalSummaryResult:
    month: str
    portfolio_capital: float
    monthly_breaker_pct: float
    month_net_pnl: float
    monthly_drawdown_pct: float
    breaker_triggered: bool
    breaker_limit_rupees: float
    total_trades: int
    wins: int
    losses: int
    win_rate_pct: float
    total_gross_pnl: float
    total_charges: float
    total_net_pnl: float
    avg_r: float
    avg_win_r: float
    avg_loss_r: float
    expectancy_r: float
    profit_factor: Optional[float]
    trades_to_review_milestone: int
    setup_breakdown: list[SetupBreakdownItem]
    equity_curve: list[EquityCurvePoint]


def estimate_delivery_charges(
    buy_price: float,
    sell_price: float,
    qty: int,
    partial_exit_qty: Optional[int] = None,
    partial_exit_price: Optional[float] = None,
    total_buy_qty: Optional[int] = None,
) -> ChargesBreakdown:
    """Estimate Indian NSE cash equity delivery charges (Zerodha-style zero brokerage)."""
    has_partial = (
        partial_exit_qty is not None
        and partial_exit_qty > 0
        and partial_exit_price is not None
        and partial_exit_price > 0
    )

    if buy_price <= 0 or sell_price <= 0 or (qty <= 0 and not has_partial):
        return ChargesBreakdown(
            buy_value=0.0,
            sell_value=0.0,
            total_turnover=0.0,
            brokerage=0.0,
            stt=0.0,
            exchange_txn_charge=0.0,
            sebi_fee=0.0,
            stamp_duty=0.0,
            gst=0.0,
            dp_charge=0.0,
            total=0.0,
        )

    if has_partial:
        assert partial_exit_qty is not None and partial_exit_price is not None
        buy_qty = (
            total_buy_qty
            if total_buy_qty is not None and total_buy_qty > 0
            else (partial_exit_qty + qty)
        )
        buy_value = round(buy_price * buy_qty, 2)
        sell1_value = round(partial_exit_price * partial_exit_qty, 2)
        sell2_value = round(sell_price * qty, 2)
        sell_value = round(sell1_value + sell2_value, 2)
        total_turnover = round(buy_value + sell_value, 2)

        brokerage = 0.0
        stt = float(
            round(buy_value * 0.001)
            + round(sell1_value * 0.001)
            + round(sell2_value * 0.001)
        )
        exchange_txn_charge = round(total_turnover * 0.0000297, 2)
        sebi_fee = round(total_turnover * 0.000001, 2)
        stamp_duty = float(round(buy_value * 0.00015))
        gst = round((exchange_txn_charge + sebi_fee) * 0.18, 2)
        dp_legs = (1 if partial_exit_qty > 0 else 0) + (1 if qty > 0 else 0)
        dp_charge = round(15.34 * max(1, dp_legs), 2)
    else:
        buy_value = round(buy_price * qty, 2)
        sell_value = round(sell_price * qty, 2)
        total_turnover = round(buy_value + sell_value, 2)

        brokerage = 0.0
        stt = float(round(buy_value * 0.001 + sell_value * 0.001))
        exchange_txn_charge = round(total_turnover * 0.0000297, 2)
        sebi_fee = round(total_turnover * 0.000001, 2)
        stamp_duty = float(round(buy_value * 0.00015))
        gst = round((exchange_txn_charge + sebi_fee) * 0.18, 2)
        dp_charge = 15.34

    total = round(
        brokerage + stt + exchange_txn_charge + sebi_fee + stamp_duty + gst + dp_charge,
        2,
    )

    return ChargesBreakdown(
        buy_value=buy_value,
        sell_value=sell_value,
        total_turnover=total_turnover,
        brokerage=brokerage,
        stt=stt,
        exchange_txn_charge=exchange_txn_charge,
        sebi_fee=sebi_fee,
        stamp_duty=stamp_duty,
        gst=gst,
        dp_charge=dp_charge,
        total=total,
    )


def _count_weekdays_held(entry_date: date, today: Optional[date] = None) -> int:
    end = today or date.today()
    if end <= entry_date:
        return 0
    days = 0
    cursor = entry_date + timedelta(days=1)
    while cursor <= end:
        if cursor.weekday() < 5:
            days += 1
        cursor += timedelta(days=1)
    return days


def _latest_cached_price_and_ema(
    db: Session, symbol: str, trail_ema: int
) -> tuple[Optional[float], Optional[date], Optional[float]]:
    bars = (
        db.query(DailyBar)
        .filter(DailyBar.symbol.in_([f"{symbol}.NS", symbol]))
        .order_by(DailyBar.trade_date.asc())
        .all()
    )
    if not bars:
        return None, None, None
    span = 9 if trail_ema == 9 else 20
    closes = pd.Series([float(b.close) for b in bars], dtype=float)
    ema_val = round(float(closes.ewm(span=span, adjust=False).mean().iloc[-1]), 2)
    return round(float(bars[-1].close), 2), bars[-1].trade_date, ema_val


def get_open_trades_with_metrics(db: Session) -> list[OpenTradeEnriched]:
    """Enrich all OPEN trades with cached close, R-multiple, trail EMA, and management signals."""
    open_trades = (
        db.query(Trade)
        .filter(Trade.status == TradeStatus.OPEN)
        .order_by(Trade.entry_date.desc(), Trade.id.desc())
        .all()
    )

    enriched: list[OpenTradeEnriched] = []
    for trade in open_trades:
        initial_sl = (
            float(trade.initial_stop_loss)
            if trade.initial_stop_loss is not None
            else float(trade.stop_loss)
        )
        initial_risk = float(trade.entry_price) - initial_sl
        eff_trail_ema = int(
            trade.trail_ema or (9 if trade.setup_type == "GAP_UP_PULLBACK" else 20)
        )
        eff_exit_mode = trade.exit_mode or "FIXED_OCO"
        eff_rem_qty = (
            int(trade.remaining_qty)
            if trade.remaining_qty is not None
            else trade.quantity
        )

        cached_close, cached_date, ema_val = _latest_cached_price_and_ema(
            db, trade.symbol, eff_trail_ema
        )
        if cached_close is not None:
            current_price = cached_close
            price_source = "CACHED_BAR"
        else:
            current_price = float(trade.entry_price)
            price_source = "ENTRY_FALLBACK"

        trail_alert = bool(
            cached_close is not None
            and ema_val is not None
            and cached_close < ema_val
        )

        unrealized_pnl = round(
            (current_price - float(trade.entry_price)) * eff_rem_qty, 2
        )
        unrealized_r = (
            round((current_price - float(trade.entry_price)) / initial_risk, 2)
            if initial_risk > 0
            else 0.0
        )
        trading_days_held = _count_weekdays_held(trade.entry_date)

        if unrealized_r >= 2.0:
            signal = "TRAIL_2R"
        elif unrealized_r >= 1.0 and float(trade.stop_loss) < float(trade.entry_price):
            signal = "MOVE_TO_BREAKEVEN"
        elif trading_days_held >= 10 and -0.5 < unrealized_r < 1.0:
            signal = "TIME_STOP_WARN"
        else:
            signal = "HOLD"

        breakeven_price = round(float(trade.entry_price) * 1.0025, 2)

        enriched.append(
            OpenTradeEnriched(
                id=trade.id,
                symbol=trade.symbol,
                sector=trade.sector,
                setup_type=trade.setup_type,
                secondary_setups=trade.secondary_setups,
                entry_price=round(float(trade.entry_price), 2),
                initial_stop_loss=round(initial_sl, 2),
                stop_loss=round(float(trade.stop_loss), 2),
                target_price=round(float(trade.target_price), 2),
                quantity=trade.quantity,
                entry_date=trade.entry_date,
                notes=trade.notes,
                exit_mode=eff_exit_mode,
                partial_exit_qty=trade.partial_exit_qty,
                partial_exit_price=(
                    round(float(trade.partial_exit_price), 2)
                    if trade.partial_exit_price is not None
                    else None
                ),
                partial_exit_date=trade.partial_exit_date,
                remaining_qty=eff_rem_qty,
                trail_ema=eff_trail_ema,
                trail_ema_value=ema_val,
                latest_close=cached_close,
                trail_alert=trail_alert,
                current_price=round(current_price, 2),
                price_as_of=cached_date,
                price_source=price_source,
                unrealized_pnl=unrealized_pnl,
                unrealized_r=unrealized_r,
                trading_days_held=trading_days_held,
                management_signal=signal,
                breakeven_price=breakeven_price,
            )
        )

    return enriched


def trail_open_trade_stop(
    db: Session, trade_id: int, new_stop_loss: float
) -> Trade:
    """Raise an OPEN trade's stop-loss upward; reject any attempt to widen downward."""
    trade = db.query(Trade).filter(Trade.id == trade_id).first()
    if not trade:
        raise LookupError(f"Trade #{trade_id} not found.")
    if trade.status != TradeStatus.OPEN:
        raise ValueError(f"Trade #{trade_id} is {trade.status.value}, not OPEN.")
    if new_stop_loss <= 0:
        raise ValueError("Stop-loss must be positive.")
    if new_stop_loss < float(trade.stop_loss):
        raise ValueError("Rulebook violation: never widen a stop-loss downward.")

    if trade.initial_stop_loss is None:
        trade.initial_stop_loss = float(trade.stop_loss)

    rounded = round(new_stop_loss, 2)
    trade.stop_loss = rounded
    trade.trailing_stop = rounded
    db.commit()
    db.refresh(trade)
    return trade


def record_partial_exit(
    db: Session,
    trade_id: int,
    partial_exit_qty: int,
    partial_exit_price: float,
    partial_exit_date: str,
) -> Trade:
    """Book a partial exit on an OPEN trade and auto-raise stop-loss to breakeven."""
    trade = db.query(Trade).filter(Trade.id == trade_id).first()
    if not trade:
        raise LookupError(f"Trade #{trade_id} not found.")
    if trade.status != TradeStatus.OPEN:
        raise ValueError(f"Trade #{trade_id} is {trade.status.value}, not OPEN.")
    if trade.partial_exit_qty is not None:
        raise ValueError("A partial exit has already been recorded for this trade.")
    if partial_exit_price <= 0:
        raise ValueError("Partial exit price must be positive.")
    if partial_exit_qty <= 0:
        raise ValueError("Partial exit quantity must be at least 1.")
    if partial_exit_qty >= trade.quantity:
        raise ValueError(
            "Partial exit quantity must be less than total quantity; use Close Trade to exit all shares."
        )

    try:
        parsed_date = date.fromisoformat(partial_exit_date.strip())
    except ValueError as exc:
        raise ValueError("Partial exit date must be YYYY-MM-DD.") from exc

    if trade.initial_stop_loss is None:
        trade.initial_stop_loss = float(trade.stop_loss)

    trade.partial_exit_qty = partial_exit_qty
    trade.partial_exit_price = round(float(partial_exit_price), 2)
    trade.partial_exit_date = parsed_date.isoformat()
    trade.remaining_qty = trade.quantity - partial_exit_qty

    new_sl = round(max(float(trade.stop_loss), float(trade.entry_price)), 2)
    trade.stop_loss = new_sl
    trade.trailing_stop = new_sl

    db.commit()
    db.refresh(trade)
    return trade


def close_open_trade(
    db: Session,
    trade_id: int,
    exit_price: float,
    exit_date: Optional[date] = None,
    exit_reason: str = "MANUAL",
    charges: Optional[float] = None,
    notes: Optional[str] = None,
) -> Trade:
    """Close an OPEN trade, compute gross/net P&L (including any partial leg) and R-multiple, and persist."""
    trade = db.query(Trade).filter(Trade.id == trade_id).first()
    if not trade:
        raise LookupError(f"Trade #{trade_id} not found.")
    if trade.status != TradeStatus.OPEN:
        raise ValueError(f"Trade #{trade_id} is already {trade.status.value}.")
    if exit_price <= 0:
        raise ValueError("Exit price must be positive.")

    if trade.initial_stop_loss is None:
        trade.initial_stop_loss = float(trade.stop_loss)

    has_partial = (
        trade.partial_exit_qty is not None
        and trade.partial_exit_qty > 0
        and trade.partial_exit_price is not None
    )

    if has_partial:
        assert trade.partial_exit_qty is not None and trade.partial_exit_price is not None
        rem_qty = (
            trade.remaining_qty
            if trade.remaining_qty is not None
            else (trade.quantity - trade.partial_exit_qty)
        )
        trade.remaining_qty = rem_qty
        effective_charges = (
            round(float(charges), 2)
            if charges is not None
            else estimate_delivery_charges(
                buy_price=float(trade.entry_price),
                sell_price=exit_price,
                qty=rem_qty,
                partial_exit_qty=trade.partial_exit_qty,
                partial_exit_price=float(trade.partial_exit_price),
                total_buy_qty=trade.quantity,
            ).total
        )
        gross_pnl = round(
            (trade.partial_exit_qty * float(trade.partial_exit_price))
            + (rem_qty * exit_price)
            - (trade.quantity * float(trade.entry_price)),
            2,
        )
    else:
        trade.remaining_qty = trade.quantity
        effective_charges = (
            round(float(charges), 2)
            if charges is not None
            else estimate_delivery_charges(
                float(trade.entry_price), exit_price, trade.quantity
            ).total
        )
        gross_pnl = round((exit_price - float(trade.entry_price)) * trade.quantity, 2)

    net_pnl = round(gross_pnl - effective_charges, 2)
    risk_amount = (float(trade.entry_price) - float(trade.initial_stop_loss)) * trade.quantity
    r_multiple = round(net_pnl / risk_amount, 2) if risk_amount > 0 else 0.0

    clean_reason = exit_reason.strip().upper() or "MANUAL"
    if clean_reason not in ("TARGET", "STOP_LOSS", "TRAILING_SL", "TIME_STOP", "MANUAL"):
        clean_reason = "MANUAL"

    trade.exit_price = round(exit_price, 2)
    trade.exit_date = exit_date or date.today()
    trade.exit_reason = clean_reason
    trade.charges = effective_charges
    trade.gross_pnl = gross_pnl
    trade.net_pnl = net_pnl
    trade.r_multiple = r_multiple
    if notes is not None:
        trade.notes = notes.strip() or None
    trade.status = TradeStatus.CLOSED

    db.commit()
    db.refresh(trade)
    return trade


def get_journal_summary(
    db: Session, month: Optional[str] = None
) -> JournalSummaryResult:
    """Compute monthly drawdown breaker state and closed-trade expectancy analytics."""
    target_month = (month or date.today().strftime("%Y-%m")).strip()

    settings_row = db.query(AppSettings).order_by(AppSettings.id.asc()).first()
    portfolio_capital = settings_row.portfolio_capital if settings_row else 200000.0
    monthly_breaker_pct = settings_row.monthly_breaker_pct if settings_row else 5.0

    closed_trades = (
        db.query(Trade)
        .filter(Trade.status == TradeStatus.CLOSED)
        .order_by(Trade.exit_date.asc(), Trade.id.asc())
        .all()
    )

    month_trades = [
        t
        for t in closed_trades
        if t.exit_date is not None and t.exit_date.strftime("%Y-%m") == target_month
    ]
    month_net_pnl = round(sum(float(t.net_pnl or 0.0) for t in month_trades), 2)
    monthly_drawdown_pct = (
        round(min(0.0, (month_net_pnl / portfolio_capital) * 100.0), 2)
        if portfolio_capital > 0
        else 0.0
    )
    breaker_triggered = bool(
        month_net_pnl < 0 and abs(monthly_drawdown_pct) >= monthly_breaker_pct
    )
    breaker_limit_rupees = round(portfolio_capital * (monthly_breaker_pct / 100.0), 2)

    total_trades = len(closed_trades)
    wins_list = [t for t in closed_trades if (t.net_pnl or 0.0) > 0]
    losses_list = [t for t in closed_trades if (t.net_pnl or 0.0) <= 0]
    wins = len(wins_list)
    losses = len(losses_list)
    win_rate_pct = round((wins / total_trades) * 100.0, 2) if total_trades > 0 else 0.0

    total_gross_pnl = round(sum(float(t.gross_pnl or 0.0) for t in closed_trades), 2)
    total_charges = round(sum(float(t.charges or 0.0) for t in closed_trades), 2)
    total_net_pnl = round(sum(float(t.net_pnl or 0.0) for t in closed_trades), 2)

    all_rs = [float(t.r_multiple or 0.0) for t in closed_trades]
    win_rs = [float(t.r_multiple or 0.0) for t in wins_list]
    loss_rs = [float(t.r_multiple or 0.0) for t in losses_list]

    avg_r = round(sum(all_rs) / total_trades, 2) if total_trades > 0 else 0.0
    avg_win_r = round(sum(win_rs) / len(win_rs), 2) if win_rs else 0.0
    avg_loss_r = round(sum(loss_rs) / len(loss_rs), 2) if loss_rs else 0.0
    win_prob = (wins / total_trades) if total_trades > 0 else 0.0
    expectancy_r = (
        round((win_prob * avg_win_r) + ((1.0 - win_prob) * avg_loss_r), 2)
        if total_trades > 0
        else 0.0
    )

    gross_wins_amt = sum(float(t.net_pnl or 0.0) for t in wins_list)
    gross_losses_amt = abs(sum(float(t.net_pnl or 0.0) for t in closed_trades if (t.net_pnl or 0.0) < 0))
    profit_factor: Optional[float] = (
        round(gross_wins_amt / gross_losses_amt, 2) if gross_losses_amt > 0 else None
    )

    # Setup Breakdown
    grouped: dict[str, list[Trade]] = {
        "VCP": [],
        "GAP_UP_PULLBACK": [],
        "BASE_BREAKOUT": [],
        "EMA20_PULLBACK": [],
        "MANUAL": [],
    }
    for t in closed_trades:
        key = t.setup_type if t.setup_type in grouped else "MANUAL"
        grouped[key].append(t)

    setup_breakdown: list[SetupBreakdownItem] = []
    for setup_name, group in grouped.items():
        cnt = len(group)
        grp_wins = sum(1 for t in group if (t.net_pnl or 0.0) > 0)
        grp_net = round(sum(float(t.net_pnl or 0.0) for t in group), 2)
        grp_avg_r = (
            round(sum(float(t.r_multiple or 0.0) for t in group) / cnt, 2)
            if cnt > 0
            else 0.0
        )
        grp_wr = round((grp_wins / cnt) * 100.0, 2) if cnt > 0 else 0.0
        setup_breakdown.append(
            SetupBreakdownItem(
                setup_type=setup_name,
                count=cnt,
                wins=grp_wins,
                win_rate_pct=grp_wr,
                net_pnl=grp_net,
                avg_r=grp_avg_r,
            )
        )

    # Equity Curve
    equity_curve: list[EquityCurvePoint] = []
    running = 0.0
    for t in closed_trades:
        t_net = round(float(t.net_pnl or 0.0), 2)
        running = round(running + t_net, 2)
        equity_curve.append(
            EquityCurvePoint(
                exit_date=t.exit_date.isoformat() if t.exit_date else t.entry_date.isoformat(),
                symbol=t.symbol,
                trade_net_pnl=t_net,
                cumulative_net_pnl=running,
            )
        )

    return JournalSummaryResult(
        month=target_month,
        portfolio_capital=round(portfolio_capital, 2),
        monthly_breaker_pct=round(monthly_breaker_pct, 2),
        month_net_pnl=month_net_pnl,
        monthly_drawdown_pct=monthly_drawdown_pct,
        breaker_triggered=breaker_triggered,
        breaker_limit_rupees=breaker_limit_rupees,
        total_trades=total_trades,
        wins=wins,
        losses=losses,
        win_rate_pct=win_rate_pct,
        total_gross_pnl=total_gross_pnl,
        total_charges=total_charges,
        total_net_pnl=total_net_pnl,
        avg_r=avg_r,
        avg_win_r=avg_win_r,
        avg_loss_r=avg_loss_r,
        expectancy_r=expectancy_r,
        profit_factor=profit_factor,
        trades_to_review_milestone=max(0, 20 - total_trades),
        setup_breakdown=setup_breakdown,
        equity_curve=equity_curve,
    )


def build_closed_trades_csv(db: Session) -> str:
    """Serialize all closed trades to CSV."""
    closed_trades = (
        db.query(Trade)
        .filter(Trade.status == TradeStatus.CLOSED)
        .order_by(Trade.exit_date.desc(), Trade.id.desc())
        .all()
    )

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "entry_date",
            "exit_date",
            "symbol",
            "sector",
            "setup_type",
            "entry_price",
            "initial_stop_loss",
            "exit_price",
            "quantity",
            "gross_pnl",
            "charges",
            "net_pnl",
            "r_multiple",
            "exit_reason",
            "notes",
        ]
    )

    for t in closed_trades:
        writer.writerow(
            [
                t.entry_date.isoformat(),
                t.exit_date.isoformat() if t.exit_date else "",
                t.symbol,
                t.sector,
                t.setup_type,
                t.entry_price,
                t.initial_stop_loss if t.initial_stop_loss is not None else t.stop_loss,
                t.exit_price if t.exit_price is not None else "",
                t.quantity,
                t.gross_pnl if t.gross_pnl is not None else "",
                t.charges,
                t.net_pnl if t.net_pnl is not None else "",
                t.r_multiple if t.r_multiple is not None else "",
                t.exit_reason or "",
                t.notes or "",
            ]
        )

    return buffer.getvalue()
