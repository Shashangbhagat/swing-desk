from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import date
import math
from typing import Optional

import pandas as pd
from sqlalchemy.orm import Session
import yfinance as yf

from app.models import BhavcopyRecord, DailyBar, DataSyncLog, RiskFlag, WatchlistItem, utc_now
from app.services.market_data import _to_float, _to_int, _upsert_daily_bars
from app.services.risk_flags import (
    RiskFlagDetail,
    evaluate_stock_risk,
    get_sector_exposure,
)
from app.services.sectors import compute_sector_relative_strength

DEFAULT_WATCHLIST: list[tuple[str, str]] = [
    # Nifty Bank
    ("HDFCBANK", "Nifty Bank"),
    ("ICICIBANK", "Nifty Bank"),
    ("AXISBANK", "Nifty Bank"),
    ("KOTAKBANK", "Nifty Bank"),
    ("INDUSINDBK", "Nifty Bank"),
    ("AUBANK", "Nifty Bank"),
    # Nifty IT
    ("TCS", "Nifty IT"),
    ("INFY", "Nifty IT"),
    ("HCLTECH", "Nifty IT"),
    ("TECHM", "Nifty IT"),
    ("WIPRO", "Nifty IT"),
    ("PERSISTENT", "Nifty IT"),
    # Nifty Pharma
    ("SUNPHARMA", "Nifty Pharma"),
    ("CIPLA", "Nifty Pharma"),
    ("DRREDDY", "Nifty Pharma"),
    ("DIVISLAB", "Nifty Pharma"),
    ("LUPIN", "Nifty Pharma"),
    ("AUROPHARMA", "Nifty Pharma"),
    # Nifty Auto
    ("MARUTI", "Nifty Auto"),
    ("M&M", "Nifty Auto"),
    ("BAJAJ-AUTO", "Nifty Auto"),
    ("EICHERMOT", "Nifty Auto"),
    ("HEROMOTOCO", "Nifty Auto"),
    ("TVSMOTOR", "Nifty Auto"),
    # Nifty Realty
    ("DLF", "Nifty Realty"),
    ("LODHA", "Nifty Realty"),
    ("GODREJPROP", "Nifty Realty"),
    ("OBEROIRLTY", "Nifty Realty"),
    ("PRESTIGE", "Nifty Realty"),
    # Nifty Metal
    ("TATASTEEL", "Nifty Metal"),
    ("JSWSTEEL", "Nifty Metal"),
    ("HINDALCO", "Nifty Metal"),
    ("VEDL", "Nifty Metal"),
    ("JINDALSTEL", "Nifty Metal"),
    # Nifty PSU Bank
    ("SBIN", "Nifty PSU Bank"),
    ("BANKBARODA", "Nifty PSU Bank"),
    ("PNB", "Nifty PSU Bank"),
    ("CANBK", "Nifty PSU Bank"),
]


@dataclass
class WatchlistSyncResult:
    synced: int
    failed: int
    failed_symbols: list[str]
    total_bars: int
    message: str


@dataclass
class ScreenerCandidate:
    symbol: str
    sector: str
    in_focus_sector: bool
    setup_type: str  # BASE_BREAKOUT | EMA20_PULLBACK | WATCHLIST
    as_of_date: date
    close: float
    day_change_pct: float
    ema_20: float
    ema_50: float
    atr_14: float
    avg_turnover_20d_cr: float
    turnover_source: str  # BHAVCOPY | OHLCV_ESTIMATE
    delivery_pct: Optional[float]
    avg_delivery_pct_20d: Optional[float]
    delivery_ratio: Optional[float]
    delivery_spike: Optional[bool]
    suggested_entry: float
    suggested_stop: float
    stop_dist_pct: float
    note: str
    risk_status: str
    risk_flags: list[RiskFlagDetail]
    earnings_date: Optional[date]
    days_to_earnings: Optional[int]
    is_asm_gsm: bool
    sector_open_count: int


@dataclass
class MissingBarsItem:
    symbol: str
    sector: str
    bars_count: int


@dataclass
class StockChartBar:
    time: str
    open: float
    high: float
    low: float
    close: float
    volume: int
    ema_20: float
    ema_50: float


@dataclass
class StockChartResult:
    symbol: str
    bars: list[StockChartBar]


@dataclass
class ScreenerScanResult:
    as_of_date: Optional[date]
    focus_sectors: list[str]
    scanned_count: int
    passed_filters_count: int
    matches: list[ScreenerCandidate]
    missing_bars: list[MissingBarsItem]


def seed_default_watchlist(db: Session) -> int:
    """Seed starter NSE watchlist items only if the watchlist table is empty."""
    existing_count = db.query(WatchlistItem).count()
    if existing_count > 0:
        return 0

    now = utc_now()
    items = [
        WatchlistItem(symbol=sym, sector=sec, is_active=True, added_at=now)
        for sym, sec in DEFAULT_WATCHLIST
    ]
    db.add_all(items)
    db.commit()
    return len(items)


def _safe_round(val: object, digits: int = 2) -> float:
    num = float(val)
    if math.isnan(num) or math.isinf(num):
        return 0.0
    return round(num, digits)


def _fetch_stock_history(symbol: str) -> tuple[str, pd.DataFrame]:
    ticker = f"{symbol}.NS"
    df = yf.Ticker(ticker).history(period="6mo", interval="1d", auto_adjust=False)
    if df is None or df.empty:
        return symbol, pd.DataFrame()
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = [col[0] for col in df.columns]
    return symbol, df


def sync_watchlist_bars(db: Session) -> WatchlistSyncResult:
    """Fetch 6M daily OHLCV bars via yfinance for active watchlist stocks and cache in daily_bars."""
    items = (
        db.query(WatchlistItem)
        .filter(WatchlistItem.is_active.is_(True))
        .order_by(WatchlistItem.symbol.asc())
        .all()
    )
    if not items:
        return WatchlistSyncResult(
            synced=0,
            failed=0,
            failed_symbols=[],
            total_bars=0,
            message="No active watchlist symbols to sync.",
        )

    fetched: dict[str, pd.DataFrame] = {}
    failed_symbols: list[str] = []

    with ThreadPoolExecutor(max_workers=6) as pool:
        future_map = {
            pool.submit(_fetch_stock_history, item.symbol): item.symbol
            for item in items
        }
        for future in as_completed(future_map):
            sym = future_map[future]
            try:
                _, df = future.result()
                if df.empty:
                    failed_symbols.append(sym)
                else:
                    fetched[sym] = df
            except Exception:
                failed_symbols.append(sym)

    synced = 0
    total_bars = 0
    latest_overall: Optional[date] = None

    for item in items:
        df = fetched.get(item.symbol)
        if df is None or df.empty:
            continue

        db_symbol = f"{item.symbol}.NS"
        rows_by_date: dict[date, dict] = {}
        for idx_ts, row in df.iterrows():
            open_px = _to_float(row.get("Open"))
            high_px = _to_float(row.get("High"))
            low_px = _to_float(row.get("Low"))
            close_px = _to_float(row.get("Close"))
            if None in (open_px, high_px, low_px, close_px):
                continue

            bar_date = (
                idx_ts.date()
                if hasattr(idx_ts, "date")
                else pd.to_datetime(idx_ts).date()
            )
            rows_by_date[bar_date] = {
                "symbol": db_symbol,
                "display_name": item.symbol,
                "trade_date": bar_date,
                "open": open_px,
                "high": high_px,
                "low": low_px,
                "close": close_px,
                "volume": _to_int(row.get("Volume")),
            }

        bars = list(rows_by_date.values())
        if not bars:
            failed_symbols.append(item.symbol)
            continue

        ingested = _upsert_daily_bars(db, bars)
        total_bars += ingested
        synced += 1
        sym_latest = max(b["trade_date"] for b in bars)
        if latest_overall is None or sym_latest > latest_overall:
            latest_overall = sym_latest

    failed_symbols.sort()
    status = "SUCCESS" if synced > 0 else "FAILED"
    message = (
        f"Synced {synced}/{len(items)} watchlist stocks ({total_bars} daily bars)."
    )
    if failed_symbols:
        message = f"{message} Failed: {', '.join(failed_symbols)}."

    db.add(
        DataSyncLog(
            sync_type="WATCHLIST_SYNC",
            target_date=latest_overall,
            status=status,
            rows_ingested=total_bars,
            message=message[:500],
            created_at=utc_now(),
        )
    )
    db.commit()

    return WatchlistSyncResult(
        synced=synced,
        failed=len(failed_symbols),
        failed_symbols=failed_symbols,
        total_bars=total_bars,
        message=message,
    )


def _detect_base_breakout(
    df: pd.DataFrame, close: float, atr_14: float
) -> Optional[tuple[float, float, str]]:
    if len(df) < 16:
        return None

    high_60d = float(df["high"].tail(60).max())
    for window_len in (15, 12):
        base_slice = df.iloc[-1 - window_len : -1]
        base_high = float(base_slice["high"].max())
        base_low = float(base_slice["low"].min())
        if base_low <= 0.0:
            continue

        range_pct = (base_high - base_low) / base_low
        if range_pct > 0.10:
            continue
        if base_high < high_60d * 0.90:
            continue
        if close < base_high * 0.98:
            continue

        entry = round(base_high * 1.003, 2)
        stop = round(max(base_low, close - 1.8 * atr_14), 2)
        if stop >= entry:
            stop = round(base_low * 0.995, 2)
        if stop >= entry:
            continue

        state = "breaking out" if close >= base_high else "coiled near breakout"
        note = (
            f"{window_len}d tight base ({range_pct * 100:.1f}% depth, "
            f"high {base_high:.2f}), {state}"
        )
        return entry, stop, note

    return None


def _detect_ema20_pullback(
    df: pd.DataFrame, close: float, atr_14: float
) -> Optional[tuple[float, float, str]]:
    if len(df) < 7:
        return None

    latest = df.iloc[-1]
    prev = df.iloc[-2]

    open_px = float(latest["open"])
    high_px = float(latest["high"])
    low_px = float(latest["low"])
    prev_close = float(prev["close"])
    ema_20 = float(latest["ema_20"])
    ema_50 = float(latest["ema_50"])
    ema_20_prev6 = float(df["ema_20"].iloc[-6])

    if not (ema_20 > ema_50 and ema_20 > ema_20_prev6):
        return None
    if not (low_px <= ema_20 * 1.015 and close >= ema_20 * 0.985):
        return None
    if not (close > open_px and close > prev_close * 0.995):
        return None

    entry = round(high_px * 1.003, 2)
    stop = round(min(low_px, close - 1.5 * atr_14), 2)
    if stop >= entry:
        stop = round(low_px * 0.995, 2)
    if stop >= entry:
        return None

    dist_pct = ((low_px - ema_20) / ema_20) * 100.0 if ema_20 else 0.0
    note = (
        f"Bullish reversal off rising 20 EMA ({ema_20:.2f}, "
        f"low {dist_pct:+.1f}% vs 20 EMA)"
    )
    return entry, stop, note


def _get_bhavcopy_metrics(
    db: Session, symbol: str
) -> tuple[Optional[float], Optional[float], Optional[float], Optional[float], Optional[bool]]:
    """Return (avg_turnover_cr, delivery_pct, avg_delivery_pct_20d, delivery_ratio, delivery_spike)."""
    rows = (
        db.query(BhavcopyRecord)
        .filter(BhavcopyRecord.symbol == symbol)
        .order_by(BhavcopyRecord.trade_date.desc())
        .limit(20)
        .all()
    )
    if not rows:
        return None, None, None, None, None

    turnover_vals = [float(r.turnover_lakhs) for r in rows if r.turnover_lakhs is not None]
    avg_turnover_cr: Optional[float] = None
    if len(turnover_vals) >= 5:
        avg_turnover_cr = round((sum(turnover_vals) / len(turnover_vals)) / 100.0, 2)

    latest_deliv = rows[0].delivery_pct
    deliv_vals = [float(r.delivery_pct) for r in rows if r.delivery_pct is not None]
    avg_deliv: Optional[float] = (
        round(sum(deliv_vals) / len(deliv_vals), 2) if deliv_vals else None
    )

    delivery_ratio: Optional[float] = None
    delivery_spike: Optional[bool] = None
    if latest_deliv is not None and avg_deliv is not None and avg_deliv > 0:
        delivery_ratio = round(latest_deliv / avg_deliv, 2)
        delivery_spike = bool(latest_deliv > avg_deliv)

    return (
        avg_turnover_cr,
        round(latest_deliv, 2) if latest_deliv is not None else None,
        avg_deliv,
        delivery_ratio,
        delivery_spike,
    )


def run_screener_scan(
    db: Session,
    setup: str = "ALL",
    focus_only: bool = False,
    delivery_only: bool = False,
    min_price: float = 100.0,
    min_turnover_cr: float = 10.0,
    include_all: bool = False,
    hide_blocked: bool = False,
) -> ScreenerScanResult:
    """Scan active watchlist stocks for Base Breakout and 20 EMA Pullback setups."""
    setup_mode = setup.strip().upper()
    if setup_mode not in ("ALL", "BASE_BREAKOUT", "EMA20_PULLBACK"):
        setup_mode = "ALL"

    sector_res = compute_sector_relative_strength(db)
    focus_sector_names = [fs.name for fs in sector_res.focus_sectors]
    focus_sector_set = set(focus_sector_names)

    exposure_map = get_sector_exposure(db)
    risk_flags_map = {rf.symbol: rf for rf in db.query(RiskFlag).all()}

    watchlist = (
        db.query(WatchlistItem)
        .filter(WatchlistItem.is_active.is_(True))
        .order_by(WatchlistItem.symbol.asc())
        .all()
    )

    scanned_count = 0
    passed_filters_count = 0
    latest_as_of: Optional[date] = None
    matches: list[ScreenerCandidate] = []
    missing_bars: list[MissingBarsItem] = []

    for item in watchlist:
        bars = (
            db.query(DailyBar)
            .filter(DailyBar.symbol == f"{item.symbol}.NS")
            .order_by(DailyBar.trade_date.desc())
            .limit(150)
            .all()
        )
        if len(bars) < 60:
            missing_bars.append(
                MissingBarsItem(
                    symbol=item.symbol,
                    sector=item.sector,
                    bars_count=len(bars),
                )
            )
            continue

        bars.reverse()
        scanned_count += 1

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
        df["ema_20"] = df["close"].ewm(span=20, adjust=False).mean()
        df["ema_50"] = df["close"].ewm(span=50, adjust=False).mean()

        prev_close_series = df["close"].shift(1)
        tr = pd.concat(
            [
                df["high"] - df["low"],
                (df["high"] - prev_close_series).abs(),
                (df["low"] - prev_close_series).abs(),
            ],
            axis=1,
        ).max(axis=1)
        df["atr_14"] = tr.rolling(window=14).mean()

        latest_date = df["trade_date"].iloc[-1]
        if latest_as_of is None or latest_date > latest_as_of:
            latest_as_of = latest_date

        close = float(df["close"].iloc[-1])
        prev_close = float(df["close"].iloc[-2])
        ema_20 = float(df["ema_20"].iloc[-1])
        ema_50 = float(df["ema_50"].iloc[-1])
        atr_14 = float(df["atr_14"].iloc[-1])
        if math.isnan(atr_14) or atr_14 <= 0.0:
            atr_14 = float(tr.tail(14).mean())

        day_change_pct = (
            ((close - prev_close) / prev_close) * 100.0 if prev_close > 0 else 0.0
        )

        (
            bhav_turnover_cr,
            delivery_pct,
            avg_delivery_pct_20d,
            delivery_ratio,
            delivery_spike,
        ) = _get_bhavcopy_metrics(db, item.symbol)

        if bhav_turnover_cr is not None:
            avg_turnover_20d_cr = bhav_turnover_cr
            turnover_source = "BHAVCOPY"
        else:
            tail20 = df.tail(20)
            avg_turnover_20d_cr = float(
                ((tail20["close"] * tail20["volume"]) / 1e7).mean()
            )
            turnover_source = "OHLCV_ESTIMATE"

        # Universal Filters (Rulebook Step 3)
        if close < min_price or close <= ema_50 or avg_turnover_20d_cr < min_turnover_cr:
            continue

        passed_filters_count += 1

        in_focus = item.sector in focus_sector_set
        if focus_only and not in_focus:
            continue
        if delivery_only and delivery_spike is not True:
            continue

        detected_type: Optional[str] = None
        detected_data: Optional[tuple[float, float, str]] = None

        if setup_mode in ("ALL", "BASE_BREAKOUT"):
            res_a = _detect_base_breakout(df, close, atr_14)
            if res_a is not None:
                detected_type = "BASE_BREAKOUT"
                detected_data = res_a

        if detected_data is None and setup_mode in ("ALL", "EMA20_PULLBACK"):
            res_b = _detect_ema20_pullback(df, close, atr_14)
            if res_b is not None:
                detected_type = "EMA20_PULLBACK"
                detected_data = res_b

        if detected_data is None:
            if not include_all:
                continue
            detected_type = "WATCHLIST"
            high_px = float(df["high"].iloc[-1])
            entry = round(high_px * 1.003, 2)
            stop = round(max(1.0, close - 1.5 * atr_14), 2)
            if stop >= entry:
                stop = round(entry * 0.95, 2)
            detected_data = (entry, stop, "Passed trend & liquidity filters")

        suggested_entry, suggested_stop, note = detected_data
        stop_dist_pct = (
            ((suggested_entry - suggested_stop) / suggested_entry) * 100.0
            if suggested_entry > 0
            else 0.0
        )

        risk_eval = evaluate_stock_risk(
            db=db,
            symbol=item.symbol,
            sector=item.sector,
            exposure_map=exposure_map,
            risk_flag_row=risk_flags_map.get(item.symbol),
            lookup_risk_flag=False,
        )
        if hide_blocked and risk_eval.risk_status == "BLOCKED":
            continue

        matches.append(
            ScreenerCandidate(
                symbol=item.symbol,
                sector=item.sector,
                in_focus_sector=in_focus,
                setup_type=detected_type or "WATCHLIST",
                as_of_date=latest_date,
                close=_safe_round(close, 2),
                day_change_pct=_safe_round(day_change_pct, 2),
                ema_20=_safe_round(ema_20, 2),
                ema_50=_safe_round(ema_50, 2),
                atr_14=_safe_round(atr_14, 2),
                avg_turnover_20d_cr=_safe_round(avg_turnover_20d_cr, 2),
                turnover_source=turnover_source,
                delivery_pct=delivery_pct,
                avg_delivery_pct_20d=avg_delivery_pct_20d,
                delivery_ratio=delivery_ratio,
                delivery_spike=delivery_spike,
                suggested_entry=_safe_round(suggested_entry, 2),
                suggested_stop=_safe_round(suggested_stop, 2),
                stop_dist_pct=_safe_round(stop_dist_pct, 2),
                note=note,
                risk_status=risk_eval.risk_status,
                risk_flags=risk_eval.flags,
                earnings_date=risk_eval.earnings_date,
                days_to_earnings=risk_eval.days_to_earnings,
                is_asm_gsm=risk_eval.is_asm_gsm,
                sector_open_count=risk_eval.sector_open_count,
            )
        )

    matches.sort(
        key=lambda m: (
            0 if m.risk_status == "BLOCKED" else 1,
            1 if m.in_focus_sector else 0,
            1 if m.delivery_spike is True else 0,
            m.avg_turnover_20d_cr,
        ),
        reverse=True,
    )

    return ScreenerScanResult(
        as_of_date=latest_as_of,
        focus_sectors=focus_sector_names,
        scanned_count=scanned_count,
        passed_filters_count=passed_filters_count,
        matches=matches,
        missing_bars=missing_bars,
    )


def get_stock_chart_data(
    db: Session, symbol: str, days: int = 120
) -> StockChartResult:
    """Return daily OHLCV bars with 20/50 EMAs for lightweight-charts rendering."""
    clean_symbol = symbol.strip().upper()
    if clean_symbol.endswith(".NS") or clean_symbol.endswith(".BO"):
        clean_symbol = clean_symbol[:-3]

    bars = (
        db.query(DailyBar)
        .filter(DailyBar.symbol.in_([f"{clean_symbol}.NS", clean_symbol]))
        .order_by(DailyBar.trade_date.asc())
        .all()
    )
    if not bars:
        raise LookupError(
            f"No cached daily bars found for '{clean_symbol}'. Sync bars on /screener or /data first."
        )

    df = pd.DataFrame(
        {
            "trade_date": [b.trade_date for b in bars],
            "open": [float(b.open) for b in bars],
            "high": [float(b.high) for b in bars],
            "low": [float(b.low) for b in bars],
            "close": [float(b.close) for b in bars],
            "volume": [int(b.volume) for b in bars],
        }
    )
    df["ema_20"] = df["close"].ewm(span=20, adjust=False).mean()
    df["ema_50"] = df["close"].ewm(span=50, adjust=False).mean()

    tail = df.tail(max(1, days))
    chart_bars = [
        StockChartBar(
            time=row["trade_date"].isoformat(),
            open=_safe_round(row["open"], 2),
            high=_safe_round(row["high"], 2),
            low=_safe_round(row["low"], 2),
            close=_safe_round(row["close"], 2),
            volume=max(0, int(row["volume"])),
            ema_20=_safe_round(row["ema_20"], 2),
            ema_50=_safe_round(row["ema_50"], 2),
        )
        for _, row in tail.iterrows()
    ]

    return StockChartResult(symbol=clean_symbol, bars=chart_bars)
