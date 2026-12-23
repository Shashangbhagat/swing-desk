from pathlib import Path
import os
import sys


def is_frozen() -> bool:
    """Return True when running from a PyInstaller frozen executable."""
    return bool(getattr(sys, "frozen", False))


def get_app_root() -> Path:
    """Return the persistent writable root directory for config and SQLite data."""
    if is_frozen():
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def get_frontend_dist_dir() -> Path:
    """Return the directory containing the built React frontend assets."""
    if is_frozen():
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass) / "frontend_dist"
        return Path(sys.executable).resolve().parent / "frontend_dist"
    return Path(__file__).resolve().parents[2] / "frontend" / "dist"


BASE_DIR = get_app_root()

_raw_db_path = os.getenv("SWING_DESK_DB_PATH") or os.getenv("DB_PATH")
_raw_data_dir = os.getenv("SWING_DESK_DATA_DIR")

if _raw_data_dir:
    DATA_DIR = Path(_raw_data_dir)
    if not DATA_DIR.is_absolute():
        DATA_DIR = BASE_DIR / DATA_DIR
elif _raw_db_path:
    _candidate_db = Path(_raw_db_path)
    if not _candidate_db.is_absolute():
        _candidate_db = BASE_DIR / _candidate_db
    DATA_DIR = _candidate_db.parent
else:
    DATA_DIR = BASE_DIR / "data"

if _raw_db_path:
    DB_PATH = Path(_raw_db_path)
    if not DB_PATH.is_absolute():
        DB_PATH = BASE_DIR / DB_PATH
else:
    DB_PATH = DATA_DIR / "swing_desk.db"

DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH.parent.mkdir(parents=True, exist_ok=True)

DATABASE_URL = f"sqlite:///{DB_PATH}"

_raw_origins = os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000,null",
)
CORS_ORIGINS = [origin.strip() for origin in _raw_origins.split(",") if origin.strip()]

