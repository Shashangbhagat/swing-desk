from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import RiskFlag, WatchlistItem, utc_now
from app.services.risk_flags import (
    evaluate_stock_risk,
    get_sector_exposure,
    import_asm_gsm_csv,
    normalize_symbol,
    sync_earnings_dates,
)

router = APIRouter(prefix="/api/risk", tags=["risk"])


class RiskFlagDetailOut(BaseModel):
    code: str
    severity: str
    label: str
    detail: str


class StockRiskCheckResponse(BaseModel):
    symbol: str
    sector: Optional[str] = None
    risk_status: str
    flags: list[RiskFlagDetailOut]
    is_asm_gsm: bool
    surveillance_stage: Optional[str] = None
    earnings_date: Optional[date] = None
    days_to_earnings: Optional[int] = None
    circuit_risk: bool
    sector_open_count: int
    sector_open_symbols: list[str]


class RiskFlagRowOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    symbol: str
    is_asm_gsm: bool
    surveillance_stage: Optional[str] = None
    earnings_date: Optional[date] = None
    earnings_source: Optional[str] = None
    earnings_updated_at: Optional[datetime] = None
    circuit_risk: bool
    notes: Optional[str] = None
    updated_at: datetime


class SectorExposureItemOut(BaseModel):
    sector: str
    open_count: int
    max_allowed: int = 2
    symbols: list[str]


class RiskFlagsListResponse(BaseModel):
    flags: list[RiskFlagRowOut]
    sector_exposure: list[SectorExposureItemOut]


class RiskFlagUpdate(BaseModel):
    is_asm_gsm: Optional[bool] = None
    surveillance_stage: Optional[str] = None
    earnings_date: Optional[date] = None
    circuit_risk: Optional[bool] = None
    notes: Optional[str] = None


class EarningsSyncResponse(BaseModel):
    checked: int
    updated: int
    skipped: int
    failed: int
    message: str


class AsmGsmUploadResponse(BaseModel):
    rows_ingested: int
    symbols: list[str]
    message: str


@router.get("/check/{symbol}", response_model=StockRiskCheckResponse)
def check_stock_risk(
    symbol: str,
    sector: Optional[str] = Query(default=None),
    earnings_window_days: int = Query(default=10, ge=0, le=90),
    db: Session = Depends(get_db),
) -> StockRiskCheckResponse:
    """Evaluate exclusion and caution flags for a single stock symbol."""
    res = evaluate_stock_risk(
        db=db,
        symbol=symbol,
        sector=sector,
        earnings_window_days=earnings_window_days,
    )
    return StockRiskCheckResponse.model_validate(res, from_attributes=True)


@router.get("/flags", response_model=RiskFlagsListResponse)
def list_risk_flags(db: Session = Depends(get_db)) -> RiskFlagsListResponse:
    """Return all risk_flags rows and current open-trade sector exposure."""
    rows = db.query(RiskFlag).order_by(RiskFlag.symbol.asc()).all()
    exposure_map = get_sector_exposure(db)

    watchlist_sectors = {
        row[0]
        for row in db.query(WatchlistItem.sector).distinct().all()
        if row[0]
    }
    all_sectors = sorted(watchlist_sectors | set(exposure_map.keys()))

    sector_exposure = [
        SectorExposureItemOut(
            sector=sec,
            open_count=int(exposure_map.get(sec, {}).get("count", 0)),
            max_allowed=2,
            symbols=list(exposure_map.get(sec, {}).get("symbols", [])),
        )
        for sec in all_sectors
    ]

    return RiskFlagsListResponse(
        flags=[RiskFlagRowOut.model_validate(r) for r in rows],
        sector_exposure=sector_exposure,
    )


@router.put("/flags/{symbol}", response_model=RiskFlagRowOut)
def upsert_risk_flag(
    symbol: str,
    payload: RiskFlagUpdate,
    db: Session = Depends(get_db),
) -> RiskFlagRowOut:
    """Upsert manual ASM/GSM, earnings date, or circuit risk overrides for a symbol."""
    clean_symbol = normalize_symbol(symbol)
    if not clean_symbol:
        raise HTTPException(status_code=400, detail="Symbol cannot be empty.")

    now = utc_now()
    row = db.query(RiskFlag).filter(RiskFlag.symbol == clean_symbol).first()
    if row is None:
        row = RiskFlag(
            symbol=clean_symbol,
            is_asm_gsm=False,
            circuit_risk=False,
            updated_at=now,
        )
        db.add(row)

    fields_set = payload.model_fields_set

    if "is_asm_gsm" in fields_set and payload.is_asm_gsm is not None:
        row.is_asm_gsm = payload.is_asm_gsm
        if not payload.is_asm_gsm and "surveillance_stage" not in fields_set:
            row.surveillance_stage = None
        elif payload.is_asm_gsm and "surveillance_stage" not in fields_set and not row.surveillance_stage:
            row.surveillance_stage = "MANUAL"

    if "surveillance_stage" in fields_set:
        cleaned_stage = (
            payload.surveillance_stage.strip()[:32]
            if payload.surveillance_stage and payload.surveillance_stage.strip()
            else None
        )
        row.surveillance_stage = cleaned_stage

    if "earnings_date" in fields_set:
        if payload.earnings_date is not None:
            row.earnings_date = payload.earnings_date
            row.earnings_source = "MANUAL"
            row.earnings_updated_at = now
        else:
            row.earnings_date = None
            row.earnings_source = None
            row.earnings_updated_at = None

    if "circuit_risk" in fields_set and payload.circuit_risk is not None:
        row.circuit_risk = payload.circuit_risk

    if "notes" in fields_set:
        cleaned_notes = (
            payload.notes.strip()[:500]
            if payload.notes and payload.notes.strip()
            else None
        )
        row.notes = cleaned_notes

    row.updated_at = now
    db.commit()
    db.refresh(row)
    return RiskFlagRowOut.model_validate(row)


@router.post("/earnings/sync", response_model=EarningsSyncResponse)
def sync_earnings(db: Session = Depends(get_db)) -> EarningsSyncResponse:
    """Fetch upcoming earnings dates via yfinance for active watchlist stocks."""
    res = sync_earnings_dates(db)
    return EarningsSyncResponse.model_validate(res, from_attributes=True)


@router.post("/asm-gsm/upload", response_model=AsmGsmUploadResponse)
async def upload_asm_gsm_csv(
    file: UploadFile = File(...), db: Session = Depends(get_db)
) -> AsmGsmUploadResponse:
    """Upload a local ASM/GSM surveillance CSV to flag matching symbols."""
    filename = file.filename or "asm_gsm.csv"
    if not filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only .csv files are supported.")

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")

    try:
        res = import_asm_gsm_csv(db, raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return AsmGsmUploadResponse.model_validate(res, from_attributes=True)
