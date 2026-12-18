from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_db
from app.services.sectors import compute_sector_relative_strength

router = APIRouter(prefix="/api/sectors", tags=["sectors"])


class SectorHistoryPointOut(BaseModel):
    date: str
    sector_norm: float
    nifty_norm: float
    rs_line: float


class BenchmarkMetricsOut(BaseModel):
    symbol: str
    name: str
    latest_close: float
    day_change_pct: float
    ret_1m_pct: float
    ret_3m_pct: float


class FocusSectorOut(BaseModel):
    symbol: str
    name: str
    rank: int
    rs_score: float
    trend_status: str


class SectorRelativeStrengthItemOut(BaseModel):
    rank: int
    symbol: str
    name: str
    latest_close: float
    day_change_pct: float
    ret_1m_pct: float
    ret_3m_pct: float
    rs_1m: float
    rs_3m: float
    rs_ratio_now: float
    rs_score: float
    ema_20: float
    ema_50: float
    trend_status: str
    is_focus_sector: bool
    history_60d: list[SectorHistoryPointOut]


class SectorRelativeStrengthResponse(BaseModel):
    status: str
    message: Optional[str] = None
    as_of_date: Optional[date] = None
    benchmark: Optional[BenchmarkMetricsOut] = None
    focus_sectors: list[FocusSectorOut]
    sectors: list[SectorRelativeStrengthItemOut]


@router.get("/relative-strength", response_model=SectorRelativeStrengthResponse)
def get_sector_relative_strength(
    db: Session = Depends(get_db),
) -> SectorRelativeStrengthResponse:
    """Rank Nifty sectoral indices vs Nifty 50 over 1M and 3M windows."""
    res = compute_sector_relative_strength(db)
    return SectorRelativeStrengthResponse.model_validate(res, from_attributes=True)
