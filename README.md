# Swing Desk

> A local-first NSE swing trading command center for disciplined trend following. No F&O, no paid APIs, ~15 minutes after market close.

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)

<!-- Drop screenshots or a demo GIF here before publishing, e.g.:
![Swing Desk Demo](docs/demo.gif)
-->

---

## Why Swing Desk?

- **Local-First SQLite Architecture:** All trades, watchlists, backtest profiles, and NSE Bhavcopy data stay strictly on your machine (`backend/data/swing_desk.db`) — zero cloud subscriptions or paid market data APIs.
- **Rule-Enforced Execution:** Built-in guardrails enforce **Market Regime** gating, **Sector & Stock Relative Strength**, **ASM/GSM & Earnings exclusions**, sector concentration limits, and a **−5% monthly drawdown breaker**.
- **NSE Cash Equity Only:** Long-only end-of-day trend following across liquid NSE stocks — no intraday noise or F&O.
- **Built for Zerodha GTT:** Generates copy-ready Single Entry and OCO Stop/Target values along with estimated Indian CNC delivery charges (STT, exchange/SEBI fees, stamp duty, GST, and DP charges).

---

## Key Features

- **Market Regime & Sector RS (`/` & `/sectors`):** Evaluates Nifty 50, Nifty Midcap 150, and India VIX for **GREEN / YELLOW / RED** regime gating (`1.0%` vs `0.5%` vs `0%` risk, position slot caps) and ranks 7 NSE sectoral indices vs. Nifty 50 to surface the top 2–3 Focus Sectors.
- **Multi-Setup Screener (`/screener`):** Detects **`BASE_BREAKOUT`**, **`EMA20_PULLBACK`**, **`VCP`**, and **`GAP_UP_PULLBACK`** with multi-pattern **confluence tracking**, **Stock-Level RS (`P0–P100`)** and `Leaders Only` filter, **Delivery Spike** detection from NSE Bhavcopy CSVs, ASM/GSM & earnings flags, and an interactive `lightweight-charts` candlestick modal (with 9/15/20/50 EMA overlays).
- **Backtest-Aware Auto-Planner:** One-click **Dry Run** preview (`Auto-Plan Top Setups`) that enforces regime caps, monthly drawdown breaker, sector cap (`2` max), stop-loss cap (`8%`), and anti-chase gap rules, and optionally blocks negative-expectancy setups or auto-selects exit modes using your cached backtest profile.
- **Trade Planner & Partial Exits (`/planner`):** Fixed-fractional share sizing (`25%` single-stock cap), 7-point rule checklist, and both **`Fixed OCO Target`** (`FIXED_OCO`) and **`2-Part Exit (50% @ +2R + Breakeven + 9/20 EMA Trail)`** (`PARTIAL_TRAIL`) Zerodha GTT helper cards.
- **Journal & Analytics (`/journal`):** Tracks open positions against cached closes with `+1R` breakeven prompts, **Book 50% @ +2R** partial exits, live `TRAIL EXIT` alerts, upward-only stop trailing, CNC charge calculation, CSV export, and setup-by-setup win rate & expectancy analytics.
- **1Y Local Backtester (`/backtest`):** Zero-look-ahead day-by-day replay over cached `daily_bars` with simulated regime filter, `+2.5%` gap-up skip rule, equity curve, setup/regime breakdowns, and **`Save & Calibrate Auto-Planner`**.
- **Playbook & Daily Routine (`/playbook`):** Interactive post-market checklist persisted daily in `localStorage`, paired with live regime action guidance and backtest calibration-age reminders.
- **Local Data Engine (`/data`):** Caches 1Y Nifty & sectoral daily OHLCV bars via `yfinance` and ingests NSE `sec_bhavdata_full_*.csv` Bhavcopy files (`EQ` series + delivery volume) via auto-fetch or manual CSV upload.

---

## Quick Start

### Windows Downloads (Pre-Built, Zero Setup)

| Edition | Experience | Approx. Size | Artifact | How to Run |
|---|---|---|---|---|
| **Standalone Browser `.exe`** | Double-click opens a console window + your default browser (`http://127.0.0.1:8000`); SQLite DB persists in `data\` next to `SwingDesk.exe` | ~85 MB zipped | `SwingDesk-Windows-Standalone.zip` | Unzip and double-click `SwingDesk\SwingDesk.exe` |
| **Desktop App Installer (Electron)** | Native Windows installer & dedicated app window (no terminal window); SQLite DB persists in `%APPDATA%\Swing Desk\data\` | ~155 MB | `SwingDesk-Setup-*.exe` | Run the installer and launch **Swing Desk** from the Start Menu or Desktop |

### Windows (From Source, No Coding Required)

1. Download and unzip this folder (or `git clone`).
2. Double-click **`setup.bat`** (first time only — installs Python/Node via `winget` if needed, creates `backend\.venv`, installs dependencies, and creates a **Swing Desk** shortcut on your Desktop).
   > *If Windows SmartScreen shows "Windows protected your PC", click **More info → Run anyway**.*
3. Double-click **`start.bat`** (or the Desktop shortcut) — starts the backend and frontend minimized and opens `http://127.0.0.1:5173` automatically.
4. Leave the two minimized terminal windows running while trading, and double-click **`stop.bat`** when finished.

### macOS / Linux

#### Prerequisites
- Python `3.11+`
- Node.js `20+` and `npm`

#### One-Time Setup
```bash
# Backend virtual environment & dependencies
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
cd ..

# Frontend packages
cd frontend
npm install
cd ..
```

#### One-Command Launch
```bash
./start.sh
```
Starts FastAPI (`http://localhost:8000`) and Vite (`http://localhost:5173`), waits for both to respond, and opens the dashboard. Press `Ctrl+C` to cleanly stop both servers.

#### Manual Run (Two Terminals)
```bash
# Terminal 1 — Backend (port 8000)
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload --port 8000

# Terminal 2 — Frontend (port 5173)
cd frontend
npm run dev
```

---

## Daily & Monthly Operating Cadence

| Cadence | Route(s) | Actions |
|---|---|---|
| **Daily (after 6:00 PM IST)** | `/data` → `/` → `/screener` → `/journal` | Sync indices & upload Bhavcopy CSV (`/data`) → check Market Regime (`/`) → if Green/Yellow, run **Auto-Plan Top Setups** dry run & queue `PLANNED` trades (`/screener`) → review open stops, `+1R` breakeven, `50% @ +2R`, & `TRAIL EXIT` alerts (`/journal`). |
| **Market Hours (9:15 AM – 3:30 PM IST)** | `/planner` | Place Zerodha entry GTT before 9:15 AM, skip if stock gaps up `> +2.5%`, mark `OPEN` once filled and arm OCO Stop/Target. |
| **Monthly (or watchlist / regime shift)** | `/backtest` | Run **Save & Calibrate Auto-Planner** to refresh edge filters (`ALLOW` / `BLOCK` / `LOW_SAMPLE`) and optimal exit modes without curve-fitting daily. |

---

## Tech Stack & Folder Structure

- **Backend:** Python 3.11+, FastAPI, SQLAlchemy, SQLite, Pandas, yfinance
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Recharts, TradingView `lightweight-charts`, Lucide Icons

```text
swing-desk/
├── setup.bat                  # Windows first-time one-click setup
├── start.bat                  # Windows one-click launcher
├── stop.bat                   # Windows clean shutdown
├── start.sh                   # macOS / Linux one-command launcher
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI entrypoint & lifespan DB init
│   │   ├── config.py          # DB path & CORS settings
│   │   ├── db.py              # SQLite engine & additive column migrations
│   │   ├── models.py          # SQLAlchemy models (trades, bhavcopy, bars, profiles)
│   │   ├── routers/           # data, regime, sectors, screener, risk, planner, journal, backtest
│   │   └── services/          # Screener detectors, RS ranking, auto-planner, backtester, journal
│   ├── data/                  # Auto-created SQLite DB & cached Bhavcopy CSVs (gitignored)
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── src/
    │   ├── api/client.ts      # Typed FastAPI API client
    │   ├── components/        # Layout, AutoPlanModal, RiskFlagsModal, StockChartModal, CloseTradeModal, SettingsModal
    │   ├── pages/             # Regime (/), Sectors (/sectors), Screener (/screener), Planner (/planner),
    │   │                      # Journal (/journal), Backtest (/backtest), Playbook (/playbook), Data Sync (/data)
    │   └── App.tsx
    └── package.json
```

---

## Disclaimer

Swing Desk is an **educational and personal workflow tool**, not SEBI-registered investment advice. It does not connect to or auto-execute live broker orders. All historical backtests use locally cached daily bars and are subject to survivorship bias, corporate-action adjustments, gaps, and execution slippage. Trade strictly at your own risk.
