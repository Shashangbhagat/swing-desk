from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Trade, TradeStatus
from app.services.journal import (
    build_closed_trades_csv,
    close_open_trade,
    estimate_delivery_charges,
    get_journal_summary,
    get_open_trades_with_metrics,
    record_partial_exit,
    trail_open_trade_stop,
)

router = APIRouter(prefix="/api/journal", tags=["journal"])


class ChargesBreakdownOut(BaseModel):
    buy_value: float
    sell_value: float
    total_turnover: float
    brokerage: float
    stt: float
    exchange_txn_charge: float
    sebi_fee: float
    stamp_duty: float
    gst: float
    dp_charge: float
    total: float


class OpenTradeEnrichedOut(BaseModel):
    id: int
    symbol: str
    sector: str
    setup_type: str
    secondary_setups: Optional[str] = None
    entry_price: float
    initial_stop_loss: float
    stop_loss: float
    target_price: float
    quantity: int
    entry_date: date
    notes: Optional[str] = None
    exit_mode: str = "FIXED_OCO"
    partial_exit_qty: Optional[int] = None
    partial_exit_price: Optional[float] = None
    partial_exit_date: Optional[str] = None
    remaining_qty: int
    trail_ema: int = 20
    trail_ema_value: Optional[float] = None
    latest_close: Optional[float] = None
    trail_alert: bool = False
    current_price: float
    price_as_of: Optional[date] = None
    price_source: str
    unrealized_pnl: float
    unrealized_r: float
    trading_days_held: int
    management_signal: str
    breakeven_price: float


class ClosedTradeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    symbol: str
    sector: str
    setup_type: str
    secondary_setups: Optional[str] = None
    status: TradeStatus
    entry_price: float
    initial_stop_loss: Optional[float] = None
    stop_loss: float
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
    gross_pnl: Optional[float] = None
    net_pnl: Optional[float] = None
    r_multiple: Optional[float] = None
    exit_reason: Optional[str] = None
    entry_date: date
    exit_date: Optional[date] = None
    notes: Optional[str] = None


class SetupBreakdownOut(BaseModel):
    setup_type: str
    count: int
    wins: int
    win_rate_pct: float
    net_pnl: float
    avg_r: float


class EquityCurvePointOut(BaseModel):
    exit_date: str
    symbol: str
    trade_net_pnl: float
    cumulative_net_pnl: float


class JournalSummaryOut(BaseModel):
    month: str
    portfolio_capital: float
    monthly_breaker_pct: float
    month_net_pnl: float
    monthly_drawdown_pct: float
    breaker_triggered: bool
    breaker_limit_rupees: float
    total_trades: int
    wins: int
    losses: int
    win_rate_pct: float
    total_gross_pnl: float
    total_charges: float
    total_net_pnl: float
    avg_r: float
    avg_win_r: float
    avg_loss_r: float
    expectancy_r: float
    profit_factor: Optional[float] = None
    trades_to_review_milestone: int
    setup_breakdown: list[SetupBreakdownOut]
    equity_curve: list[EquityCurvePointOut]


class TrailStopRequest(BaseModel):
    stop_loss: float = Field(gt=0)


class PartialExitRequest(BaseModel):
    partial_exit_qty: int = Field(gt=0)
    partial_exit_price: float = Field(gt=0)
    partial_exit_date: str = Field(min_length=8, max_length=16)


class CloseTradeRequest(BaseModel):
    exit_price: float = Field(gt=0)
    exit_date: Optional[date] = None
    exit_reason: str = Field(default="MANUAL", max_length=32)
    charges: Optional[float] = Field(default=None, ge=0)
    notes: Optional[str] = None


@router.get("/summary", response_model=JournalSummaryOut)
def read_journal_summary(
    month: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
) -> JournalSummaryOut:
    """Return monthly drawdown breaker status and closed-trade expectancy metrics."""
    res = get_journal_summary(db, month=month)
    return JournalSummaryOut.model_validate(res, from_attributes=True)


@router.get("/open", response_model=list[OpenTradeEnrichedOut])
def list_open_trades(db: Session = Depends(get_db)) -> list[OpenTradeEnrichedOut]:
    """Return all OPEN trades enriched with latest cached price, R-multiple, and management signals."""
    rows = get_open_trades_with_metrics(db)
    return [OpenTradeEnrichedOut.model_validate(r, from_attributes=True) for r in rows]


@router.get("/closed", response_model=list[ClosedTradeOut])
def list_closed_trades(
    sector: Optional[str] = Query(default=None),
    setup_type: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> list[ClosedTradeOut]:
    """Return CLOSED trades ordered newest exit_date first."""
    query = db.query(Trade).filter(Trade.status == TradeStatus.CLOSED)
    if sector and sector.strip():
        query = query.filter(Trade.sector == sector.strip())
    if setup_type and setup_type.strip():
        query = query.filter(Trade.setup_type == setup_type.strip().upper())

    rows = query.order_by(Trade.exit_date.desc(), Trade.id.desc()).all()
    return [ClosedTradeOut.model_validate(r) for r in rows]


@router.get("/estimate-charges", response_model=ChargesBreakdownOut)
def estimate_charges(
    buy_price: float = Query(gt=0),
    sell_price: float = Query(gt=0),
    qty: int = Query(ge=0),
    partial_exit_qty: Optional[int] = Query(default=None, ge=1),
    partial_exit_price: Optional[float] = Query(default=None, gt=0),
    total_buy_qty: Optional[int] = Query(default=None, ge=1),
) -> ChargesBreakdownOut:
    """Estimate Indian NSE cash equity delivery statutory & DP charges (single or 2-leg exit)."""
    res = estimate_delivery_charges(
        buy_price=buy_price,
        sell_price=sell_price,
        qty=qty,
        partial_exit_qty=partial_exit_qty,
        partial_exit_price=partial_exit_price,
        total_buy_qty=total_buy_qty,
    )
    return ChargesBreakdownOut.model_validate(res, from_attributes=True)


@router.patch("/open/{trade_id}/stop", response_model=ClosedTradeOut)
def update_open_trade_stop(
    trade_id: int,
    payload: TrailStopRequest,
    db: Session = Depends(get_db),
) -> ClosedTradeOut:
    """Trail an OPEN trade's stop-loss upward (rejects downward widening)."""
    try:
        trade = trail_open_trade_stop(db, trade_id=trade_id, new_stop_loss=payload.stop_loss)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return ClosedTradeOut.model_validate(trade)


@router.post("/trades/{trade_id}/partial-exit", response_model=ClosedTradeOut)
def partial_exit_trade(
    trade_id: int,
    payload: PartialExitRequest,
    db: Session = Depends(get_db),
) -> ClosedTradeOut:
    """Book a partial exit on an OPEN trade and automatically raise stop-loss to breakeven."""
    try:
        trade = record_partial_exit(
            db=db,
            trade_id=trade_id,
            partial_exit_qty=payload.partial_exit_qty,
            partial_exit_price=payload.partial_exit_price,
            partial_exit_date=payload.partial_exit_date,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return ClosedTradeOut.model_validate(trade)


@router.post("/open/{trade_id}/close", response_model=ClosedTradeOut)
def close_trade(
    trade_id: int,
    payload: CloseTradeRequest,
    db: Session = Depends(get_db),
) -> ClosedTradeOut:
    """Close an OPEN trade with realized P&L, delivery charges, and R-multiple."""
    try:
        trade = close_open_trade(
            db=db,
            trade_id=trade_id,
            exit_price=payload.exit_price,
            exit_date=payload.exit_date,
            exit_reason=payload.exit_reason,
            charges=payload.charges,
            notes=payload.notes,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return ClosedTradeOut.model_validate(trade)


@router.get("/export-csv")
def export_closed_trades_csv(db: Session = Depends(get_db)) -> StreamingResponse:
    """Stream all closed trades as a downloadable CSV."""
    csv_text = build_closed_trades_csv(db)
    return StreamingResponse(
        iter([csv_text]),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="swing_desk_closed_trades.csv"'
        },
    )
