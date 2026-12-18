from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import date, datetime
import io
from typing import Optional

import pandas as pd
from sqlalchemy.orm import Session
import yfinance as yf

from app.models import DataSyncLog, RiskFlag, Trade, TradeStatus, WatchlistItem, utc_now


@dataclass
class RiskFlagDetail:
    code: str
    severity: str  # BLOCK | WARN
    label: str
    detail: str


@dataclass
class StockRiskEvaluation:
    symbol: str
    sector: Optional[str]
    risk_status: str  # CLEAR | CAUTION | BLOCKED
    flags: list[RiskFlagDetail]
    is_asm_gsm: bool
    surveillance_stage: Optional[str]
    earnings_date: Optional[date]
    days_to_earnings: Optional[int]
    circuit_risk: bool
    sector_open_count: int
    sector_open_symbols: list[str]


@dataclass
class EarningsSyncResult:
    checked: int
    updated: int
    skipped: int
    failed: int
    message: str


@dataclass
class AsmGsmImportResult:
    rows_ingested: int
    symbols: list[str]
    message: str


def normalize_symbol(raw: str) -> str:
    cleaned = raw.strip().upper()
    if cleaned.endswith(".NS") or cleaned.endswith(".BO"):
        cleaned = cleaned[:-3]
    return cleaned.strip()


def get_sector_exposure(db: Session) -> dict[str, dict]:
    """Map sector -> {count, symbols} across currently OPEN trades."""
    open_trades = (
        db.query(Trade).filter(Trade.status == TradeStatus.OPEN).all()
    )
    exposure: dict[str, dict] = {}
    for trade in open_trades:
        bucket = exposure.setdefault(trade.sector, {"count": 0, "symbols": []})
        bucket["count"] += 1
        bucket["symbols"].append(trade.symbol)
    return exposure


def _parse_calendar_date(raw_cal: object) -> Optional[date]:
    if raw_cal is None:
        return None

    candidates: list[object] = []
    if isinstance(raw_cal, dict):
        for key, val in raw_cal.items():
            if "earning" in str(key).lower():
                if isinstance(val, (list, tuple)):
                    candidates.extend(val)
                else:
                    candidates.append(val)
    elif isinstance(raw_cal, pd.DataFrame) and not raw_cal.empty:
        for idx_label in raw_cal.index:
            if "earning" in str(idx_label).lower():
                row_vals = raw_cal.loc[idx_label]
                if hasattr(row_vals, "tolist"):
                    candidates.extend(row_vals.tolist())
                else:
                    candidates.append(row_vals)
        for col_label in raw_cal.columns:
            if "earning" in str(col_label).lower():
                candidates.extend(raw_cal[col_label].tolist())

    parsed_dates: list[date] = []
    for item in candidates:
        if item is None or (isinstance(item, float) and pd.isna(item)):
            continue
        if isinstance(item, datetime):
            parsed_dates.append(item.date())
        elif isinstance(item, date):
            parsed_dates.append(item)
        else:
            try:
                ts = pd.to_datetime(item, errors="coerce")
                if ts is not pd.NaT and not pd.isna(ts):
                    parsed_dates.append(ts.date())
            except Exception:
                continue

    if not parsed_dates:
        return None

    today = date.today()
    upcoming = sorted(d for d in parsed_dates if d >= today)
    return upcoming[0] if upcoming else sorted(parsed_dates)[-1]


def _fetch_single_earnings_date(symbol: str) -> tuple[str, Optional[date], bool]:
    try:
        cal = yf.Ticker(f"{symbol}.NS").calendar
        parsed = _parse_calendar_date(cal)
        return symbol, parsed, parsed is not None
    except Exception:
        return symbol, None, False


def sync_earnings_dates(db: Session) -> EarningsSyncResult:
    """Fetch upcoming earnings dates via yfinance for active watchlist items without overwriting MANUAL dates."""
    items = (
        db.query(WatchlistItem)
        .filter(WatchlistItem.is_active.is_(True))
        .order_by(WatchlistItem.symbol.asc())
        .all()
    )
    checked = len(items)
    if checked == 0:
        return EarningsSyncResult(
            checked=0,
            updated=0,
            skipped=0,
            failed=0,
            message="No active watchlist symbols to check.",
        )

    existing_map: dict[str, RiskFlag] = {
        rf.symbol: rf for rf in db.query(RiskFlag).all()
    }

    symbols_to_fetch: list[str] = []
    skipped = 0
    for item in items:
        existing = existing_map.get(item.symbol)
        if existing and existing.earnings_source == "MANUAL":
            skipped += 1
        else:
            symbols_to_fetch.append(item.symbol)

    fetched_dates: dict[str, Optional[date]] = {}
    failed = 0

    if symbols_to_fetch:
        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = [
                pool.submit(_fetch_single_earnings_date, sym)
                for sym in symbols_to_fetch
            ]
            for fut in as_completed(futures):
                sym, parsed_dt, ok = fut.result()
                if ok and parsed_dt is not None:
                    fetched_dates[sym] = parsed_dt
                else:
                    failed += 1

    now = utc_now()
    updated = 0
    for sym, parsed_dt in fetched_dates.items():
        if parsed_dt is None:
            continue
        row = existing_map.get(sym)
        if row is None:
            row = RiskFlag(
                symbol=sym,
                is_asm_gsm=False,
                circuit_risk=False,
                earnings_date=parsed_dt,
                earnings_source="YFINANCE",
                earnings_updated_at=now,
                updated_at=now,
            )
            db.add(row)
        else:
            row.earnings_date = parsed_dt
            row.earnings_source = "YFINANCE"
            row.earnings_updated_at = now
            row.updated_at = now
        updated += 1

    message = (
        f"Checked {checked} symbols: updated {updated} earnings dates, "
        f"skipped {skipped} manual overrides, {failed} unavailable."
    )
    db.add(
        DataSyncLog(
            sync_type="EARNINGS_SYNC",
            target_date=date.today(),
            status="SUCCESS",
            rows_ingested=updated,
            message=message[:500],
            created_at=now,
        )
    )
    db.commit()

    return EarningsSyncResult(
        checked=checked,
        updated=updated,
        skipped=skipped,
        failed=failed,
        message=message,
    )


def import_asm_gsm_csv(db: Session, raw_bytes: bytes) -> AsmGsmImportResult:
    """Parse an ASM/GSM surveillance CSV and flag matching symbols in risk_flags."""
    try:
        df = pd.read_csv(io.BytesIO(raw_bytes), dtype=str, keep_default_na=False)
    except Exception as exc:
        raise ValueError(f"Failed to parse ASM/GSM CSV: {exc}") from exc

    df.columns = [str(col).strip().upper() for col in df.columns]
    symbol_col: Optional[str] = None
    if "SYMBOL" in df.columns:
        symbol_col = "SYMBOL"
    else:
        for col in df.columns:
            if "SYMBOL" in col or "SECURITY" in col:
                symbol_col = col
                break

    if not symbol_col:
        raise ValueError(
            "CSV must include a SYMBOL (or SECURITY) column."
        )

    stage_col: Optional[str] = None
    for col in df.columns:
        if "STAGE" in col or "SURVEILLANCE" in col or "CATEGORY" in col:
            stage_col = col
            break

    now = utc_now()
    existing_map: dict[str, RiskFlag] = {
        rf.symbol: rf for rf in db.query(RiskFlag).all()
    }
    flagged_symbols: list[str] = []

    for _, row in df.iterrows():
        sym = normalize_symbol(str(row[symbol_col]))
        if not sym:
            continue
        stage = str(row[stage_col]).strip() if stage_col else ""
        stage_val = stage if stage else "ASM/GSM"

        rf = existing_map.get(sym)
        if rf is None:
            rf = RiskFlag(
                symbol=sym,
                is_asm_gsm=True,
                surveillance_stage=stage_val[:32],
                circuit_risk=False,
                updated_at=now,
            )
            db.add(rf)
            existing_map[sym] = rf
        else:
            rf.is_asm_gsm = True
            rf.surveillance_stage = stage_val[:32]
            rf.updated_at = now
        flagged_symbols.append(sym)

    unique_symbols = sorted(set(flagged_symbols))
    message = f"Flagged {len(unique_symbols)} symbol(s) as ASM/GSM from CSV."
    db.add(
        DataSyncLog(
            sync_type="ASM_GSM_UPLOAD",
            target_date=date.today(),
            status="SUCCESS" if unique_symbols else "FAILED",
            rows_ingested=len(unique_symbols),
            message=message[:500],
            created_at=now,
        )
    )
    db.commit()

    return AsmGsmImportResult(
        rows_ingested=len(unique_symbols),
        symbols=unique_symbols,
        message=message,
    )


def evaluate_stock_risk(
    db: Session,
    symbol: str,
    sector: Optional[str] = None,
    earnings_window_days: int = 10,
    exposure_map: Optional[dict[str, dict]] = None,
    risk_flag_row: Optional[RiskFlag] = None,
    lookup_risk_flag: bool = True,
) -> StockRiskEvaluation:
    """Evaluate ASM/GSM, upcoming earnings, sector clustering, and circuit risk for a stock."""
    clean_symbol = normalize_symbol(symbol)

    resolved_sector = sector.strip() if sector else None
    if not resolved_sector:
        wl = (
            db.query(WatchlistItem)
            .filter(WatchlistItem.symbol == clean_symbol)
            .first()
        )
        if wl:
            resolved_sector = wl.sector

    rf = risk_flag_row
    if rf is None and lookup_risk_flag:
        rf = db.query(RiskFlag).filter(RiskFlag.symbol == clean_symbol).first()

    if exposure_map is None:
        exposure_map = get_sector_exposure(db)

    flags: list[RiskFlagDetail] = []
    is_asm_gsm = bool(rf.is_asm_gsm) if rf else False
    surveillance_stage = rf.surveillance_stage if rf else None
    earnings_date = rf.earnings_date if rf else None
    circuit_risk = bool(rf.circuit_risk) if rf else False

    if is_asm_gsm:
        stage_suffix = f" ({surveillance_stage})" if surveillance_stage else ""
        flags.append(
            RiskFlagDetail(
                code="ASM_GSM",
                severity="BLOCK",
                label=f"ASM/GSM{stage_suffix}",
                detail="Stock is flagged under NSE ASM/GSM surveillance exclusions.",
            )
        )

    days_to_earnings: Optional[int] = None
    earnings_within_window = False
    if earnings_date is not None:
        days_to_earnings = (earnings_date - date.today()).days
        if 0 <= days_to_earnings <= earnings_window_days:
            earnings_within_window = True
            label = (
                "Earnings Today"
                if days_to_earnings == 0
                else f"Earnings in {days_to_earnings}d"
            )
            flags.append(
                RiskFlagDetail(
                    code="UPCOMING_EARNINGS",
                    severity="BLOCK",
                    label=label,
                    detail=f"Earnings scheduled on {earnings_date.isoformat()} (within {earnings_window_days}d window).",
                )
            )

    sector_bucket = exposure_map.get(resolved_sector, {}) if resolved_sector else {}
    sector_open_count = int(sector_bucket.get("count", 0))
    sector_open_symbols = list(sector_bucket.get("symbols", []))

    if sector_open_count >= 2:
        flags.append(
            RiskFlagDetail(
                code="SECTOR_CLUSTER",
                severity="WARN",
                label=f"Sector {sector_open_count}/2",
                detail=(
                    f"{resolved_sector} already has {sector_open_count} OPEN trade(s): "
                    f"{', '.join(sector_open_symbols)}."
                ),
            )
        )

    if circuit_risk:
        flags.append(
            RiskFlagDetail(
                code="CIRCUIT_RISK",
                severity="WARN",
                label="Circuit Risk",
                detail="Manually flagged for tight price-band / repeated circuit hits.",
            )
        )

    if is_asm_gsm or earnings_within_window:
        risk_status = "BLOCKED"
    elif sector_open_count >= 2 or circuit_risk:
        risk_status = "CAUTION"
    else:
        risk_status = "CLEAR"

    return StockRiskEvaluation(
        symbol=clean_symbol,
        sector=resolved_sector,
        risk_status=risk_status,
        flags=flags,
        is_asm_gsm=is_asm_gsm,
        surveillance_stage=surveillance_stage,
        earnings_date=earnings_date,
        days_to_earnings=days_to_earnings,
        circuit_risk=circuit_risk,
        sector_open_count=sector_open_count,
        sector_open_symbols=sector_open_symbols,
    )
