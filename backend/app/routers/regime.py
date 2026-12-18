from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_db
from app.services.regime import compute_market_regime

router = APIRouter(prefix="/api/regime", tags=["regime"])


class RegimeHistoryPointOut(BaseModel):
    date: str
    close: float
    ema_20: float
    ema_50: float


class IndexRegimeMetricsOut(BaseModel):
    symbol: str
    display_name: str
    as_of_date: date
    close: float
    day_change_pct: float
    ema_20: float
    ema_50: float
    ema_20_slope: float
    ema_50_slope: float
    distance_from_20ema_pct: float
    distance_from_50ema_pct: float
    individual_status: str
    vix_5d_change_pct: Optional[float] = None
    fallback_used: bool = False
    history: list[RegimeHistoryPointOut]


class RegimeSummaryResponse(BaseModel):
    status: str
    label: str
    action: str
    allowed_risk_pct: float
    max_open_positions: int
    reasons: list[str]
    as_of_date: Optional[date]
    nifty_50: Optional[IndexRegimeMetricsOut]
    midcap_150: Optional[IndexRegimeMetricsOut]
    india_vix: Optional[IndexRegimeMetricsOut]


@router.get("/summary", response_model=RegimeSummaryResponse)
def get_regime_summary(db: Session = Depends(get_db)) -> RegimeSummaryResponse:
    """Compute overall market regime and detailed Nifty 50 / Midcap 150 / VIX metrics."""
    res = compute_market_regime(db)
    return RegimeSummaryResponse.model_validate(res, from_attributes=True)
