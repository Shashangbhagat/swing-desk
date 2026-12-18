from dataclasses import dataclass
from datetime import date
import math
from typing import Optional

import pandas as pd
from sqlalchemy.orm import Session

from app.models import DailyBar

BENCHMARK_SYMBOL = "^NSEI"
BENCHMARK_NAME = "Nifty 50"

SECTOR_INDICES: list[tuple[str, str]] = [
    ("^NSEBANK", "Nifty Bank"),
    ("^CNXIT", "Nifty IT"),
    ("^CNXPHARMA", "Nifty Pharma"),
    ("^CNXAUTO", "Nifty Auto"),
    ("^CNXREALTY", "Nifty Realty"),
    ("^CNXMETAL", "Nifty Metal"),
    ("^CNXPSUBANK", "Nifty PSU Bank"),
]


@dataclass
class SectorHistoryPoint:
    date: str
    sector_norm: float
    nifty_norm: float
    rs_line: float


@dataclass
class BenchmarkMetrics:
    symbol: str
    name: str
    latest_close: float
    day_change_pct: float
    ret_1m_pct: float
    ret_3m_pct: float


@dataclass
class FocusSectorItem:
    symbol: str
    name: str
    rank: int
    rs_score: float
    trend_status: str


@dataclass
class SectorRelativeStrengthItem:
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
    history_60d: list[SectorHistoryPoint]


@dataclass
class SectorRelativeStrengthResult:
    status: str  # OK | NO_DATA
    message: Optional[str]
    as_of_date: Optional[date]
    benchmark: Optional[BenchmarkMetrics]
    focus_sectors: list[FocusSectorItem]
    sectors: list[SectorRelativeStrengthItem]


def _safe_round(val: object, digits: int = 2) -> float:
    num = float(val)
    if math.isnan(num) or math.isinf(num):
        return 0.0
    return round(num, digits)


def _fetch_bars_df(db: Session, symbol: str, limit: int = 250) -> pd.DataFrame:
    rows = (
        db.query(DailyBar)
        .filter(DailyBar.symbol == symbol)
        .order_by(DailyBar.trade_date.desc())
        .limit(limit)
        .all()
    )
    if not rows:
        return pd.DataFrame()
    rows.reverse()
    return pd.DataFrame(
        {
            "trade_date": [r.trade_date for r in rows],
            "close": [float(r.close) for r in rows],
        }
    )


def _period_return_pct(series: pd.Series, sessions_back: int) -> float:
    if len(series) < 2:
        return 0.0
    idx = -1 - sessions_back if len(series) > sessions_back else 0
    base = float(series.iloc[idx])
    latest = float(series.iloc[-1])
    if base == 0.0:
        return 0.0
    return ((latest - base) / base) * 100.0


def _classify_trend_status(
    close: float,
    ema_20: float,
    ema_50: float,
    rs_1m: float,
    rs_3m: float,
    rs_score: float,
) -> str:
    if close > ema_20 and close > ema_50 and rs_score > 0:
        return "LEADING"
    if rs_1m > 0 and (rs_3m <= 0 or close <= ema_50):
        return "IMPROVING"
    if rs_1m <= 0 and rs_3m > 0:
        return "WEAKENING"
    if rs_score <= 0 and rs_1m <= 0:
        return "LAGGING"
    return "IMPROVING" if rs_1m > 0 else "WEAKENING"


def compute_sector_relative_strength(db: Session) -> SectorRelativeStrengthResult:
    """Rank NSE sectoral indices vs Nifty 50 using 1M and 3M excess returns."""
    nifty_df = _fetch_bars_df(db, BENCHMARK_SYMBOL)
    if len(nifty_df) < 25:
        return SectorRelativeStrengthResult(
            status="NO_DATA",
            message="Sync market indices on /data first.",
            as_of_date=None,
            benchmark=None,
            focus_sectors=[],
            sectors=[],
        )

    nifty_latest_close = float(nifty_df["close"].iloc[-1])
    benchmark = BenchmarkMetrics(
        symbol=BENCHMARK_SYMBOL,
        name=BENCHMARK_NAME,
        latest_close=_safe_round(nifty_latest_close, 2),
        day_change_pct=_safe_round(_period_return_pct(nifty_df["close"], 1), 2),
        ret_1m_pct=_safe_round(_period_return_pct(nifty_df["close"], 21), 2),
        ret_3m_pct=_safe_round(_period_return_pct(nifty_df["close"], 63), 2),
    )
    as_of_date: date = nifty_df["trade_date"].iloc[-1]

    raw_items: list[SectorRelativeStrengthItem] = []

    for symbol, name in SECTOR_INDICES:
        sector_df = _fetch_bars_df(db, symbol)
        if len(sector_df) < 25:
            continue

        merged = (
            pd.merge(
                sector_df.rename(columns={"close": "sector_close"}),
                nifty_df.rename(columns={"close": "nifty_close"}),
                on="trade_date",
                how="inner",
            )
            .sort_values("trade_date")
            .reset_index(drop=True)
        )
        if len(merged) < 25:
            continue

        merged["ema_20"] = merged["sector_close"].ewm(span=20, adjust=False).mean()
        merged["ema_50"] = merged["sector_close"].ewm(span=50, adjust=False).mean()

        latest_close = float(merged["sector_close"].iloc[-1])
        latest_nifty = float(merged["nifty_close"].iloc[-1])
        latest_ema_20 = float(merged["ema_20"].iloc[-1])
        latest_ema_50 = float(merged["ema_50"].iloc[-1])

        day_chg = _period_return_pct(merged["sector_close"], 1)
        sec_1m = _period_return_pct(merged["sector_close"], 21)
        sec_3m = _period_return_pct(merged["sector_close"], 63)
        nif_1m = _period_return_pct(merged["nifty_close"], 21)
        nif_3m = _period_return_pct(merged["nifty_close"], 63)

        rs_1m = sec_1m - nif_1m
        rs_3m = sec_3m - nif_3m
        rs_score = 0.4 * rs_1m + 0.6 * rs_3m
        rs_ratio_now = (latest_close / latest_nifty) if latest_nifty != 0.0 else 0.0

        trend_status = _classify_trend_status(
            close=latest_close,
            ema_20=latest_ema_20,
            ema_50=latest_ema_50,
            rs_1m=rs_1m,
            rs_3m=rs_3m,
            rs_score=rs_score,
        )

        tail = merged.tail(60).reset_index(drop=True)
        base_sector = float(tail["sector_close"].iloc[0])
        base_nifty = float(tail["nifty_close"].iloc[0])

        history_60d: list[SectorHistoryPoint] = []
        for _, row in tail.iterrows():
            s_val = float(row["sector_close"])
            n_val = float(row["nifty_close"])
            sector_norm = (s_val / base_sector * 100.0) if base_sector != 0.0 else 100.0
            nifty_norm = (n_val / base_nifty * 100.0) if base_nifty != 0.0 else 100.0
            rs_line = (s_val / n_val) if n_val != 0.0 else 0.0
            history_60d.append(
                SectorHistoryPoint(
                    date=row["trade_date"].isoformat(),
                    sector_norm=_safe_round(sector_norm, 2),
                    nifty_norm=_safe_round(nifty_norm, 2),
                    rs_line=_safe_round(rs_line, 4),
                )
            )

        raw_items.append(
            SectorRelativeStrengthItem(
                rank=0,
                symbol=symbol,
                name=name,
                latest_close=_safe_round(latest_close, 2),
                day_change_pct=_safe_round(day_chg, 2),
                ret_1m_pct=_safe_round(sec_1m, 2),
                ret_3m_pct=_safe_round(sec_3m, 2),
                rs_1m=_safe_round(rs_1m, 2),
                rs_3m=_safe_round(rs_3m, 2),
                rs_ratio_now=_safe_round(rs_ratio_now, 4),
                rs_score=_safe_round(rs_score, 2),
                ema_20=_safe_round(latest_ema_20, 2),
                ema_50=_safe_round(latest_ema_50, 2),
                trend_status=trend_status,
                is_focus_sector=False,
                history_60d=history_60d,
            )
        )

    if not raw_items:
        return SectorRelativeStrengthResult(
            status="NO_DATA",
            message="Sync market indices on /data first.",
            as_of_date=as_of_date,
            benchmark=benchmark,
            focus_sectors=[],
            sectors=[],
        )

    raw_items.sort(key=lambda item: item.rs_score, reverse=True)

    focus_sectors: list[FocusSectorItem] = []
    for idx, item in enumerate(raw_items, start=1):
        item.rank = idx
        if idx <= 3 and item.rs_score > 0:
            item.is_focus_sector = True
            focus_sectors.append(
                FocusSectorItem(
                    symbol=item.symbol,
                    name=item.name,
                    rank=item.rank,
                    rs_score=item.rs_score,
                    trend_status=item.trend_status,
                )
            )

    return SectorRelativeStrengthResult(
        status="OK",
        message=None,
        as_of_date=as_of_date,
        benchmark=benchmark,
        focus_sectors=focus_sectors,
        sectors=raw_items,
    )
