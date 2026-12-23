from contextlib import asynccontextmanager
from datetime import datetime, timezone

import os

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import CORS_ORIGINS, get_frontend_dist_dir
from app.db import (
    Base,
    SessionLocal,
    engine,
    ensure_data_dir,
    ensure_trades_columns,
    get_db,
)
from app.models import AppSettings, utc_now
from app.routers.backtest import router as backtest_router
from app.routers.data import router as data_router
from app.routers.journal import router as journal_router
from app.routers.planner import router as planner_router
from app.routers.regime import router as regime_router
from app.routers.risk import router as risk_router
from app.routers.screener import router as screener_router
from app.routers.sectors import router as sectors_router
from app.services.screener import seed_default_watchlist


def get_or_seed_settings(db: Session) -> AppSettings:
    """Return the singleton settings row, seeding defaults if empty."""
    settings = db.query(AppSettings).order_by(AppSettings.id.asc()).first()
    if settings is None:
        settings = AppSettings(
            portfolio_capital=200000.0,
            default_risk_pct=1.0,
            monthly_breaker_pct=5.0,
            updated_at=utc_now(),
        )
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize data directory, database schema, and seed settings on startup."""
    ensure_data_dir()
    Base.metadata.create_all(bind=engine)
    ensure_trades_columns()
    with SessionLocal() as db:
        get_or_seed_settings(db)
        seed_default_watchlist(db)
    yield


app = FastAPI(title="Swing Desk API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(data_router)
app.include_router(regime_router)
app.include_router(sectors_router)
app.include_router(screener_router)
app.include_router(risk_router)
app.include_router(planner_router)
app.include_router(journal_router)
app.include_router(backtest_router)


class HealthResponse(BaseModel):
    status: str
    db: str
    timestamp: str


class SettingsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    portfolio_capital: float
    default_risk_pct: float
    monthly_breaker_pct: float
    updated_at: datetime


class SettingsUpdate(BaseModel):
    portfolio_capital: float = Field(gt=0)
    default_risk_pct: float = Field(gt=0, le=100)
    monthly_breaker_pct: float = Field(gt=0, le=100)


@app.get("/api/health", response_model=HealthResponse)
def health_check(db: Session = Depends(get_db)) -> HealthResponse:
    """Verify API availability and live SQLite connectivity."""
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc

    return HealthResponse(
        status="ok",
        db="connected",
        timestamp=datetime.now(timezone.utc).isoformat(),
    )


@app.get("/api/settings", response_model=SettingsRead)
def read_settings(db: Session = Depends(get_db)) -> AppSettings:
    """Fetch portfolio and risk settings, seeding defaults if needed."""
    return get_or_seed_settings(db)


@app.put("/api/settings", response_model=SettingsRead)
def update_settings(
    payload: SettingsUpdate, db: Session = Depends(get_db)
) -> AppSettings:
    """Update portfolio and risk settings."""
    settings = get_or_seed_settings(db)
    settings.portfolio_capital = payload.portfolio_capital
    settings.default_risk_pct = payload.default_risk_pct
    settings.monthly_breaker_pct = payload.monthly_breaker_pct
    settings.updated_at = utc_now()
    db.commit()
    db.refresh(settings)
    return settings


FRONTEND_DIST_DIR = get_frontend_dist_dir()
if os.getenv("SWING_DESK_HEADLESS") != "1" and FRONTEND_DIST_DIR.is_dir():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        """Serve built SPA assets and fallback to index.html for React Router routes."""
        normalized = full_path.lstrip("/")
        if normalized == "api" or normalized.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")

        if normalized:
            candidate = (FRONTEND_DIST_DIR / normalized).resolve()
            dist_root = FRONTEND_DIST_DIR.resolve()
            if candidate.is_file() and candidate.is_relative_to(dist_root):
                return FileResponse(candidate)

        index_file = FRONTEND_DIST_DIR / "index.html"
        if not index_file.is_file():
            raise HTTPException(status_code=404, detail="Frontend build not found")
        return FileResponse(index_file)
