from dataclasses import dataclass
from datetime import date
import math
from typing import Optional

import pandas as pd
from sqlalchemy.orm import Session

from app.models import AppSettings, DailyBar


@dataclass
class RegimeHistoryPoint:
    date: str
    close: float
    ema_20: float
    ema_50: float


@dataclass
class IndexRegimeMetrics:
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
    vix_5d_change_pct: Optional[float]
    fallback_used: bool
    history: list[RegimeHistoryPoint]


@dataclass
class RegimeSummaryResult:
    status: str  # GREEN | YELLOW | RED | NO_DATA
    label: str
    action: str
    allowed_risk_pct: float
    max_open_positions: int
    reasons: list[str]
    as_of_date: Optional[date]
    nifty_50: Optional[IndexRegimeMetrics]
    midcap_150: Optional[IndexRegimeMetrics]
    india_vix: Optional[IndexRegimeMetrics]


def _safe_round(val: object, digits: int = 2) -> float:
    num = float(val)
    if math.isnan(num) or math.isinf(num):
        return 0.0
    return round(num, digits)


def _fetch_latest_bars(db: Session, symbol: str, limit: int = 250) -> list[DailyBar]:
    rows = (
        db.query(DailyBar)
        .filter(DailyBar.symbol == symbol)
        .order_by(DailyBar.trade_date.desc())
        .limit(limit)
        .all()
    )
    rows.reverse()
    return rows


def _classify_equity_index(
    close: float,
    ema_20: float,
    ema_50: float,
    ema_20_slope: float,
    ema_50_slope: float,
) -> str:
    if close > ema_20 and close > ema_50 and ema_20_slope > 0 and ema_50_slope > 0:
        return "GREEN"
    if close < ema_50 and ema_50_slope <= 0:
        return "RED"
    return "YELLOW"


def _classify_vix(vix_close: float, vix_5d_change_pct: float) -> str:
    if vix_close >= 20.0 or (vix_5d_change_pct >= 25.0 and vix_close >= 16.0):
        return "RED"
    if vix_close >= 18.0:
        return "YELLOW"
    return "GREEN"


def _compute_metrics(
    bars: list[DailyBar],
    is_vix: bool = False,
    fallback_used: bool = False,
) -> IndexRegimeMetrics:
    df = pd.DataFrame(
        {
            "trade_date": [b.trade_date for b in bars],
            "close": [float(b.close) for b in bars],
        }
    )
    df["ema_20"] = df["close"].ewm(span=20, adjust=False).mean()
    df["ema_50"] = df["close"].ewm(span=50, adjust=False).mean()

    latest_close = float(df["close"].iloc[-1])
    latest_ema_20 = float(df["ema_20"].iloc[-1])
    latest_ema_50 = float(df["ema_50"].iloc[-1])

    slope_lookback_idx = -6 if len(df) >= 6 else 0
    ema_20_slope = latest_ema_20 - float(df["ema_20"].iloc[slope_lookback_idx])
    ema_50_slope = latest_ema_50 - float(df["ema_50"].iloc[slope_lookback_idx])

    if len(df) >= 2 and float(df["close"].iloc[-2]) != 0.0:
        prev_close = float(df["close"].iloc[-2])
        day_change_pct = ((latest_close - prev_close) / prev_close) * 100.0
    else:
        day_change_pct = 0.0

    vix_5d_change_pct: Optional[float] = None
    if is_vix:
        if len(df) >= 6 and float(df["close"].iloc[-6]) != 0.0:
            base_vix = float(df["close"].iloc[-6])
            vix_5d_change_pct = ((latest_close - base_vix) / base_vix) * 100.0
        else:
            vix_5d_change_pct = 0.0

    dist_20 = (
        ((latest_close - latest_ema_20) / latest_ema_20) * 100.0
        if latest_ema_20 != 0.0
        else 0.0
    )
    dist_50 = (
        ((latest_close - latest_ema_50) / latest_ema_50) * 100.0
        if latest_ema_50 != 0.0
        else 0.0
    )

    if is_vix:
        status = _classify_vix(latest_close, vix_5d_change_pct or 0.0)
    else:
        status = _classify_equity_index(
            latest_close, latest_ema_20, latest_ema_50, ema_20_slope, ema_50_slope
        )

    tail_df = df.tail(60)
    history = [
        RegimeHistoryPoint(
            date=row["trade_date"].isoformat(),
            close=_safe_round(row["close"], 2),
            ema_20=_safe_round(row["ema_20"], 2),
            ema_50=_safe_round(row["ema_50"], 2),
        )
        for _, row in tail_df.iterrows()
    ]

    latest_bar = bars[-1]
    return IndexRegimeMetrics(
        symbol=latest_bar.symbol,
        display_name=latest_bar.display_name,
        as_of_date=latest_bar.trade_date,
        close=_safe_round(latest_close, 2),
        day_change_pct=_safe_round(day_change_pct, 2),
        ema_20=_safe_round(latest_ema_20, 2),
        ema_50=_safe_round(latest_ema_50, 2),
        ema_20_slope=_safe_round(ema_20_slope, 2),
        ema_50_slope=_safe_round(ema_50_slope, 2),
        distance_from_20ema_pct=_safe_round(dist_20, 2),
        distance_from_50ema_pct=_safe_round(dist_50, 2),
        individual_status=status,
        vix_5d_change_pct=(
            _safe_round(vix_5d_change_pct, 2) if vix_5d_change_pct is not None else None
        ),
        fallback_used=fallback_used,
        history=history,
    )


def _describe_index_reason(name: str, m: IndexRegimeMetrics) -> str:
    pos_20 = "above" if m.close > m.ema_20 else "below"
    pos_50 = "above" if m.close > m.ema_50 else "below"
    slope_20 = "rising" if m.ema_20_slope > 0 else "falling"
    slope_50 = "rising" if m.ema_50_slope > 0 else "falling"
    fallback_note = f" (via fallback {m.symbol})" if m.fallback_used else ""
    return (
        f"{name}{fallback_note} is {m.individual_status}: close {m.close:,.2f} is "
        f"{pos_20} 20 EMA ({m.ema_20:,.2f}, {slope_20}) and "
        f"{pos_50} 50 EMA ({m.ema_50:,.2f}, {slope_50})."
    )


def compute_market_regime(db: Session) -> RegimeSummaryResult:
    """Evaluate cached benchmark indices and India VIX to classify overall swing regime."""
    nifty_bars = _fetch_latest_bars(db, "^NSEI")
    midcap_bars = _fetch_latest_bars(db, "NIFTYMIDCAP150.NS")
    midcap_fallback = False
    if not midcap_bars:
        midcap_bars = _fetch_latest_bars(db, "MID150BEES.NS")
        midcap_fallback = bool(midcap_bars)
    vix_bars = _fetch_latest_bars(db, "^INDIAVIX")

    if not nifty_bars:
        return RegimeSummaryResult(
            status="NO_DATA",
            label="No Market Data",
            action="No cached benchmark index bars found. Sync indices on /data first.",
            allowed_risk_pct=0.0,
            max_open_positions=0,
            reasons=[
                "daily_bars has no cached data for Nifty 50 (^NSEI). Visit /data and click 'Sync Market Indices (1Y Daily)'."
            ],
            as_of_date=None,
            nifty_50=None,
            midcap_150=None,
            india_vix=None,
        )

    nifty_metrics = _compute_metrics(nifty_bars, is_vix=False, fallback_used=False)
    midcap_metrics = (
        _compute_metrics(midcap_bars, is_vix=False, fallback_used=midcap_fallback)
        if midcap_bars
        else None
    )
    vix_metrics = (
        _compute_metrics(vix_bars, is_vix=True, fallback_used=False)
        if vix_bars
        else None
    )

    overall_status = nifty_metrics.individual_status
    reasons: list[str] = [_describe_index_reason("Nifty 50", nifty_metrics)]

    if midcap_metrics is not None:
        reasons.append(_describe_index_reason("Nifty Midcap 150", midcap_metrics))
    else:
        reasons.append(
            "Nifty Midcap 150 has no cached data; breadth divergence overlay skipped."
        )

    if vix_metrics is not None:
        vix_close = vix_metrics.close
        vix_5d = vix_metrics.vix_5d_change_pct or 0.0
        reasons.append(
            f"India VIX is at {vix_close:.2f} (5d change: {vix_5d:+.2f}%)."
        )

        if vix_close >= 20.0 or (vix_5d >= 25.0 and vix_close >= 16.0):
            if overall_status != "RED":
                reasons.append(
                    "VIX spike/risk-off overlay triggered (VIX >= 20 or 5d surge >= 25% with VIX >= 16): downgraded overall regime to RED."
                )
            overall_status = "RED"
        elif vix_close >= 18.0 and overall_status == "GREEN":
            overall_status = "YELLOW"
            reasons.append(
                "Elevated VIX overlay triggered (VIX >= 18): downgraded overall regime from GREEN to YELLOW."
            )
        elif (
            overall_status == "GREEN"
            and midcap_metrics is not None
            and midcap_metrics.individual_status == "RED"
        ):
            overall_status = "YELLOW"
            reasons.append(
                "Divergent breadth overlay triggered (Nifty 50 GREEN vs Midcap 150 RED): downgraded overall regime to YELLOW."
            )
    else:
        reasons.append("India VIX (^INDIAVIX) has no cached data; VIX overlay skipped.")
        if (
            overall_status == "GREEN"
            and midcap_metrics is not None
            and midcap_metrics.individual_status == "RED"
        ):
            overall_status = "YELLOW"
            reasons.append(
                "Divergent breadth overlay triggered (Nifty 50 GREEN vs Midcap 150 RED): downgraded overall regime to YELLOW."
            )

    settings_row = db.query(AppSettings).order_by(AppSettings.id.asc()).first()
    base_risk_pct = settings_row.default_risk_pct if settings_row else 1.0

    if overall_status == "GREEN":
        label = "Risk-On"
        allowed_risk_pct = round(base_risk_pct, 2)
        max_open_positions = 6
        action = "Full position sizes allowed. Focus on top 2–3 sectors."
    elif overall_status == "YELLOW":
        label = "Choppy / Caution"
        allowed_risk_pct = round(base_risk_pct * 0.5, 2)
        max_open_positions = 3
        action = "Half risk per trade. Take A+ setups only."
    else:
        label = "Risk-Off"
        allowed_risk_pct = 0.0
        max_open_positions = 0
        action = "No new long swing trades. Keep existing stops tight and hold cash."

    return RegimeSummaryResult(
        status=overall_status,
        label=label,
        action=action,
        allowed_risk_pct=allowed_risk_pct,
        max_open_positions=max_open_positions,
        reasons=reasons,
        as_of_date=nifty_metrics.as_of_date,
        nifty_50=nifty_metrics,
        midcap_150=midcap_metrics,
        india_vix=vix_metrics,
    )
