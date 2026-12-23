from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import WatchlistItem, utc_now
from app.routers.risk import RiskFlagDetailOut
from app.services.screener import (
    get_stock_chart_data,
    run_screener_scan,
    sync_watchlist_bars,
)

router = APIRouter(prefix="/api/screener", tags=["screener"])


class WatchlistItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    symbol: str
    sector: str
    is_active: bool
    added_at: datetime


class WatchlistCreate(BaseModel):
    symbol: str = Field(min_length=1, max_length=32)
    sector: str = Field(min_length=1, max_length=64)


class WatchlistSyncOut(BaseModel):
    synced: int
    failed: int
    failed_symbols: list[str]
    total_bars: int
    message: str


class SetupMatchDetailOut(BaseModel):
    suggested_entry: float
    suggested_stop: float
    stop_dist_pct: float
    meta: Optional[dict] = None


class ScreenerCandidateOut(BaseModel):
    symbol: str
    sector: str
    in_focus_sector: bool
    setup_type: str
    setup_types: list[str]
    setup_count: int
    setup_details: dict[str, SetupMatchDetailOut]
    as_of_date: date
    close: float
    day_change_pct: float
    ema_20: float
    ema_50: float
    atr_14: float
    avg_turnover_20d_cr: float
    turnover_source: str
    delivery_pct: Optional[float] = None
    avg_delivery_pct_20d: Optional[float] = None
    delivery_ratio: Optional[float] = None
    delivery_spike: Optional[bool] = None
    suggested_entry: float
    suggested_stop: float
    stop_dist_pct: float
    note: str
    risk_status: str
    risk_flags: list[RiskFlagDetailOut]
    earnings_date: Optional[date] = None
    days_to_earnings: Optional[int] = None
    is_asm_gsm: bool = False
    sector_open_count: int = 0
    rs_vs_nifty: Optional[float] = None
    rs_vs_sector: Optional[float] = None
    rs_percentile: Optional[int] = None
    pattern_meta: Optional[dict] = None


class MissingBarsItemOut(BaseModel):
    symbol: str
    sector: str
    bars_count: int


class ScreenerScanResponse(BaseModel):
    as_of_date: Optional[date] = None
    focus_sectors: list[str]
    scanned_count: int
    passed_filters_count: int
    matches: list[ScreenerCandidateOut]
    missing_bars: list[MissingBarsItemOut]


class StockChartBarOut(BaseModel):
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


class StockChartResponse(BaseModel):
    symbol: str
    bars: list[StockChartBarOut]


def _normalize_symbol(raw: str) -> str:
    cleaned = raw.strip().upper()
    if cleaned.endswith(".NS"):
        cleaned = cleaned[:-3]
    elif cleaned.endswith(".BO"):
        cleaned = cleaned[:-3]
    return cleaned.strip()


@router.get("/watchlist", response_model=list[WatchlistItemOut])
def list_watchlist(db: Session = Depends(get_db)) -> list[WatchlistItem]:
    """Return all configured watchlist symbols ordered alphabetically."""
    return db.query(WatchlistItem).order_by(WatchlistItem.symbol.asc()).all()


@router.post("/watchlist", response_model=WatchlistItemOut, status_code=201)
def add_watchlist_item(
    payload: WatchlistCreate, db: Session = Depends(get_db)
) -> WatchlistItem:
    """Add a stock symbol to the screener watchlist."""
    symbol = _normalize_symbol(payload.symbol)
    if not symbol:
        raise HTTPException(status_code=400, detail="Symbol cannot be empty.")

    sector = payload.sector.strip() or "Other"
    existing = db.query(WatchlistItem).filter(WatchlistItem.symbol == symbol).first()
    if existing:
        if existing.is_active:
            raise HTTPException(
                status_code=409,
                detail=f"Symbol '{symbol}' is already in the watchlist.",
            )
        existing.is_active = True
        existing.sector = sector
        existing.added_at = utc_now()
        db.commit()
        db.refresh(existing)
        return existing

    item = WatchlistItem(
        symbol=symbol,
        sector=sector,
        is_active=True,
        added_at=utc_now(),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.delete("/watchlist/{symbol}")
def delete_watchlist_item(symbol: str, db: Session = Depends(get_db)) -> dict:
    """Remove a symbol from the screener watchlist."""
    cleaned = _normalize_symbol(symbol)
    existing = db.query(WatchlistItem).filter(WatchlistItem.symbol == cleaned).first()
    if not existing:
        raise HTTPException(
            status_code=404, detail=f"Symbol '{cleaned}' not found in watchlist."
        )
    db.delete(existing)
    db.commit()
    return {"deleted": cleaned}


@router.post("/sync-bars", response_model=WatchlistSyncOut)
def sync_bars(db: Session = Depends(get_db)) -> WatchlistSyncOut:
    """Sync 1Y daily OHLCV bars for all active watchlist symbols."""
    res = sync_watchlist_bars(db)
    return WatchlistSyncOut.model_validate(res, from_attributes=True)


@router.get("/scan", response_model=ScreenerScanResponse)
def scan_setups(
    setup: str = Query(default="ALL"),
    match_mode: Literal["ANY", "ALL"] = Query(default="ANY"),
    min_setups: int = Query(default=1, ge=1, le=4),
    focus_only: bool = Query(default=False),
    delivery_only: bool = Query(default=False),
    leaders_only: bool = Query(default=False),
    min_price: float = Query(default=100.0, ge=0.0),
    min_turnover_cr: float = Query(default=10.0, ge=0.0),
    include_all: bool = Query(default=False),
    hide_blocked: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> ScreenerScanResponse:
    """Run universal trend/liquidity filters and multi-setup detectors across the watchlist."""
    res = run_screener_scan(
        db=db,
        setup=setup,
        match_mode=match_mode,
        min_setups=min_setups,
        focus_only=focus_only,
        delivery_only=delivery_only,
        leaders_only=leaders_only,
        min_price=min_price,
        min_turnover_cr=min_turnover_cr,
        include_all=include_all,
        hide_blocked=hide_blocked,
    )
    return ScreenerScanResponse.model_validate(res, from_attributes=True)


@router.get("/chart/{symbol}", response_model=StockChartResponse)
def get_stock_chart(
    symbol: str,
    days: int = Query(default=120, ge=10, le=365),
    db: Session = Depends(get_db),
) -> StockChartResponse:
    """Return daily OHLCV bars and 20/50 EMAs for a watchlist stock."""
    try:
        res = get_stock_chart_data(db=db, symbol=symbol, days=days)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    return StockChartResponse.model_validate(res, from_attributes=True)
