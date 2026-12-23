from datetime import date, datetime, timezone
from enum import Enum
from typing import Optional

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Enum as SAEnum,
    Float,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


def utc_now() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class TradeStatus(str, Enum):
    PLANNED = "PLANNED"
    OPEN = "OPEN"
    CLOSED = "CLOSED"


class AppSettings(Base):
    """Global risk and portfolio configuration."""

    __tablename__ = "app_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    portfolio_capital: Mapped[float] = mapped_column(Float, nullable=False, default=200000.0)
    default_risk_pct: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    monthly_breaker_pct: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )


class Trade(Base):
    """Swing trade lifecycle record."""

    __tablename__ = "trades"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    sector: Mapped[str] = mapped_column(String(64), nullable=False)
    setup_type: Mapped[str] = mapped_column(String(64), nullable=False)
    secondary_setups: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    status: Mapped[TradeStatus] = mapped_column(
        SAEnum(TradeStatus, native_enum=False),
        nullable=False,
        default=TradeStatus.PLANNED,
    )
    entry_price: Mapped[float] = mapped_column(Float, nullable=False)
    stop_loss: Mapped[float] = mapped_column(Float, nullable=False)
    initial_stop_loss: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    trailing_stop: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    target_price: Mapped[float] = mapped_column(Float, nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    exit_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="FIXED_OCO")
    partial_exit_qty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    partial_exit_price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    partial_exit_date: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    remaining_qty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    trail_ema: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    exit_price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    charges: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    gross_pnl: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    net_pnl: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    r_multiple: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    exit_reason: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    entry_date: Mapped[date] = mapped_column(Date, nullable=False)
    exit_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class BhavcopyRecord(Base):
    """Daily NSE Cash Equity (EQ) Bhavcopy with delivery statistics."""

    __tablename__ = "bhavcopy_records"
    __table_args__ = (
        UniqueConstraint("trade_date", "symbol", name="uq_bhavcopy_date_symbol"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    trade_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    series: Mapped[str] = mapped_column(String(8), nullable=False)
    open: Mapped[float] = mapped_column(Float, nullable=False)
    high: Mapped[float] = mapped_column(Float, nullable=False)
    low: Mapped[float] = mapped_column(Float, nullable=False)
    close: Mapped[float] = mapped_column(Float, nullable=False)
    prev_close: Mapped[float] = mapped_column(Float, nullable=False)
    volume: Mapped[int] = mapped_column(Integer, nullable=False)
    turnover_lakhs: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    delivery_qty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    delivery_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)


class DailyBar(Base):
    """Daily OHLCV bars for benchmark and sectoral indices."""

    __tablename__ = "daily_bars"
    __table_args__ = (
        UniqueConstraint("symbol", "trade_date", name="uq_daily_bars_symbol_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(64), nullable=False)
    trade_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    open: Mapped[float] = mapped_column(Float, nullable=False)
    high: Mapped[float] = mapped_column(Float, nullable=False)
    low: Mapped[float] = mapped_column(Float, nullable=False)
    close: Mapped[float] = mapped_column(Float, nullable=False)
    volume: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class DataSyncLog(Base):
    """Audit log for Bhavcopy and market index sync runs."""

    __tablename__ = "data_sync_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    sync_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    rows_ingested: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    message: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class WatchlistItem(Base):
    """Configurable NSE equity watchlist for SW-05 setup screening."""

    __tablename__ = "watchlist_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    symbol: Mapped[str] = mapped_column(
        String(32), unique=True, nullable=False, index=True
    )
    sector: Mapped[str] = mapped_column(String(64), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    added_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class RiskFlag(Base):
    """Per-symbol exclusion and caution flags (ASM/GSM, earnings, circuit risk)."""

    __tablename__ = "risk_flags"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    symbol: Mapped[str] = mapped_column(
        String(32), unique=True, nullable=False, index=True
    )
    is_asm_gsm: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    surveillance_stage: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    earnings_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    earnings_source: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    earnings_updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    circuit_risk: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notes: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )


class BacktestProfile(Base):
    """Cached 1Y historical backtest calibration snapshot for Auto-Planner gating."""

    __tablename__ = "backtest_profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    generated_at: Mapped[str] = mapped_column(String(40), nullable=False)
    window_bars_note: Mapped[str] = mapped_column(
        String(120), nullable=False, default="1Y local daily_bars"
    )
    regime_filter: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    include_charges: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    fixed_oco_json: Mapped[str] = mapped_column(Text, nullable=False)
    partial_trail_json: Mapped[str] = mapped_column(Text, nullable=False)
    recommended_rules_json: Mapped[str] = mapped_column(Text, nullable=False)
