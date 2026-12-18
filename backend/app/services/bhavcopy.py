from dataclasses import dataclass
from datetime import date, datetime
import io
from pathlib import Path
from typing import Optional

import pandas as pd
import requests
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.config import DATA_DIR
from app.models import BhavcopyRecord, DataSyncLog, utc_now

BHAVCOPY_DIR = DATA_DIR / "bhavcopy"

REQUIRED_COLUMNS = {
    "SYMBOL",
    "SERIES",
    "DATE1",
    "PREV_CLOSE",
    "OPEN_PRICE",
    "HIGH_PRICE",
    "LOW_PRICE",
    "CLOSE_PRICE",
    "TTL_TRD_QNTY",
    "TURNOVER_LACS",
    "DELIV_QTY",
    "DELIV_PER",
}

NSE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/csv,application/csv,text/plain,*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nseindia.com/",
}


@dataclass
class BhavcopyIngestResult:
    status: str
    target_date: Optional[date]
    rows_ingested: int
    saved_path: Optional[str]
    message: str


def _clean_str(val: object) -> str:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return ""
    return str(val).strip()


def _parse_optional_float(val: object) -> Optional[float]:
    cleaned = _clean_str(val).replace(",", "")
    if cleaned in ("", "-", "NA", "N/A", "nan", "NaN", "None"):
        return None
    return float(cleaned)


def _parse_optional_int(val: object) -> Optional[int]:
    parsed = _parse_optional_float(val)
    if parsed is None:
        return None
    return int(round(parsed))


def _parse_trade_date(raw_date: object) -> date:
    cleaned = _clean_str(raw_date)
    if not cleaned:
        raise ValueError("Missing DATE1 value in CSV row")

    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue

    parsed = pd.to_datetime(cleaned, dayfirst=True, errors="raise")
    return parsed.date()


def _log_sync(
    db: Session,
    sync_type: str,
    target_date: Optional[date],
    status: str,
    rows_ingested: int,
    message: str,
) -> None:
    log = DataSyncLog(
        sync_type=sync_type,
        target_date=target_date,
        status=status,
        rows_ingested=rows_ingested,
        message=message[:500] if message else None,
        created_at=utc_now(),
    )
    db.add(log)
    db.commit()


def _upsert_bhavcopy_rows(db: Session, rows: list[dict]) -> int:
    if not rows:
        return 0

    chunk_size = 500
    for idx in range(0, len(rows), chunk_size):
        chunk = rows[idx : idx + chunk_size]
        stmt = sqlite_insert(BhavcopyRecord).values(chunk)
        stmt = stmt.on_conflict_do_update(
            index_elements=["trade_date", "symbol"],
            set_={
                "series": stmt.excluded.series,
                "open": stmt.excluded.open,
                "high": stmt.excluded.high,
                "low": stmt.excluded.low,
                "close": stmt.excluded.close,
                "prev_close": stmt.excluded.prev_close,
                "volume": stmt.excluded.volume,
                "turnover_lakhs": stmt.excluded.turnover_lakhs,
                "delivery_qty": stmt.excluded.delivery_qty,
                "delivery_pct": stmt.excluded.delivery_pct,
            },
        )
        db.execute(stmt)

    db.commit()
    return len(rows)


def ingest_bhavcopy_csv(
    db: Session,
    raw_bytes: bytes,
    filename: str,
    sync_type: str = "BHAVCOPY_UPLOAD",
    fallback_target_date: Optional[date] = None,
) -> BhavcopyIngestResult:
    """Parse an NSE sec_bhavdata_full CSV, filter EQ series, save raw file, and upsert."""
    BHAVCOPY_DIR.mkdir(parents=True, exist_ok=True)

    try:
        df = pd.read_csv(io.BytesIO(raw_bytes), dtype=str, keep_default_na=False)
    except Exception as exc:
        msg = f"Failed to parse CSV '{filename}': {exc}"
        _log_sync(db, sync_type, fallback_target_date, "FAILED", 0, msg)
        raise ValueError(msg) from exc

    df.columns = [str(col).strip().upper() for col in df.columns]
    missing = sorted(REQUIRED_COLUMNS - set(df.columns))
    if missing:
        msg = (
            f"Invalid Bhavcopy CSV '{filename}'. Missing columns: {', '.join(missing)}"
        )
        _log_sync(db, sync_type, fallback_target_date, "FAILED", 0, msg)
        raise ValueError(msg)

    for col in df.columns:
        df[col] = df[col].map(_clean_str)

    eq_df = df[df["SERIES"] == "EQ"].copy()
    if eq_df.empty:
        msg = f"No SERIES == 'EQ' rows found in '{filename}'."
        _log_sync(db, sync_type, fallback_target_date, "FAILED", 0, msg)
        raise ValueError(msg)

    rows_by_key: dict[tuple[date, str], dict] = {}
    for _, row in eq_df.iterrows():
        symbol = row["SYMBOL"].upper()
        if not symbol:
            continue

        trade_dt = _parse_trade_date(row["DATE1"])
        open_px = _parse_optional_float(row["OPEN_PRICE"])
        high_px = _parse_optional_float(row["HIGH_PRICE"])
        low_px = _parse_optional_float(row["LOW_PRICE"])
        close_px = _parse_optional_float(row["CLOSE_PRICE"])
        prev_close_px = _parse_optional_float(row["PREV_CLOSE"])
        volume = _parse_optional_int(row["TTL_TRD_QNTY"])

        if None in (open_px, high_px, low_px, close_px, prev_close_px, volume):
            continue

        rows_by_key[(trade_dt, symbol)] = {
            "trade_date": trade_dt,
            "symbol": symbol,
            "series": "EQ",
            "open": open_px,
            "high": high_px,
            "low": low_px,
            "close": close_px,
            "prev_close": prev_close_px,
            "volume": volume,
            "turnover_lakhs": _parse_optional_float(row["TURNOVER_LACS"]),
            "delivery_qty": _parse_optional_int(row["DELIV_QTY"]),
            "delivery_pct": _parse_optional_float(row["DELIV_PER"]),
        }

    rows = list(rows_by_key.values())
    if not rows:
        msg = f"No valid EQ OHLCV rows found in '{filename}'."
        _log_sync(db, sync_type, fallback_target_date, "FAILED", 0, msg)
        raise ValueError(msg)

    latest_dt = max(item["trade_date"] for item in rows)
    safe_name = Path(filename).name or f"sec_bhavdata_full_{latest_dt.strftime('%d%m%Y')}.csv"
    saved_file = BHAVCOPY_DIR / safe_name
    saved_file.write_bytes(raw_bytes)

    ingested = _upsert_bhavcopy_rows(db, rows)
    msg = f"Ingested {ingested} EQ rows from {safe_name} for {latest_dt.isoformat()}."
    _log_sync(db, sync_type, latest_dt, "SUCCESS", ingested, msg)

    return BhavcopyIngestResult(
        status="SUCCESS",
        target_date=latest_dt,
        rows_ingested=ingested,
        saved_path=str(saved_file),
        message=msg,
    )


def fetch_bhavcopy_for_date(db: Session, target_date: date) -> BhavcopyIngestResult:
    """Attempt to download NSE sec_bhavdata_full CSV for a given date without crashing on NSE blocks."""
    ddmmyyyy = target_date.strftime("%d%m%Y")
    filename = f"sec_bhavdata_full_{ddmmyyyy}.csv"
    url = f"https://nsearchives.nseindia.com/products/content/{filename}"

    session = requests.Session()
    session.headers.update(NSE_HEADERS)

    try:
        response = session.get(url, timeout=15)
    except requests.RequestException as exc:
        msg = (
            f"NSE auto-fetch failed for {target_date.isoformat()} ({exc}). "
            f"Please download {filename} from NSE and upload the CSV manually."
        )
        _log_sync(db, "BHAVCOPY_FETCH", target_date, "FAILED", 0, msg)
        return BhavcopyIngestResult(
            status="FAILED",
            target_date=target_date,
            rows_ingested=0,
            saved_path=None,
            message=msg,
        )

    if response.status_code != 200 or not response.content:
        msg = (
            f"NSE returned HTTP {response.status_code} for {filename}. "
            "NSE blocks automated downloads or data is not published yet — please upload the CSV manually."
        )
        _log_sync(db, "BHAVCOPY_FETCH", target_date, "FAILED", 0, msg)
        return BhavcopyIngestResult(
            status="FAILED",
            target_date=target_date,
            rows_ingested=0,
            saved_path=None,
            message=msg,
        )

    content_type = response.headers.get("Content-Type", "").lower()
    preview = response.content[:256].decode("utf-8", errors="ignore").lstrip().lower()
    if "html" in content_type or preview.startswith("<!doctype") or preview.startswith("<html"):
        msg = (
            f"NSE returned an HTML challenge page instead of {filename}. "
            "Please download the CSV in your browser and upload it manually."
        )
        _log_sync(db, "BHAVCOPY_FETCH", target_date, "FAILED", 0, msg)
        return BhavcopyIngestResult(
            status="FAILED",
            target_date=target_date,
            rows_ingested=0,
            saved_path=None,
            message=msg,
        )

    try:
        return ingest_bhavcopy_csv(
            db=db,
            raw_bytes=response.content,
            filename=filename,
            sync_type="BHAVCOPY_FETCH",
            fallback_target_date=target_date,
        )
    except ValueError as exc:
        return BhavcopyIngestResult(
            status="FAILED",
            target_date=target_date,
            rows_ingested=0,
            saved_path=None,
            message=str(exc),
        )
