from dataclasses import dataclass
from datetime import date
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Trade, TradeStatus
from app.services.backtest import get_latest_backtest_profile
from app.services.journal import get_journal_summary
from app.services.planner import calculate_trade_plan
from app.services.regime import compute_market_regime
from app.services.screener import run_screener_scan
from app.services.sectors import compute_sector_relative_strength


@dataclass
class AutoPlanSelectedItem:
    symbol: str
    sector: str
    setup_type: str
    setup_types: list[str]
    secondary_setups: Optional[str]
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
    delivery_spike: Optional[bool]
    sector_rs_rank: int
    note: str
    rs_vs_nifty: Optional[float] = None
    rs_vs_sector: Optional[float] = None
    rs_percentile: Optional[int] = None
    chosen_exit_mode: str = "FIXED_OCO"
    backtest_status: Optional[str] = None
    backtest_expectancy_r: Optional[float] = None


@dataclass
class AutoPlanSkippedItem:
    symbol: str
    sector: str
    setup_types: list[str]
    code: str
    reason: str
    rs_vs_nifty: Optional[float] = None
    rs_vs_sector: Optional[float] = None
    rs_percentile: Optional[int] = None


@dataclass
class AutoPlanResult:
    status: str  # OK | BLOCKED_BY_BREAKER | BLOCKED_BY_REGIME | MAX_POSITIONS_REACHED
    message: str
    dry_run: bool
    regime_status: str
    allowed_risk_pct: float
    remaining_slots: int
    selected: list[AutoPlanSelectedItem]
    skipped: list[AutoPlanSkippedItem]
    saved_trade_ids: list[int]
    backtest_profile_used: bool = False
    backtest_generated_at: Optional[str] = None


def run_auto_plan(
    db: Session,
    dry_run: bool = True,
    max_new_plans: int = 2,
    default_rr: float = 2.5,
    require_focus_sector: bool = True,
    require_delivery_spike: bool = False,
    use_backtest_profile: bool = True,
    auto_select_exit_mode: bool = True,
) -> AutoPlanResult:
    """Select and optionally queue up to max_new_plans rule-compliant PLANNED trades."""
    latest_profile = get_latest_backtest_profile(db) if use_backtest_profile else None
    backtest_profile_used = latest_profile is not None
    backtest_generated_at = (
        str(latest_profile["generated_at"]) if latest_profile else None
    )
    recommended_rules: dict[str, dict] = (
        latest_profile.get("recommended_rules", {}) if latest_profile else {}
    )

    journal_summary = get_journal_summary(db)
    regime = compute_market_regime(db)

    # Gate 1: Monthly Drawdown Breaker
    if journal_summary.breaker_triggered:
        return AutoPlanResult(
            status="BLOCKED_BY_BREAKER",
            message=(
                f"Monthly drawdown breaker triggered ({journal_summary.monthly_drawdown_pct:.2f}% / "
                f"-{journal_summary.monthly_breaker_pct:.1f}%). Pause new entries for {journal_summary.month}."
            ),
            dry_run=dry_run,
            regime_status=regime.status,
            allowed_risk_pct=regime.allowed_risk_pct,
            remaining_slots=0,
            selected=[],
            skipped=[],
            saved_trade_ids=[],
            backtest_profile_used=backtest_profile_used,
            backtest_generated_at=backtest_generated_at,
        )

    # Gate 2: Market Regime
    if regime.status in ("RED", "NO_DATA"):
        return AutoPlanResult(
            status="BLOCKED_BY_REGIME",
            message=regime.action,
            dry_run=dry_run,
            regime_status=regime.status,
            allowed_risk_pct=regime.allowed_risk_pct,
            remaining_slots=0,
            selected=[],
            skipped=[],
            saved_trade_ids=[],
            backtest_profile_used=backtest_profile_used,
            backtest_generated_at=backtest_generated_at,
        )

    # Gate 3: Open + Planned Position Cap
    active_trades = (
        db.query(Trade)
        .filter(Trade.status.in_([TradeStatus.OPEN, TradeStatus.PLANNED]))
        .all()
    )
    active_count = len(active_trades)
    remaining_slots = max(0, regime.max_open_positions - active_count)
    if remaining_slots == 0:
        return AutoPlanResult(
            status="MAX_POSITIONS_REACHED",
            message=(
                f"Active trades ({active_count}) already at {regime.status} regime cap "
                f"({regime.max_open_positions} max)."
            ),
            dry_run=dry_run,
            regime_status=regime.status,
            allowed_risk_pct=regime.allowed_risk_pct,
            remaining_slots=0,
            selected=[],
            skipped=[],
            saved_trade_ids=[],
            backtest_profile_used=backtest_profile_used,
            backtest_generated_at=backtest_generated_at,
        )

    limit = min(max(1, max_new_plans), remaining_slots)

    # Step 2: Candidate Scan, Ranking & Rulebook Gates
    scan = run_screener_scan(
        db=db,
        setup="ALL",
        focus_only=require_focus_sector,
        delivery_only=require_delivery_spike,
        hide_blocked=True,
    )
    sector_res = compute_sector_relative_strength(db)
    sector_rank_map = {s.name: s.rank for s in sector_res.sectors}

    active_symbols: set[str] = {t.symbol.upper() for t in active_trades}
    sector_counts: dict[str, int] = {}
    for t in active_trades:
        sector_counts[t.sector] = sector_counts.get(t.sector, 0) + 1

    def _sort_expectancy(setup_name: str) -> float:
        if not backtest_profile_used:
            return 0.0
        rule = recommended_rules.get(setup_name)
        if not rule or rule.get("status") == "LOW_SAMPLE":
            return 0.0
        return float(rule.get("expectancy_r", 0.0))

    sorted_candidates = sorted(
        scan.matches,
        key=lambda m: (
            -m.setup_count,
            -_sort_expectancy(m.setup_type),
            -(m.rs_percentile if m.rs_percentile is not None else -1),
            0 if m.delivery_spike is True else 1,
            m.stop_dist_pct,
            sector_rank_map.get(m.sector, 999),
            m.symbol,
        ),
    )

    selected: list[AutoPlanSelectedItem] = []
    skipped: list[AutoPlanSkippedItem] = []

    for candidate in sorted_candidates:
        if len(selected) >= limit:
            break

        sym = candidate.symbol.upper()
        sector = candidate.sector
        setup_types = candidate.setup_types or [candidate.setup_type]
        sec_rank = sector_rank_map.get(sector, 999)

        if sym in active_symbols:
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="DUPLICATE_ACTIVE",
                    reason=f"{sym} already has an OPEN or PLANNED trade.",
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        primary_rule = recommended_rules.get(candidate.setup_type) if backtest_profile_used else None
        if primary_rule and primary_rule.get("status") == "BLOCK":
            exp_val = float(primary_rule.get("expectancy_r", 0.0))
            pf_val = primary_rule.get("profit_factor")
            pf_str = f"{pf_val:.2f}" if pf_val is not None else "—"
            cnt_val = int(primary_rule.get("total_trades", 0))
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="NEGATIVE_BACKTEST_EDGE",
                    reason=(
                        f"{candidate.setup_type} blocked by backtest profile "
                        f"(Exp {exp_val:+.2f}R, PF {pf_str}, {cnt_val} trades)."
                    ),
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        if candidate.risk_status != "CLEAR":
            flag_labels = ", ".join(f.label for f in candidate.risk_flags)
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="RISK_FLAG",
                    reason=flag_labels or f"Risk status is {candidate.risk_status}.",
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        if candidate.close > candidate.suggested_entry * 1.015:
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="EXTENDED_ENTRY",
                    reason=(
                        f"Close ₹{candidate.close:.2f} is >1.5% above suggested entry "
                        f"₹{candidate.suggested_entry:.2f}."
                    ),
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        if candidate.stop_dist_pct > 8.0:
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="STOP_TOO_WIDE",
                    reason=f"Stop distance {candidate.stop_dist_pct:.2f}% exceeds 8.0% limit.",
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        if sector_counts.get(sector, 0) >= 2:
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="SECTOR_CAP_REACHED",
                    reason=f"{sector} already has {sector_counts[sector]}/2 OPEN+PLANNED trades.",
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        entry = candidate.suggested_entry
        stop = candidate.suggested_stop
        target = round(entry + default_rr * (entry - stop), 2)

        chosen_exit_mode = (
            str(primary_rule.get("best_exit_mode"))
            if (
                auto_select_exit_mode
                and primary_rule
                and primary_rule.get("best_exit_mode") in ("FIXED_OCO", "PARTIAL_TRAIL")
            )
            else "FIXED_OCO"
        )
        bt_status = str(primary_rule.get("status")) if primary_rule else None
        bt_exp = (
            float(primary_rule.get("expectancy_r", 0.0))
            if primary_rule
            else None
        )

        plan = calculate_trade_plan(
            db=db,
            symbol=sym,
            sector=sector,
            setup_type=candidate.setup_type,
            entry_price=entry,
            stop_loss=stop,
            target_price=target,
            risk_pct=regime.allowed_risk_pct,
            exit_mode=chosen_exit_mode,  # type: ignore[arg-type]
        )

        if plan.overall_status != "READY":
            failing = [c.label for c in plan.checks if c.status != "PASS"]
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="PLANNER_CHECK_FAILED",
                    reason=f"Planner {plan.overall_status}: {', '.join(failing)}",
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        if plan.recommended_qty <= 0:
            skipped.append(
                AutoPlanSkippedItem(
                    symbol=sym,
                    sector=sector,
                    setup_types=setup_types,
                    code="ZERO_QTY",
                    reason="Recommended quantity is 0 for current capital and stop distance.",
                    rs_vs_nifty=candidate.rs_vs_nifty,
                    rs_vs_sector=candidate.rs_vs_sector,
                    rs_percentile=candidate.rs_percentile,
                )
            )
            continue

        secondary = ",".join(setup_types[1:]) if len(setup_types) > 1 else None
        selected.append(
            AutoPlanSelectedItem(
                symbol=sym,
                sector=sector,
                setup_type=candidate.setup_type,
                setup_types=setup_types,
                secondary_setups=secondary,
                entry_price=plan.entry_price,
                stop_loss=plan.stop_loss,
                target_price=plan.target_price,
                quantity=plan.recommended_qty,
                position_value=plan.position_value,
                capital_allocation_pct=plan.capital_allocation_pct,
                actual_rupee_risk=plan.actual_rupee_risk,
                actual_rupee_reward=plan.actual_rupee_reward,
                rr_ratio=plan.rr_ratio,
                stop_dist_pct=plan.stop_distance_pct,
                delivery_spike=candidate.delivery_spike,
                sector_rs_rank=sec_rank,
                note=candidate.note,
                rs_vs_nifty=candidate.rs_vs_nifty,
                rs_vs_sector=candidate.rs_vs_sector,
                rs_percentile=candidate.rs_percentile,
                chosen_exit_mode=chosen_exit_mode,
                backtest_status=bt_status,
                backtest_expectancy_r=bt_exp,
            )
        )
        sector_counts[sector] = sector_counts.get(sector, 0) + 1
        active_symbols.add(sym)

    # Step 3: Persist when dry_run is False
    saved_trade_ids: list[int] = []
    if not dry_run and selected:
        created_trades: list[Trade] = []
        for item in selected:
            trade = Trade(
                symbol=item.symbol,
                sector=item.sector,
                setup_type=item.setup_type,
                secondary_setups=item.secondary_setups,
                status=TradeStatus.PLANNED,
                entry_price=item.entry_price,
                stop_loss=item.stop_loss,
                initial_stop_loss=item.stop_loss,
                trailing_stop=item.stop_loss,
                target_price=item.target_price,
                quantity=item.quantity,
                exit_mode=item.chosen_exit_mode,
                remaining_qty=item.quantity,
                trail_ema=9 if item.setup_type == "GAP_UP_PULLBACK" else 20,
                charges=0.0,
                entry_date=date.today(),
                notes=f"Auto-planned: {item.note}"[:500],
            )
            db.add(trade)
            created_trades.append(trade)

        db.commit()
        for trade in created_trades:
            db.refresh(trade)
            saved_trade_ids.append(trade.id)

    summary_msg = (
        f"{'Previewed' if dry_run else 'Queued'} {len(selected)} plan(s) "
        f"({len(skipped)} skipped) · {remaining_slots} slot(s) available."
    )
    return AutoPlanResult(
        status="OK",
        message=summary_msg,
        dry_run=dry_run,
        regime_status=regime.status,
        allowed_risk_pct=regime.allowed_risk_pct,
        remaining_slots=remaining_slots,
        selected=selected,
        skipped=skipped,
        saved_trade_ids=saved_trade_ids,
        backtest_profile_used=backtest_profile_used,
        backtest_generated_at=backtest_generated_at,
    )
