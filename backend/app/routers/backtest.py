from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.services.backtest import (
    calibrate_auto_plan_profile,
    get_latest_backtest_profile,
    run_backtest,
)

router = APIRouter(prefix="/api/backtest", tags=["backtest"])


class BacktestRunRequest(BaseModel):
    setup_filter: Literal[
        "ALL", "BASE_BREAKOUT", "EMA20_PULLBACK", "VCP", "GAP_UP_PULLBACK"
    ] = "ALL"
    exit_mode: Literal["FIXED_OCO", "PARTIAL_TRAIL"] = "PARTIAL_TRAIL"
    initial_capital: float = Field(default=100000.0, gt=0)
    risk_pct: float = Field(default=1.0, gt=0, le=20.0)
    max_stop_pct: float = Field(default=8.0, gt=0, le=50.0)
    fixed_rr: float = Field(default=2.0, ge=1.0, le=10.0)
    max_open_positions: int = Field(default=6, ge=1, le=20)
    include_charges: bool = True
    regime_filter: bool = True


class BacktestSummaryOut(BaseModel):
    total_trades: int
    wins: int
    losses: int
    win_rate_pct: float
    gross_pnl: float
    total_charges: float
    net_pnl: float
    return_pct: float
    initial_capital: float
    ending_equity: float
    profit_factor: Optional[float] = None
    avg_r: float
    expectancy_r: float
    max_drawdown_pct: float
    avg_holding_days: float


class BacktestSetupBreakdownOut(BaseModel):
    setup_type: str
    count: int
    wins: int
    win_rate_pct: float
    profit_factor: Optional[float] = None
    avg_r: float
    net_pnl: float


class BacktestRegimeBreakdownOut(BaseModel):
    regime: str
    count: int
    wins: int
    win_rate_pct: float
    profit_factor: Optional[float] = None
    avg_r: float
    net_pnl: float


class BacktestEquityPointOut(BaseModel):
    date: str
    equity: float


class BacktestTradeRecordOut(BaseModel):
    symbol: str
    setup_type: str
    regime_at_entry: str
    entry_date: str
    entry_price: float
    exit_date: str
    exit_price: float
    quantity: int
    exit_reason: str
    r_multiple: float
    gross_pnl: float
    charges: float
    net_pnl: float
    holding_days: int


class BacktestRunResponse(BaseModel):
    status: str
    message: str
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    trading_days_replayed: int
    total_signals_generated: int
    summary: BacktestSummaryOut
    by_setup: list[BacktestSetupBreakdownOut]
    by_regime: list[BacktestRegimeBreakdownOut]
    equity_curve: list[BacktestEquityPointOut]
    trades: list[BacktestTradeRecordOut]


@router.post("/run", response_model=BacktestRunResponse)
def execute_backtest(
    payload: BacktestRunRequest, db: Session = Depends(get_db)
) -> BacktestRunResponse:
    """Run an in-memory 1Y historical replay backtest over cached daily_bars."""
    res = run_backtest(
        db=db,
        setup_filter=payload.setup_filter,
        exit_mode=payload.exit_mode,
        initial_capital=payload.initial_capital,
        risk_pct=payload.risk_pct,
        max_stop_pct=payload.max_stop_pct,
        fixed_rr=payload.fixed_rr,
        max_open_positions=payload.max_open_positions,
        include_charges=payload.include_charges,
        regime_filter=payload.regime_filter,
    )
    return BacktestRunResponse.model_validate(res, from_attributes=True)


class CalibrateProfileRequest(BaseModel):
    min_trades: int = Field(default=10, ge=1, le=200)
    initial_capital: float = Field(default=100000.0, gt=0)
    risk_pct: float = Field(default=1.0, gt=0, le=20.0)
    max_stop_pct: float = Field(default=8.0, gt=0, le=50.0)
    fixed_rr: float = Field(default=2.0, ge=1.0, le=10.0)
    max_open_positions: int = Field(default=6, ge=1, le=20)
    include_charges: bool = True
    regime_filter: bool = True


class SetupRecommendedRuleOut(BaseModel):
    status: str
    best_exit_mode: str
    expectancy_r: float
    profit_factor: Optional[float] = None
    total_trades: int
    win_rate_pct: float
    net_pnl: float


class BacktestModeSnapshotOut(BaseModel):
    summary: BacktestSummaryOut
    by_setup: list[BacktestSetupBreakdownOut]


class BacktestProfileOut(BaseModel):
    id: int
    generated_at: str
    window_bars_note: str
    regime_filter: bool
    include_charges: bool
    fixed_oco: BacktestModeSnapshotOut
    partial_trail: BacktestModeSnapshotOut
    recommended_rules: dict[str, SetupRecommendedRuleOut]


class LatestBacktestProfileResponse(BaseModel):
    profile: Optional[BacktestProfileOut] = None


@router.post("/calibrate", response_model=BacktestProfileOut)
def calibrate_backtest_profile(
    payload: CalibrateProfileRequest = CalibrateProfileRequest(),
    db: Session = Depends(get_db),
) -> BacktestProfileOut:
    """Run FIXED_OCO and PARTIAL_TRAIL backtests and persist calibrated Auto-Planner rules."""
    profile = calibrate_auto_plan_profile(
        db=db,
        min_trades=payload.min_trades,
        initial_capital=payload.initial_capital,
        risk_pct=payload.risk_pct,
        max_stop_pct=payload.max_stop_pct,
        fixed_rr=payload.fixed_rr,
        max_open_positions=payload.max_open_positions,
        include_charges=payload.include_charges,
        regime_filter=payload.regime_filter,
    )
    return BacktestProfileOut.model_validate(profile)


@router.get("/profile/latest", response_model=LatestBacktestProfileResponse)
def read_latest_backtest_profile(
    db: Session = Depends(get_db),
) -> LatestBacktestProfileResponse:
    """Return the latest calibrated Auto-Planner backtest profile, or null."""
    profile = get_latest_backtest_profile(db)
    return LatestBacktestProfileResponse(
        profile=BacktestProfileOut.model_validate(profile) if profile else None
    )
