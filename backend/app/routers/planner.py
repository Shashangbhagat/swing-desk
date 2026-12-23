from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Trade, TradeStatus
from app.services.auto_plan import run_auto_plan
from app.services.planner import calculate_trade_plan
from app.services.risk_flags import normalize_symbol

router = APIRouter(prefix="/api/planner", tags=["planner"])


class PlannerCalculateRequest(BaseModel):
    symbol: str = Field(min_length=1, max_length=32)
    sector: Optional[str] = None
    setup_type: str = Field(default="MANUAL", max_length=64)
    entry_price: float = Field(gt=0)
    stop_loss: float = Field(gt=0)
    target_price: float = Field(gt=0)
    portfolio_capital: Optional[float] = Field(default=None, gt=0)
    risk_pct: Optional[float] = Field(default=None, ge=0, le=100)
    exit_mode: Literal["FIXED_OCO", "PARTIAL_TRAIL"] = "FIXED_OCO"


class GttLevelsOut(BaseModel):
    buy_trigger: float
    buy_limit: float
    sl_trigger: float
    sl_limit: float
    target_trigger: float
    target_limit: float


class PlannerRuleCheckOut(BaseModel):
    code: str
    status: str
    label: str
    detail: str


class PlannerCalculateResponse(BaseModel):
    symbol: str
    sector: str
    setup_type: str
    entry_price: float
    stop_loss: float
    initial_stop_loss: Optional[float] = None
    target_price: float
    portfolio_capital: float
    risk_pct: float
    regime_status: str
    regime_label: str
    regime_allowed_risk_pct: float
    open_positions_count: int
    max_open_positions: int
    risk_per_share: float
    reward_per_share: float
    stop_distance_pct: float
    target_distance_pct: float
    rr_ratio: float
    max_gap_entry_price: float
    max_rupee_risk: float
    qty_by_risk: int
    qty_by_cap: int
    recommended_qty: int
    position_value: float
    capital_allocation_pct: float
    actual_rupee_risk: float
    actual_rupee_reward: float
    breakeven_1r_price: float
    trail_2r_price: float
    gtt_levels: GttLevelsOut
    exit_mode: str
    tp1_qty: int
    runner_qty: int
    tp1_price: float
    trail_ema: int
    leg1_gtt_copy: Optional[str] = None
    leg2_gtt_copy: Optional[str] = None
    checks: list[PlannerRuleCheckOut]
    overall_status: str


class PlannerSaveRequest(PlannerCalculateRequest):
    quantity: Optional[int] = Field(default=None, ge=1)
    status: TradeStatus = TradeStatus.PLANNED
    entry_date: Optional[date] = None
    notes: Optional[str] = None
    secondary_setups: Optional[str] = None


class PlannedTradeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    symbol: str
    sector: str
    setup_type: str
    secondary_setups: Optional[str] = None
    status: TradeStatus
    entry_price: float
    stop_loss: float
    initial_stop_loss: Optional[float] = None
    target_price: float
    quantity: int
    exit_mode: str = "FIXED_OCO"
    partial_exit_qty: Optional[int] = None
    partial_exit_price: Optional[float] = None
    partial_exit_date: Optional[str] = None
    remaining_qty: Optional[int] = None
    trail_ema: int = 20
    exit_price: Optional[float] = None
    charges: float
    entry_date: date
    exit_date: Optional[date] = None
    notes: Optional[str] = None


class OpenPlannedTradeRequest(BaseModel):
    entry_price: Optional[float] = Field(default=None, gt=0)
    quantity: Optional[int] = Field(default=None, ge=1)
    entry_date: Optional[date] = None
    notes: Optional[str] = None


class AutoPlanRequest(BaseModel):
    dry_run: bool = True
    max_new_plans: int = Field(default=2, ge=1, le=6)
    default_rr: float = Field(default=2.5, ge=1.5, le=10.0)
    require_focus_sector: bool = True
    require_delivery_spike: bool = False
    use_backtest_profile: bool = True
    auto_select_exit_mode: bool = True


class AutoPlanSelectedItemOut(BaseModel):
    symbol: str
    sector: str
    setup_type: str
    setup_types: list[str]
    secondary_setups: Optional[str] = None
    entry_price: float
    stop_loss: float
    target_price: float
    quantity: int
    position_value: float
    capital_allocation_pct: float
    actual_rupee_risk: float
    actual_rupee_reward: float
    rr_ratio: float
    stop_dist_pct: float
    delivery_spike: Optional[bool] = None
    sector_rs_rank: int
    note: str
    rs_vs_nifty: Optional[float] = None
    rs_vs_sector: Optional[float] = None
    rs_percentile: Optional[int] = None
    chosen_exit_mode: str = "FIXED_OCO"
    backtest_status: Optional[str] = None
    backtest_expectancy_r: Optional[float] = None


class AutoPlanSkippedItemOut(BaseModel):
    symbol: str
    sector: str
    setup_types: list[str]
    code: str
    reason: str
    rs_vs_nifty: Optional[float] = None
    rs_vs_sector: Optional[float] = None
    rs_percentile: Optional[int] = None
    chosen_exit_mode: str = "FIXED_OCO"
    backtest_status: Optional[str] = None
    backtest_expectancy_r: Optional[float] = None


class AutoPlanResponse(BaseModel):
    status: str
    message: str
    dry_run: bool
    regime_status: str
    allowed_risk_pct: float
    remaining_slots: int
    selected: list[AutoPlanSelectedItemOut]
    skipped: list[AutoPlanSkippedItemOut]
    saved_trade_ids: list[int]
    backtest_profile_used: bool = False
    backtest_generated_at: Optional[str] = None


@router.post("/calculate", response_model=PlannerCalculateResponse)
def preview_trade_plan(
    payload: PlannerCalculateRequest, db: Session = Depends(get_db)
) -> PlannerCalculateResponse:
    """Compute position size, Zerodha GTT levels, and Rulebook checks without saving."""
    try:
        res = calculate_trade_plan(
            db=db,
            symbol=payload.symbol,
            sector=payload.sector,
            setup_type=payload.setup_type,
            entry_price=payload.entry_price,
            stop_loss=payload.stop_loss,
            target_price=payload.target_price,
            portfolio_capital=payload.portfolio_capital,
            risk_pct=payload.risk_pct,
            exit_mode=payload.exit_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return PlannerCalculateResponse.model_validate(res, from_attributes=True)


@router.post("/save", response_model=PlannedTradeOut, status_code=201)
def save_trade_plan(
    payload: PlannerSaveRequest, db: Session = Depends(get_db)
) -> PlannedTradeOut:
    """Validate and persist a planned (or directly open) trade to SQLite."""
    if payload.status == TradeStatus.CLOSED:
        raise HTTPException(
            status_code=400, detail="Use Journal to close trades; planner creates PLANNED or OPEN trades."
        )

    try:
        plan = calculate_trade_plan(
            db=db,
            symbol=payload.symbol,
            sector=payload.sector,
            setup_type=payload.setup_type,
            entry_price=payload.entry_price,
            stop_loss=payload.stop_loss,
            target_price=payload.target_price,
            portfolio_capital=payload.portfolio_capital,
            risk_pct=payload.risk_pct,
            exit_mode=payload.exit_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    qty = payload.quantity if payload.quantity is not None else plan.recommended_qty
    if qty <= 0:
        raise HTTPException(
            status_code=400,
            detail="Recommended quantity is 0 (check regime risk % or stop distance). Provide an explicit quantity >= 1 to override.",
        )

    trade = Trade(
        symbol=normalize_symbol(plan.symbol),
        sector=plan.sector,
        setup_type=plan.setup_type,
        secondary_setups=(
            payload.secondary_setups.strip()[:200]
            if payload.secondary_setups and payload.secondary_setups.strip()
            else None
        ),
        status=payload.status,
        entry_price=plan.entry_price,
        stop_loss=plan.stop_loss,
        initial_stop_loss=plan.stop_loss,
        trailing_stop=plan.stop_loss,
        target_price=plan.target_price,
        quantity=qty,
        exit_mode=plan.exit_mode,
        remaining_qty=qty,
        trail_ema=plan.trail_ema,
        charges=0.0,
        entry_date=payload.entry_date or date.today(),
        notes=payload.notes.strip() if payload.notes and payload.notes.strip() else None,
    )
    db.add(trade)
    db.commit()
    db.refresh(trade)
    return PlannedTradeOut.model_validate(trade)


@router.get("/planned", response_model=list[PlannedTradeOut])
def list_planned_trades(db: Session = Depends(get_db)) -> list[PlannedTradeOut]:
    """List all PLANNED trades ordered newest first."""
    rows = (
        db.query(Trade)
        .filter(Trade.status == TradeStatus.PLANNED)
        .order_by(Trade.id.desc())
        .all()
    )
    return [PlannedTradeOut.model_validate(r) for r in rows]


@router.post("/planned/{trade_id}/open", response_model=PlannedTradeOut)
def open_planned_trade(
    trade_id: int,
    payload: OpenPlannedTradeRequest,
    db: Session = Depends(get_db),
) -> PlannedTradeOut:
    """Promote a PLANNED trade to OPEN with optional actual fill price, qty, and date."""
    trade = db.query(Trade).filter(Trade.id == trade_id).first()
    if not trade:
        raise HTTPException(status_code=404, detail=f"Trade #{trade_id} not found.")
    if trade.status != TradeStatus.PLANNED:
        raise HTTPException(
            status_code=400,
            detail=f"Trade #{trade_id} is already {trade.status.value}.",
        )

    if payload.entry_price is not None:
        if payload.entry_price <= trade.stop_loss:
            raise HTTPException(
                status_code=400,
                detail="Actual entry price must remain above the trade's stop-loss.",
            )
        trade.entry_price = round(payload.entry_price, 2)
    if payload.quantity is not None:
        trade.quantity = payload.quantity
        if trade.partial_exit_qty is None:
            trade.remaining_qty = payload.quantity
    if trade.remaining_qty is None:
        trade.remaining_qty = trade.quantity
    if payload.entry_date is not None:
        trade.entry_date = payload.entry_date
    if payload.notes is not None:
        trade.notes = payload.notes.strip() or None

    if trade.initial_stop_loss is None:
        trade.initial_stop_loss = trade.stop_loss
    if trade.trailing_stop is None:
        trade.trailing_stop = trade.stop_loss

    trade.status = TradeStatus.OPEN
    db.commit()
    db.refresh(trade)
    return PlannedTradeOut.model_validate(trade)


@router.delete("/planned/{trade_id}")
def delete_planned_trade(trade_id: int, db: Session = Depends(get_db)) -> dict:
    """Delete a PLANNED trade from the queue."""
    trade = db.query(Trade).filter(Trade.id == trade_id).first()
    if not trade:
        raise HTTPException(status_code=404, detail=f"Trade #{trade_id} not found.")
    if trade.status != TradeStatus.PLANNED:
        raise HTTPException(
            status_code=400,
            detail="Only PLANNED trades can be deleted from the planner queue.",
        )

    db.delete(trade)
    db.commit()
    return {"deleted": trade_id}


@router.post("/auto-plan", response_model=AutoPlanResponse)
def auto_plan_trades(
    payload: AutoPlanRequest, db: Session = Depends(get_db)
) -> AutoPlanResponse:
    """Preview or queue rule-enforced PLANNED trades from top screener setups."""
    res = run_auto_plan(
        db=db,
        dry_run=payload.dry_run,
        max_new_plans=payload.max_new_plans,
        default_rr=payload.default_rr,
        require_focus_sector=payload.require_focus_sector,
        require_delivery_spike=payload.require_delivery_spike,
        use_backtest_profile=payload.use_backtest_profile,
        auto_select_exit_mode=payload.auto_select_exit_mode,
    )
    return AutoPlanResponse.model_validate(res, from_attributes=True)
