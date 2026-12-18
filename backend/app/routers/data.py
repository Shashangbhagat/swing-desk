from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import BhavcopyRecord, DailyBar, DataSyncLog
from app.services.bhavcopy import fetch_bhavcopy_for_date, ingest_bhavcopy_csv
from app.services.market_data import sync_market_indices

router = APIRouter(prefix="/api/data", tags=["data"])


class IndexCountOut(BaseModel):
    symbol: str
    display_name: str
    bar_count: int
    latest_date: Optional[date]


class DataSyncLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sync_type: str
    target_date: Optional[date]
    status: str
    rows_ingested: int
    message: Optional[str]
    created_at: datetime


class DataStatusResponse(BaseModel):
    latest_bhavcopy_date: Optional[date]
    bhavcopy_dates_count: int
    latest_index_date: Optional[date]
    cached_indices_count: int
    index_symbol_counts: list[IndexCountOut]
    recent_logs: list[DataSyncLogOut]


class BhavcopyActionResponse(BaseModel):
    status: str
    target_date: Optional[date]
    rows_ingested: int
    saved_path: Optional[str]
    message: str


class IndexSyncDetailOut(BaseModel):
    symbol: str
    display_name: str
    rows_ingested: int
    latest_date: Optional[date]
    note: Optional[str] = None


class MarketIndicesSyncResponse(BaseModel):
    status: str
    rows_ingested: int
    symbols_synced: int
    latest_date: Optional[date]
    message: str
    details: list[IndexSyncDetailOut]


class DeliveryStatsResponse(BaseModel):
    symbol: str
    latest_trade_date: date
    delivery_pct: Optional[float]
    delivery_qty: Optional[int]
    turnover_lakhs: Optional[float]
    avg_delivery_pct_20d: Optional[float]
    avg_turnover_lakhs_20d: Optional[float]
    avg_delivery_qty_20d: Optional[float]
    sessions_count: int


def _avg_non_null(values: list[Optional[float | int]]) -> Optional[float]:
    valid = [float(v) for v in values if v is not None]
    if not valid:
        return None
    return round(sum(valid) / len(valid), 2)


@router.get("/status", response_model=DataStatusResponse)
def get_data_status(db: Session = Depends(get_db)) -> DataStatusResponse:
    """Return cache coverage summary and the last 10 data sync logs."""
    latest_bhavcopy_date = db.query(func.max(BhavcopyRecord.trade_date)).scalar()
    bhavcopy_dates_count = (
        db.query(func.count(func.distinct(BhavcopyRecord.trade_date))).scalar() or 0
    )
    latest_index_date = db.query(func.max(DailyBar.trade_date)).scalar()

    index_rows = (
        db.query(
            DailyBar.symbol,
            func.max(DailyBar.display_name).label("display_name"),
            func.count(DailyBar.id).label("bar_count"),
            func.max(DailyBar.trade_date).label("latest_date"),
        )
        .group_by(DailyBar.symbol)
        .order_by(DailyBar.symbol.asc())
        .all()
    )

    index_symbol_counts = [
        IndexCountOut(
            symbol=row.symbol,
            display_name=row.display_name,
            bar_count=row.bar_count,
            latest_date=row.latest_date,
        )
        for row in index_rows
    ]

    recent_logs = (
        db.query(DataSyncLog)
        .order_by(DataSyncLog.created_at.desc(), DataSyncLog.id.desc())
        .limit(10)
        .all()
    )

    return DataStatusResponse(
        latest_bhavcopy_date=latest_bhavcopy_date,
        bhavcopy_dates_count=bhavcopy_dates_count,
        latest_index_date=latest_index_date,
        cached_indices_count=len(index_symbol_counts),
        index_symbol_counts=index_symbol_counts,
        recent_logs=recent_logs,
    )


@router.post("/bhavcopy/upload", response_model=BhavcopyActionResponse)
async def upload_bhavcopy(
    file: UploadFile = File(...), db: Session = Depends(get_db)
) -> BhavcopyActionResponse:
    """Parse and upsert an uploaded NSE sec_bhavdata_full CSV file."""
    filename = file.filename or "bhavcopy.csv"
    if not filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only .csv files are supported.")

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")

    try:
        result = ingest_bhavcopy_csv(
            db=db,
            raw_bytes=raw_bytes,
            filename=filename,
            sync_type="BHAVCOPY_UPLOAD",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return BhavcopyActionResponse(
        status=result.status,
        target_date=result.target_date,
        rows_ingested=result.rows_ingested,
        saved_path=result.saved_path,
        message=result.message,
    )


@router.post("/bhavcopy/fetch", response_model=BhavcopyActionResponse)
def fetch_bhavcopy(
    trade_date: Optional[date] = Query(default=None),
    db: Session = Depends(get_db),
) -> BhavcopyActionResponse:
    """Attempt auto-downloading NSE sec_bhavdata_full CSV for trade_date (defaults to today)."""
    target = trade_date or date.today()
    result = fetch_bhavcopy_for_date(db=db, target_date=target)
    return BhavcopyActionResponse(
        status=result.status,
        target_date=result.target_date,
        rows_ingested=result.rows_ingested,
        saved_path=result.saved_path,
        message=result.message,
    )


@router.post("/indices/sync", response_model=MarketIndicesSyncResponse)
def sync_indices(db: Session = Depends(get_db)) -> MarketIndicesSyncResponse:
    """Sync 1Y daily OHLCV bars for Indian benchmark and sectoral indices."""
    result = sync_market_indices(db=db)
    return MarketIndicesSyncResponse(
        status=result.status,
        rows_ingested=result.rows_ingested,
        symbols_synced=result.symbols_synced,
        latest_date=result.latest_date,
        message=result.message,
        details=[
            IndexSyncDetailOut(
                symbol=d.symbol,
                display_name=d.display_name,
                rows_ingested=d.rows_ingested,
                latest_date=d.latest_date,
                note=d.note,
            )
            for d in result.details
        ],
    )


@router.get("/bhavcopy/{symbol}/delivery-stats", response_model=DeliveryStatsResponse)
def get_delivery_stats(
    symbol: str, db: Session = Depends(get_db)
) -> DeliveryStatsResponse:
    """Return latest delivery stats and trailing 20-session averages for an EQ symbol."""
    clean_symbol = symbol.strip().upper()
    recent_rows = (
        db.query(BhavcopyRecord)
        .filter(BhavcopyRecord.symbol == clean_symbol)
        .order_by(BhavcopyRecord.trade_date.desc())
        .limit(20)
        .all()
    )
    if not recent_rows:
        raise HTTPException(
            status_code=404,
            detail=f"No Bhavcopy records found for symbol '{clean_symbol}'.",
        )

    total_rows = (
        db.query(func.count(BhavcopyRecord.id))
        .filter(BhavcopyRecord.symbol == clean_symbol)
        .scalar()
        or len(recent_rows)
    )
    latest = recent_rows[0]

    return DeliveryStatsResponse(
        symbol=clean_symbol,
        latest_trade_date=latest.trade_date,
        delivery_pct=latest.delivery_pct,
        delivery_qty=latest.delivery_qty,
        turnover_lakhs=latest.turnover_lakhs,
        avg_delivery_pct_20d=_avg_non_null([r.delivery_pct for r in recent_rows]),
        avg_turnover_lakhs_20d=_avg_non_null([r.turnover_lakhs for r in recent_rows]),
        avg_delivery_qty_20d=_avg_non_null([r.delivery_qty for r in recent_rows]),
        sessions_count=total_rows,
    )
