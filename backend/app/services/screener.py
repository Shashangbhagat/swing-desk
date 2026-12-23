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
from app.services.sectors import (
    BENCHMARK_SYMBOL,
    SECTOR_INDICES,
    _period_return_pct,
    compute_sector_relative_strength,
)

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
class SetupMatchDetail:
    suggested_entry: float
    suggested_stop: float
    stop_dist_pct: float
    meta: Optional[dict] = None


@dataclass
class ScreenerCandidate:
    symbol: str
    sector: str
    in_focus_sector: bool
    setup_type: str  # Primary setup: VCP | GAP_UP_PULLBACK | BASE_BREAKOUT | EMA20_PULLBACK | WATCHLIST
    setup_types: list[str]
    setup_count: int
    setup_details: dict[str, SetupMatchDetail]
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
    rs_vs_nifty: Optional[float] = None
    rs_vs_sector: Optional[float] = None
    rs_percentile: Optional[int] = None
    pattern_meta: Optional[dict] = None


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
    ema_9: float
    ema_15: float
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
    df = yf.Ticker(ticker).history(period="1y", interval="1d", auto_adjust=False)
    if df is None or df.empty:
        return symbol, pd.DataFrame()
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = [col[0] for col in df.columns]
    return symbol, df


def sync_watchlist_bars(db: Session) -> WatchlistSyncResult:
    """Fetch 1Y daily OHLCV bars via yfinance for active watchlist stocks and cache in daily_bars."""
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


def detect_vcp(
    df: pd.DataFrame, close: float, atr_14: float
) -> Optional[tuple[float, float, str, dict]]:
    """Detect Mark Minervini-style 3-leg Volatility Contraction Pattern (VCP)."""
    if len(df) < 46:
        return None

    ema_20 = float(df["ema_20"].iloc[-1])
    ema_50 = float(df["ema_50"].iloc[-1])
    if not (close > ema_50 and ema_20 >= ema_50):
        return None

    if len(df) >= 200 and "ema_200" in df.columns:
        ema_200 = float(df["ema_200"].iloc[-1])
        if close <= ema_200:
            return None

    high_52w = float(df["high"].tail(252).max())
    if high_52w <= 0.0 or close < high_52w * 0.75:
        return None

    leg1 = df.iloc[-46:-26]
    leg2 = df.iloc[-26:-11]
    leg3 = df.iloc[-11:-1]

    leg1_high = float(leg1["high"].max())
    leg1_low = float(leg1["low"].min())
    leg2_high = float(leg2["high"].max())
    leg2_low = float(leg2["low"].min())
    leg3_high = float(leg3["high"].max())
    leg3_low = float(leg3["low"].min())

    if leg1_low <= 0.0 or leg2_low <= 0.0 or leg3_low <= 0.0:
        return None

    depth1 = (leg1_high - leg1_low) / leg1_low
    depth2 = (leg2_high - leg2_low) / leg2_low
    depth3 = (leg3_high - leg3_low) / leg3_low

    if not (depth3 < depth2 and depth2 <= depth1 * 1.05 and depth3 <= 0.10):
        return None

    mean_vol_leg1 = float(leg1["volume"].mean())
    mean_vol_leg3 = float(leg3["volume"].mean())
    avg_vol_20d = float(df["volume"].tail(20).mean())

    vol_contracted = (mean_vol_leg1 > 0 and mean_vol_leg3 < mean_vol_leg1) or (
        avg_vol_20d > 0 and mean_vol_leg3 <= avg_vol_20d * 0.90
    )
    if not vol_contracted:
        return None

    major_pivot = float(df["high"].iloc[-26:-1].max())
    if major_pivot * 0.97 <= close <= major_pivot * 1.025:
        pivot_high = major_pivot
    elif leg3_high * 0.97 <= close <= leg3_high * 1.025:
        pivot_high = leg3_high
    else:
        return None

    entry = round(pivot_high * 1.003, 2)
    stop = round(max(leg3_low, close - 1.5 * atr_14), 2)
    if stop >= entry:
        stop = round(leg3_low * 0.995, 2)
    if stop >= entry:
        return None

    vol_dryup_ratio = (
        round(mean_vol_leg3 / mean_vol_leg1, 2)
        if mean_vol_leg1 > 0
        else (round(mean_vol_leg3 / avg_vol_20d, 2) if avg_vol_20d > 0 else 1.0)
    )
    depths_pct = [round(depth1 * 100.0, 1), round(depth2 * 100.0, 1), round(depth3 * 100.0, 1)]
    pattern_meta = {
        "leg_depths_pct": depths_pct,
        "vol_dryup_ratio": _safe_round(vol_dryup_ratio, 2),
        "pivot_high": _safe_round(pivot_high, 2),
    }
    note = (
        f"VCP 3-leg contraction ({depths_pct[0]}% -> {depths_pct[1]}% -> {depths_pct[2]}%), "
        f"vol dry-up {vol_dryup_ratio:.2f}x, pivot {pivot_high:.2f}"
    )
    return entry, stop, note, pattern_meta


def detect_gap_up_pullback(
    df: pd.DataFrame, close: float, atr_14: float
) -> Optional[tuple[float, float, str, dict]]:
    """Detect Episodic Pivot / >=5% gap-up followed by a bullish 9/15 EMA pullback."""
    if len(df) < 8:
        return None

    max_k = min(15, len(df) - 2)
    qualifying_gap: Optional[tuple[date, float, float, float]] = None

    for k in range(3, max_k + 1):
        idx = len(df) - 1 - k
        if idx < 1:
            break
        row = df.iloc[idx]
        prev_row = df.iloc[idx - 1]
        prev_close_gap = float(prev_row["close"])
        if prev_close_gap <= 0.0:
            continue

        gap_open = float(row["open"])
        gap_close = float(row["close"])
        gap_low = float(row["low"])
        gap_open_pct = (gap_open - prev_close_gap) / prev_close_gap
        gap_close_pct = (gap_close - prev_close_gap) / prev_close_gap

        if gap_open_pct >= 0.05 and gap_close_pct >= 0.05:
            qualifying_gap = (
                row["trade_date"],
                gap_low,
                gap_open_pct,
                gap_close_pct,
            )
            break

    if qualifying_gap is None:
        return None

    gap_date, gap_day_low, gap_open_pct, gap_close_pct = qualifying_gap
    if close < gap_day_low:
        return None

    latest = df.iloc[-1]
    prev = df.iloc[-2]
    open_px = float(latest["open"])
    high_px = float(latest["high"])
    low_px = float(latest["low"])
    prev_close = float(prev["close"])
    ema_9 = float(latest["ema_9"])
    ema_15 = float(latest["ema_15"])

    touched_9 = low_px <= ema_9 * 1.015
    touched_15 = low_px <= ema_15 * 1.015
    if not (touched_9 or touched_15):
        return None
    if close < ema_15 * 0.985:
        return None
    if not (close > open_px and close >= prev_close * 0.995):
        return None

    pullback_ema = (
        "9EMA"
        if (touched_9 and (not touched_15 or abs(low_px - ema_9) <= abs(low_px - ema_15)))
        else "15EMA"
    )

    entry = round(high_px * 1.003, 2)
    swing_low_5d = float(df["low"].tail(5).min())
    stop = round(max(swing_low_5d, close - 1.5 * atr_14), 2)
    if stop >= entry:
        stop = round(swing_low_5d * 0.995, 2)
    if stop >= entry:
        return None

    meta = {
        "gap_date": gap_date.isoformat(),
        "gap_open_pct": round(gap_open_pct * 100.0, 1),
        "gap_close_pct": round(gap_close_pct * 100.0, 1),
        "pullback_ema": pullback_ema,
    }
    note = (
        f"Gap-Up +{meta['gap_close_pct']:.1f}% ({meta['gap_date']}) -> "
        f"{pullback_ema} bullish pullback"
    )
    return entry, stop, note, meta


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


VALID_SETUPS = ("VCP", "GAP_UP_PULLBACK", "BASE_BREAKOUT", "EMA20_PULLBACK")
SECTOR_NAME_TO_SYMBOL = {name: sym for sym, name in SECTOR_INDICES}


def _load_index_bars_map(db: Session) -> dict[str, pd.DataFrame]:
    """Load Nifty 50 and sector index daily close series once per screener scan."""
    symbols = [BENCHMARK_SYMBOL] + [sym for sym, _ in SECTOR_INDICES]
    rows = (
        db.query(DailyBar)
        .filter(DailyBar.symbol.in_(symbols))
        .order_by(DailyBar.trade_date.asc())
        .all()
    )
    grouped: dict[str, list[tuple[date, float]]] = {}
    for row in rows:
        grouped.setdefault(row.symbol, []).append((row.trade_date, float(row.close)))

    return {
        sym: pd.DataFrame(
            {
                "trade_date": [pt[0] for pt in pts],
                "index_close": [pt[1] for pt in pts],
            }
        )
        for sym, pts in grouped.items()
    }


def _compute_rs_vs_index(
    stock_df: pd.DataFrame, index_df: Optional[pd.DataFrame]
) -> Optional[float]:
    """Compute SW-04 weighted 1M/3M RS excess return vs an index DataFrame."""
    if index_df is None or len(stock_df) < 64 or len(index_df) < 64:
        return None

    merged = (
        pd.merge(
            stock_df[["trade_date", "close"]].rename(columns={"close": "stock_close"}),
            index_df,
            on="trade_date",
            how="inner",
        )
        .sort_values("trade_date")
        .reset_index(drop=True)
    )
    if len(merged) < 64:
        return None

    stock_1m = _period_return_pct(merged["stock_close"], 21)
    stock_3m = _period_return_pct(merged["stock_close"], 63)
    idx_1m = _period_return_pct(merged["index_close"], 21)
    idx_3m = _period_return_pct(merged["index_close"], 63)

    rs = 0.4 * (stock_1m - idx_1m) + 0.6 * (stock_3m - idx_3m)
    if math.isnan(rs) or math.isinf(rs):
        return None
    return round(float(rs), 2)


def run_screener_scan(
    db: Session,
    setup: str = "ALL",
    match_mode: str = "ANY",
    min_setups: int = 1,
    focus_only: bool = False,
    delivery_only: bool = False,
    leaders_only: bool = False,
    min_price: float = 100.0,
    min_turnover_cr: float = 10.0,
    include_all: bool = False,
    hide_blocked: bool = False,
) -> ScreenerScanResult:
    """Scan active watchlist stocks for multi-setup confluence across all detectors."""
    raw_codes = [part.strip().upper() for part in setup.split(",") if part.strip()]
    if not raw_codes or "ALL" in raw_codes:
        selected_setups: list[str] = list(VALID_SETUPS)
    else:
        selected_setups = [code for code in raw_codes if code in VALID_SETUPS]
        if not selected_setups:
            selected_setups = list(VALID_SETUPS)

    mode = match_mode.strip().upper()
    if mode not in ("ANY", "ALL"):
        mode = "ANY"

    sector_res = compute_sector_relative_strength(db)
    focus_sector_names = [fs.name for fs in sector_res.focus_sectors]
    focus_sector_set = set(focus_sector_names)

    exposure_map = get_sector_exposure(db)
    risk_flags_map = {rf.symbol: rf for rf in db.query(RiskFlag).all()}
    index_bars_map = _load_index_bars_map(db)
    nifty_df = index_bars_map.get(BENCHMARK_SYMBOL)
    watchlist_rs_values: dict[str, float] = {}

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
            .limit(300)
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
        df["ema_9"] = df["close"].ewm(span=9, adjust=False).mean()
        df["ema_15"] = df["close"].ewm(span=15, adjust=False).mean()
        df["ema_20"] = df["close"].ewm(span=20, adjust=False).mean()
        df["ema_50"] = df["close"].ewm(span=50, adjust=False).mean()
        if len(df) >= 200:
            df["ema_200"] = df["close"].ewm(span=200, adjust=False).mean()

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

        rs_vs_nifty = _compute_rs_vs_index(df, nifty_df)
        if rs_vs_nifty is not None:
            watchlist_rs_values[item.symbol] = rs_vs_nifty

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
        if leaders_only and (rs_vs_nifty is None or rs_vs_nifty <= 0):
            continue

        matched_types: list[str] = []
        setup_details: dict[str, SetupMatchDetail] = {}
        notes_list: list[str] = []
        primary_meta: Optional[dict] = None

        res_vcp = detect_vcp(df, close, atr_14)
        if res_vcp is not None:
            v_entry, v_stop, v_note, v_meta = res_vcp
            v_dist = ((v_entry - v_stop) / v_entry) * 100.0 if v_entry > 0 else 0.0
            matched_types.append("VCP")
            setup_details["VCP"] = SetupMatchDetail(
                suggested_entry=_safe_round(v_entry, 2),
                suggested_stop=_safe_round(v_stop, 2),
                stop_dist_pct=_safe_round(v_dist, 2),
                meta=v_meta,
            )
            notes_list.append(v_note)
            primary_meta = v_meta

        res_gap = detect_gap_up_pullback(df, close, atr_14)
        if res_gap is not None:
            g_entry, g_stop, g_note, g_meta = res_gap
            g_dist = ((g_entry - g_stop) / g_entry) * 100.0 if g_entry > 0 else 0.0
            matched_types.append("GAP_UP_PULLBACK")
            setup_details["GAP_UP_PULLBACK"] = SetupMatchDetail(
                suggested_entry=_safe_round(g_entry, 2),
                suggested_stop=_safe_round(g_stop, 2),
                stop_dist_pct=_safe_round(g_dist, 2),
                meta=g_meta,
            )
            notes_list.append(g_note)

        res_base = _detect_base_breakout(df, close, atr_14)
        if res_base is not None:
            b_entry, b_stop, b_note = res_base
            b_dist = ((b_entry - b_stop) / b_entry) * 100.0 if b_entry > 0 else 0.0
            matched_types.append("BASE_BREAKOUT")
            setup_details["BASE_BREAKOUT"] = SetupMatchDetail(
                suggested_entry=_safe_round(b_entry, 2),
                suggested_stop=_safe_round(b_stop, 2),
                stop_dist_pct=_safe_round(b_dist, 2),
                meta=None,
            )
            notes_list.append(b_note)

        res_ema = _detect_ema20_pullback(df, close, atr_14)
        if res_ema is not None:
            e_entry, e_stop, e_note = res_ema
            e_dist = ((e_entry - e_stop) / e_entry) * 100.0 if e_entry > 0 else 0.0
            matched_types.append("EMA20_PULLBACK")
            setup_details["EMA20_PULLBACK"] = SetupMatchDetail(
                suggested_entry=_safe_round(e_entry, 2),
                suggested_stop=_safe_round(e_stop, 2),
                stop_dist_pct=_safe_round(e_dist, 2),
                meta=None,
            )
            notes_list.append(e_note)

        matched_set = set(matched_types)
        if matched_types:
            if mode == "ALL":
                setup_passes = all(s in matched_set for s in selected_setups)
            else:
                setup_passes = any(s in matched_set for s in selected_setups)
            if not setup_passes or len(matched_types) < min_setups:
                continue
            primary_type = matched_types[0]
            primary_detail = setup_details[primary_type]
            suggested_entry = primary_detail.suggested_entry
            suggested_stop = primary_detail.suggested_stop
            stop_dist_pct = primary_detail.stop_dist_pct
            note = " | ".join(notes_list)
        else:
            if not include_all or min_setups > 1:
                continue
            primary_type = "WATCHLIST"
            matched_types = ["WATCHLIST"]
            high_px = float(df["high"].iloc[-1])
            suggested_entry = round(high_px * 1.003, 2)
            suggested_stop = round(max(1.0, close - 1.5 * atr_14), 2)
            if suggested_stop >= suggested_entry:
                suggested_stop = round(suggested_entry * 0.95, 2)
            stop_dist_pct = (
                ((suggested_entry - suggested_stop) / suggested_entry) * 100.0
                if suggested_entry > 0
                else 0.0
            )
            note = "Passed trend & liquidity filters"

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

        sector_idx_sym = SECTOR_NAME_TO_SYMBOL.get(item.sector)
        rs_vs_sector = _compute_rs_vs_index(
            df, index_bars_map.get(sector_idx_sym) if sector_idx_sym else None
        )

        matches.append(
            ScreenerCandidate(
                symbol=item.symbol,
                sector=item.sector,
                in_focus_sector=in_focus,
                setup_type=primary_type,
                setup_types=matched_types,
                setup_count=len(matched_types) if primary_type != "WATCHLIST" else 0,
                setup_details=setup_details,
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
                rs_vs_nifty=rs_vs_nifty,
                rs_vs_sector=rs_vs_sector,
                rs_percentile=None,
                pattern_meta=primary_meta,
            )
        )

    rs_values = list(watchlist_rs_values.values())
    total_rs = len(rs_values)
    rs_percentile_map: dict[str, int] = {}
    if total_rs == 1:
        for sym in watchlist_rs_values:
            rs_percentile_map[sym] = 100
    elif total_rs > 1:
        for sym, val in watchlist_rs_values.items():
            below = sum(1 for v in rs_values if v < val)
            equal = sum(1 for v in rs_values if v == val)
            pct = round(((below + 0.5 * (equal - 1)) / (total_rs - 1)) * 100.0)
            rs_percentile_map[sym] = max(0, min(100, int(pct)))

    for m in matches:
        m.rs_percentile = rs_percentile_map.get(m.symbol)

    matches.sort(
        key=lambda m: (
            0 if m.risk_status == "BLOCKED" else 1,
            1 if m.in_focus_sector else 0,
            m.setup_count,
            m.rs_percentile if m.rs_percentile is not None else -1,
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
    df["ema_9"] = df["close"].ewm(span=9, adjust=False).mean()
    df["ema_15"] = df["close"].ewm(span=15, adjust=False).mean()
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
            ema_9=_safe_round(row["ema_9"], 2),
            ema_15=_safe_round(row["ema_15"], 2),
            ema_20=_safe_round(row["ema_20"], 2),
            ema_50=_safe_round(row["ema_50"], 2),
        )
        for _, row in tail.iterrows()
    ]

    return StockChartResult(symbol=clean_symbol, bars=chart_bars)
