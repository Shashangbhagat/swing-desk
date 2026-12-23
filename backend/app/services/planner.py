from dataclasses import dataclass
from datetime import date
import math
from typing import Literal, Optional

from sqlalchemy.orm import Session

from app.models import AppSettings, Trade, TradeStatus, WatchlistItem
from app.services.regime import compute_market_regime
from app.services.risk_flags import evaluate_stock_risk, normalize_symbol


@dataclass
class GttLevels:
    buy_trigger: float
    buy_limit: float
    sl_trigger: float
    sl_limit: float
    target_trigger: float
    target_limit: float


@dataclass
class PlannerRuleCheck:
    code: str
    status: str  # PASS | WARN | FAIL
    label: str
    detail: str


@dataclass
class TradePlanResult:
    symbol: str
    sector: str
    setup_type: str
    entry_price: float
    stop_loss: float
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
    gtt_levels: GttLevels
    exit_mode: str
    tp1_qty: int
    runner_qty: int
    tp1_price: float
    trail_ema: int
    leg1_gtt_copy: Optional[str]
    leg2_gtt_copy: Optional[str]
    checks: list[PlannerRuleCheck]
    overall_status: str  # READY | CAUTION | BLOCKED


def calculate_trade_plan(
    db: Session,
    symbol: str,
    entry_price: float,
    stop_loss: float,
    target_price: float,
    sector: Optional[str] = None,
    setup_type: str = "MANUAL",
    portfolio_capital: Optional[float] = None,
    risk_pct: Optional[float] = None,
    exit_mode: Literal["FIXED_OCO", "PARTIAL_TRAIL"] = "FIXED_OCO",
) -> TradePlanResult:
    """Validate Rulebook Step 5 & 6 constraints, compute share quantity and Zerodha GTT levels."""
    clean_symbol = normalize_symbol(symbol)
    if not clean_symbol:
        raise ValueError("Symbol is required.")
    if entry_price <= 0 or stop_loss <= 0 or target_price <= 0:
        raise ValueError("Entry, stop-loss, and target prices must be positive.")
    if stop_loss >= entry_price:
        raise ValueError("Stop-loss must be strictly below entry price.")
    if target_price <= entry_price:
        raise ValueError("Target price must be strictly above entry price.")

    resolved_sector = sector.strip() if sector and sector.strip() else None
    if not resolved_sector:
        wl = (
            db.query(WatchlistItem)
            .filter(WatchlistItem.symbol == clean_symbol)
            .first()
        )
        resolved_sector = wl.sector if wl else "Other"

    clean_setup = setup_type.strip().upper() or "MANUAL"
    if clean_setup not in (
        "VCP",
        "GAP_UP_PULLBACK",
        "BASE_BREAKOUT",
        "EMA20_PULLBACK",
        "MANUAL",
        "WATCHLIST",
    ):
        clean_setup = "MANUAL"

    settings_row = db.query(AppSettings).order_by(AppSettings.id.asc()).first()
    default_capital = settings_row.portfolio_capital if settings_row else 200000.0
    default_risk = settings_row.default_risk_pct if settings_row else 1.0

    capital = (
        float(portfolio_capital)
        if portfolio_capital is not None and portfolio_capital > 0
        else default_capital
    )

    regime = compute_market_regime(db)
    regime_allowed_risk = (
        default_risk if regime.status == "NO_DATA" else regime.allowed_risk_pct
    )

    effective_risk_pct = (
        float(risk_pct) if risk_pct is not None else float(regime_allowed_risk)
    )

    risk_per_share = entry_price - stop_loss
    reward_per_share = target_price - entry_price
    stop_distance_pct = (risk_per_share / entry_price) * 100.0
    target_distance_pct = (reward_per_share / entry_price) * 100.0
    rr_ratio = reward_per_share / risk_per_share

    max_gap_entry_price = round(entry_price * 1.025, 2)
    max_rupee_risk = capital * (effective_risk_pct / 100.0)
    qty_by_risk = (
        math.floor(max_rupee_risk / risk_per_share)
        if effective_risk_pct > 0 and risk_per_share > 0
        else 0
    )
    qty_by_cap = math.floor((capital * 0.25) / entry_price)
    recommended_qty = max(0, min(qty_by_risk, qty_by_cap))

    position_value = recommended_qty * entry_price
    capital_allocation_pct = (position_value / capital) * 100.0 if capital > 0 else 0.0
    actual_rupee_risk = recommended_qty * risk_per_share
    actual_rupee_reward = recommended_qty * reward_per_share
    breakeven_1r_price = round(entry_price + risk_per_share, 2)
    trail_2r_price = round(entry_price + 2.0 * risk_per_share, 2)

    gtt_levels = GttLevels(
        buy_trigger=round(entry_price * 0.998, 2),
        buy_limit=round(entry_price, 2),
        sl_trigger=round(stop_loss * 1.002, 2),
        sl_limit=round(stop_loss, 2),
        target_trigger=round(target_price * 0.998, 2),
        target_limit=round(target_price, 2),
    )

    open_count = (
        db.query(Trade).filter(Trade.status == TradeStatus.OPEN).count()
    )
    risk_eval = evaluate_stock_risk(db, clean_symbol, resolved_sector)

    checks: list[PlannerRuleCheck] = []

    # 1. Market Regime Check
    if regime.status == "RED":
        checks.append(
            PlannerRuleCheck(
                code="REGIME",
                status="FAIL",
                label="Market Regime (Risk-Off)",
                detail="Regime is RED: no new long swing trades permitted.",
            )
        )
    elif regime.status in ("YELLOW", "NO_DATA"):
        checks.append(
            PlannerRuleCheck(
                code="REGIME",
                status="WARN",
                label=f"Market Regime ({regime.status})",
                detail=(
                    "Regime is YELLOW (half risk / A+ setups only)."
                    if regime.status == "YELLOW"
                    else "Market indices not synced yet; using default risk setting."
                ),
            )
        )
    else:
        checks.append(
            PlannerRuleCheck(
                code="REGIME",
                status="PASS",
                label="Market Regime (GREEN)",
                detail=f"Risk-On posture; up to {regime.allowed_risk_pct:.2f}% risk per trade.",
            )
        )

    # 2. Stop Distance Check
    if stop_distance_pct > 8.0:
        checks.append(
            PlannerRuleCheck(
                code="STOP_DISTANCE",
                status="FAIL",
                label=f"Stop Distance ({stop_distance_pct:.2f}%)",
                detail="Exceeds hard 8.0% max stop distance limit.",
            )
        )
    elif stop_distance_pct > 7.0:
        checks.append(
            PlannerRuleCheck(
                code="STOP_DISTANCE",
                status="WARN",
                label=f"Stop Distance ({stop_distance_pct:.2f}%)",
                detail="Between 7.0% and 8.0%; tighten stop or wait for tighter base.",
            )
        )
    else:
        checks.append(
            PlannerRuleCheck(
                code="STOP_DISTANCE",
                status="PASS",
                label=f"Stop Distance ({stop_distance_pct:.2f}%)",
                detail="Within 7.0% preferred stop distance cap.",
            )
        )

    # 3. Risk-to-Reward Check
    if rr_ratio < 2.0:
        checks.append(
            PlannerRuleCheck(
                code="RR_RATIO",
                status="FAIL",
                label=f"Reward : Risk (1:{rr_ratio:.2f})",
                detail="Below minimum 1:2.00 R:R requirement.",
            )
        )
    else:
        checks.append(
            PlannerRuleCheck(
                code="RR_RATIO",
                status="PASS",
                label=f"Reward : Risk (1:{rr_ratio:.2f})",
                detail="Meets minimum 1:2.00 R:R threshold.",
            )
        )

    # 4. Single-Stock Cap Check (25%)
    if qty_by_cap < qty_by_risk:
        checks.append(
            PlannerRuleCheck(
                code="SINGLE_STOCK_CAP",
                status="WARN",
                label="25% Single-Stock Cap",
                detail=(
                    f"Qty capped at {qty_by_cap} shares ({capital_allocation_pct:.1f}% allocation) "
                    f"instead of {qty_by_risk} shares by risk."
                ),
            )
        )
    else:
        checks.append(
            PlannerRuleCheck(
                code="SINGLE_STOCK_CAP",
                status="PASS",
                label="25% Single-Stock Cap",
                detail=f"Position uses {capital_allocation_pct:.1f}% of portfolio (<= 25%).",
            )
        )

    # 5. Risk Flags (ASM/GSM, Earnings, Circuit)
    block_flags = [f for f in risk_eval.flags if f.severity == "BLOCK"]
    circuit_flags = [f for f in risk_eval.flags if f.code == "CIRCUIT_RISK"]
    if block_flags:
        checks.append(
            PlannerRuleCheck(
                code="RISK_FLAGS",
                status="FAIL",
                label="ASM/GSM & Earnings",
                detail="; ".join(f"{f.label}: {f.detail}" for f in block_flags),
            )
        )
    elif circuit_flags:
        checks.append(
            PlannerRuleCheck(
                code="RISK_FLAGS",
                status="WARN",
                label="ASM/GSM & Earnings",
                detail="; ".join(f.detail for f in circuit_flags),
            )
        )
    else:
        earnings_note = (
            f" Next earnings {risk_eval.earnings_date.isoformat()} ({risk_eval.days_to_earnings}d)."
            if risk_eval.earnings_date is not None and risk_eval.days_to_earnings is not None
            else ""
        )
        checks.append(
            PlannerRuleCheck(
                code="RISK_FLAGS",
                status="PASS",
                label="ASM/GSM & Earnings",
                detail=f"No ASM/GSM, upcoming 10d earnings, or circuit exclusions.{earnings_note}",
            )
        )

    # 6. Sector Clustering Check
    if risk_eval.sector_open_count >= 2:
        checks.append(
            PlannerRuleCheck(
                code="SECTOR_CLUSTER",
                status="WARN",
                label=f"Sector Clustering ({risk_eval.sector_open_count}/2)",
                detail=(
                    f"{resolved_sector} already has {risk_eval.sector_open_count} open position(s): "
                    f"{', '.join(risk_eval.sector_open_symbols)}."
                ),
            )
        )
    else:
        checks.append(
            PlannerRuleCheck(
                code="SECTOR_CLUSTER",
                status="PASS",
                label=f"Sector Clustering ({risk_eval.sector_open_count}/2)",
                detail=f"{resolved_sector} has {risk_eval.sector_open_count} of max 2 open positions.",
            )
        )

    # 7. Max Open Positions Check
    if regime.status in ("GREEN", "YELLOW"):
        if open_count >= regime.max_open_positions:
            checks.append(
                PlannerRuleCheck(
                    code="OPEN_POSITIONS",
                    status="FAIL",
                    label=f"Open Positions ({open_count}/{regime.max_open_positions})",
                    detail=f"Reached {regime.status} regime cap of {regime.max_open_positions} open positions.",
                )
            )
        else:
            checks.append(
                PlannerRuleCheck(
                    code="OPEN_POSITIONS",
                    status="PASS",
                    label=f"Open Positions ({open_count}/{regime.max_open_positions})",
                    detail=f"Room for {regime.max_open_positions - open_count} more open position(s).",
                )
            )
    elif regime.status == "RED":
        checks.append(
            PlannerRuleCheck(
                code="OPEN_POSITIONS",
                status="FAIL",
                label=f"Open Positions ({open_count}/0)",
                detail="0 new positions permitted while regime is RED.",
            )
        )
    else:
        checks.append(
            PlannerRuleCheck(
                code="OPEN_POSITIONS",
                status="WARN",
                label=f"Open Positions ({open_count} open)",
                detail="Regime cap unavailable until market indices are synced.",
            )
        )

    clean_exit_mode = (
        "PARTIAL_TRAIL" if str(exit_mode).strip().upper() == "PARTIAL_TRAIL" else "FIXED_OCO"
    )
    trail_ema = 9 if clean_setup == "GAP_UP_PULLBACK" else 20
    tp1_price = round(entry_price + 2.0 * risk_per_share, 2)

    if clean_exit_mode == "PARTIAL_TRAIL":
        if recommended_qty == 1:
            tp1_qty = 1
            runner_qty = 0
            checks.append(
                PlannerRuleCheck(
                    code="PARTIAL_SPLIT",
                    status="WARN",
                    label="Position Split (1 share)",
                    detail="Recommended qty is 1 share — too small to split 50/50; Leg 1 takes 100%.",
                )
            )
        else:
            tp1_qty = recommended_qty // 2
            runner_qty = recommended_qty - tp1_qty

        tp1_trigger = round(tp1_price * 0.998, 2)
        leg1_gtt_copy: Optional[str] = (
            f"Leg 1 (50% @ +2R) · {clean_symbol}: Sell {tp1_qty} OCO | "
            f"SL Trig ₹{gtt_levels.sl_trigger:.2f} / Lim ₹{gtt_levels.sl_limit:.2f} | "
            f"Target Trig ₹{tp1_trigger:.2f} / Lim ₹{tp1_price:.2f}"
        )
        leg2_gtt_copy: Optional[str] = (
            f"Leg 2 (Runner) · {clean_symbol}: {runner_qty} qty | "
            f"Initial SL ₹{round(stop_loss, 2):.2f}; after Leg 1 fills, move SL to "
            f"Breakeven ₹{round(entry_price, 2):.2f} and trail daily close < {trail_ema} EMA"
        )
    else:
        tp1_qty = recommended_qty
        runner_qty = 0
        leg1_gtt_copy = None
        leg2_gtt_copy = None

    if any(c.status == "FAIL" for c in checks):
        overall_status = "BLOCKED"
    elif any(c.status == "WARN" for c in checks):
        overall_status = "CAUTION"
    else:
        overall_status = "READY"

    return TradePlanResult(
        symbol=clean_symbol,
        sector=resolved_sector,
        setup_type=clean_setup,
        entry_price=round(entry_price, 2),
        stop_loss=round(stop_loss, 2),
        target_price=round(target_price, 2),
        portfolio_capital=round(capital, 2),
        risk_pct=round(effective_risk_pct, 2),
        regime_status=regime.status,
        regime_label=regime.label,
        regime_allowed_risk_pct=round(regime_allowed_risk, 2),
        open_positions_count=open_count,
        max_open_positions=regime.max_open_positions,
        risk_per_share=round(risk_per_share, 2),
        reward_per_share=round(reward_per_share, 2),
        stop_distance_pct=round(stop_distance_pct, 2),
        target_distance_pct=round(target_distance_pct, 2),
        rr_ratio=round(rr_ratio, 2),
        max_gap_entry_price=max_gap_entry_price,
        max_rupee_risk=round(max_rupee_risk, 2),
        qty_by_risk=qty_by_risk,
        qty_by_cap=qty_by_cap,
        recommended_qty=recommended_qty,
        position_value=round(position_value, 2),
        capital_allocation_pct=round(capital_allocation_pct, 2),
        actual_rupee_risk=round(actual_rupee_risk, 2),
        actual_rupee_reward=round(actual_rupee_reward, 2),
        breakeven_1r_price=breakeven_1r_price,
        trail_2r_price=trail_2r_price,
        gtt_levels=gtt_levels,
        exit_mode=clean_exit_mode,
        tp1_qty=tp1_qty,
        runner_qty=runner_qty,
        tp1_price=tp1_price,
        trail_ema=trail_ema,
        leg1_gtt_copy=leg1_gtt_copy,
        leg2_gtt_copy=leg2_gtt_copy,
        checks=checks,
        overall_status=overall_status,
    )
