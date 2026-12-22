from collections.abc import Generator
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import DATA_DIR, DB_PATH, DATABASE_URL


def ensure_data_dir() -> None:
    """Create the backend data directory and DB parent directory if missing."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)


ensure_data_dir()

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Declarative base for SQLAlchemy models."""


def get_db() -> Generator[Session, None, None]:
    """Yield a database session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_trades_columns() -> None:
    """Safely add SW-08 columns to an existing SQLite trades table without losing data."""
    expected_columns = {
        "secondary_setups": "VARCHAR(200)",
        "initial_stop_loss": "FLOAT",
        "trailing_stop": "FLOAT",
        "gross_pnl": "FLOAT",
        "net_pnl": "FLOAT",
        "r_multiple": "FLOAT",
        "exit_reason": "VARCHAR(32)",
    }
    with engine.begin() as conn:
        rows = conn.execute(text("PRAGMA table_info(trades)")).fetchall()
        existing = {row[1] for row in rows}
        for col_name, col_type in expected_columns.items():
            if col_name not in existing:
                conn.execute(
                    text(f"ALTER TABLE trades ADD COLUMN {col_name} {col_type}")
                )
        conn.execute(
            text(
                "UPDATE trades SET initial_stop_loss = stop_loss WHERE initial_stop_loss IS NULL"
            )
        )
