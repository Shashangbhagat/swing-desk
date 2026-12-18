from dataclasses import dataclass
from datetime import date
import math
from typing import Optional

import pandas as pd
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session
import yfinance as yf

from app.models import DailyBar, DataSyncLog, utc_now

INDEX_SYMBOLS: list[tuple[str, str]] = [
    ("^NSEI", "Nifty 50"),
    ("NIFTYMIDCAP150.NS", "Nifty Midcap 150"),
    ("^INDIAVIX", "India VIX"),
    ("^NSEBANK", "Nifty Bank"),
    ("^CNXIT", "Nifty IT"),
    ("^CNXPHARMA", "Nifty Pharma"),
    ("^CNXAUTO", "Nifty Auto"),
    ("^CNXREALTY", "Nifty Realty"),
    ("^CNXMETAL", "Nifty Metal"),
    ("^CNXPSUBANK", "Nifty PSU Bank"),
]

FALLBACK_MAP: dict[str, str] = {
    "NIFTYMIDCAP150.NS": "MID150BEES.NS",
}


@dataclass
class IndexSyncDetail:
    symbol: str
    display_name: str
    rows_ingested: int
    latest_date: Optional[date]
    note: Optional[str] = None


@dataclass
class MarketIndicesSyncResult:
    status: str
    rows_ingested: int
    symbols_synced: int
    latest_date: Optional[date]
    message: str
    details: list[IndexSyncDetail]


def _extract_history(ticker: str) -> pd.DataFrame:
    df = yf.Ticker(ticker).history(period="1y", interval="1d", auto_adjust=False)
    if df is None or df.empty:
        return pd.DataFrame()
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = [col[0] for col in df.columns]
    return df


def _to_float(val: object) -> Optional[float]:
    if val is None:
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if math.isnan(num) or math.isinf(num):
        return None
    return num


def _to_int(val: object) -> int:
    num = _to_float(val)
    if num is None:
        return 0
    return max(0, int(round(num)))


def _upsert_daily_bars(db: Session, rows: list[dict]) -> int:
    if not rows:
        return 0

    chunk_size = 500
    for idx in range(0, len(rows), chunk_size):
        chunk = rows[idx : idx + chunk_size]
        stmt = sqlite_insert(DailyBar).values(chunk)
        stmt = stmt.on_conflict_do_update(
            index_elements=["symbol", "trade_date"],
            set_={
                "display_name": stmt.excluded.display_name,
                "open": stmt.excluded.open,
                "high": stmt.excluded.high,
                "low": stmt.excluded.low,
                "close": stmt.excluded.close,
                "volume": stmt.excluded.volume,
            },
        )
        db.execute(stmt)

    db.commit()
    return len(rows)


def sync_market_indices(db: Session) -> MarketIndicesSyncResult:
    """Fetch 1Y daily OHLCV bars for benchmark & sectoral indices and cache in SQLite."""
    total_rows = 0
    symbols_synced = 0
    latest_overall: Optional[date] = None
    notes: list[str] = []
    details: list[IndexSyncDetail] = []

    for primary_symbol, display_name in INDEX_SYMBOLS:
        active_symbol = primary_symbol
        note: Optional[str] = None

        try:
            df = _extract_history(primary_symbol)
            if df.empty and primary_symbol in FALLBACK_MAP:
                fallback_symbol = FALLBACK_MAP[primary_symbol]
                df = _extract_history(fallback_symbol)
                if not df.empty:
                    active_symbol = fallback_symbol
                    note = f"{primary_symbol} empty; used fallback {fallback_symbol}"
                    notes.append(note)

            if df.empty:
                note = f"No data returned for {primary_symbol}"
                notes.append(note)
                details.append(
                    IndexSyncDetail(
                        symbol=primary_symbol,
                        display_name=display_name,
                        rows_ingested=0,
                        latest_date=None,
                        note=note,
                    )
                )
                continue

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
                    "symbol": active_symbol,
                    "display_name": display_name,
                    "trade_date": bar_date,
                    "open": open_px,
                    "high": high_px,
                    "low": low_px,
                    "close": close_px,
                    "volume": _to_int(row.get("Volume")),
                }

            bars = list(rows_by_date.values())
            if not bars:
                note = f"All rows contained NaN OHLC for {active_symbol}"
                notes.append(note)
                details.append(
                    IndexSyncDetail(
                        symbol=active_symbol,
                        display_name=display_name,
                        rows_ingested=0,
                        latest_date=None,
                        note=note,
                    )
                )
                continue

            ingested = _upsert_daily_bars(db, bars)
            symbol_latest = max(item["trade_date"] for item in bars)
            if latest_overall is None or symbol_latest > latest_overall:
                latest_overall = symbol_latest

            total_rows += ingested
            symbols_synced += 1
            details.append(
                IndexSyncDetail(
                    symbol=active_symbol,
                    display_name=display_name,
                    rows_ingested=ingested,
                    latest_date=symbol_latest,
                    note=note,
                )
            )
        except Exception as exc:
            err_note = f"{primary_symbol} failed: {exc}"
            notes.append(err_note)
            details.append(
                IndexSyncDetail(
                    symbol=primary_symbol,
                    display_name=display_name,
                    rows_ingested=0,
                    latest_date=None,
                    note=err_note,
                )
            )

    status = "SUCCESS" if total_rows > 0 else "FAILED"
    summary = (
        f"Synced {symbols_synced}/{len(INDEX_SYMBOLS)} indices ({total_rows} bars)."
    )
    if notes:
        summary = f"{summary} Notes: {'; '.join(notes)}"

    log = DataSyncLog(
        sync_type="INDICES_SYNC",
        target_date=latest_overall,
        status=status,
        rows_ingested=total_rows,
        message=summary[:500],
        created_at=utc_now(),
    )
    db.add(log)
    db.commit()

    return MarketIndicesSyncResult(
        status=status,
        rows_ingested=total_rows,
        symbols_synced=symbols_synced,
        latest_date=latest_overall,
        message=summary,
        details=details,
    )
