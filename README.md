# Swing Desk — NSE Cash Equity Swing Trading Command Center

A local-first, rule-enforced Indian NSE Cash Equity swing trading workstation built for macOS (Apple Silicon) and desktop workflows.

Swing Desk combines **EOD market data ingestion**, **Market Regime classification**, **Sector Relative Strength ranking**, **Technical + Delivery Screener**, **ASM/Earnings/Clustering exclusion guards**, **Fixed-Fractional Position Sizing + Zerodha GTT helper**, and a **Trade Journal with Trailing Stops & Monthly Drawdown Circuit Breaker** — backed by a local SQLite database so your data never leaves your machine.

---

## Tech Stack

- **Backend:** Python 3.11+, FastAPI, SQLAlchemy, SQLite (`backend/data/swing_desk.db`), Pandas, yfinance
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Recharts, TradingView `lightweight-charts`, Lucide Icons

---

## Quick Start

### 1. Prerequisites
- Python `3.11+`
- Node.js `20+` and `npm`

### 2. One-Time Setup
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

### 3. Launch with One Command
From the repository root:
```bash
./start.sh
```
This boots the FastAPI backend (`http://localhost:8000`), starts the Vite UI (`http://localhost:5173`), waits until both respond, and opens the dashboard in your default browser. Press `Ctrl+C` in the terminal to cleanly shut down both servers.

### Manual Run (Two Terminals)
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

## How to Get the Most Out of Swing Desk

Swing Desk is designed around a disciplined **post-market EOD routine** (15–20 minutes after NSE close) and a **weekend review loop**:

### Daily Post-Market Workflow

1. **Sync EOD Data (`/data` & `/screener`)**
   - On **`/data`**, click **Sync Market Indices (1Y Daily)** to cache Nifty 50 (`^NSEI`), Nifty Midcap 150, India VIX (`^INDIAVIX`), and 7 NSE sectoral indices.
   - Fetch or upload NSE's **`sec_bhavdata_full_DDMMYYYY.csv`** (`EQ` series + delivery volume). If NSE blocks automated requests (`403`/`404`), download the file directly from NSE Archives in your browser and drag-and-drop it into the uploader.
   - On **`/screener`**, click **Sync Stock Bars (6M)** to refresh daily OHLCV history for your watchlist.

2. **Check Market Regime First (`/`)**
   - Before scanning stocks, check the top regime banner:
     - **GREEN (Risk-On):** Full configured risk per trade (e.g., `1.0%`), up to `6` open positions.
     - **YELLOW (Choppy / Caution):** Half risk per trade, max `3` open positions — A+ setups only.
     - **RED (Risk-Off):** `0%` new risk, `0` new positions — protect open stops and hold cash.
   - India VIX spikes (`>= 18` caution, `>= 20` or `+25%` 5D surge -> `RED`) and Nifty/Midcap divergence automatically tighten posture.

3. **Focus on Leading Sectors (`/sectors`)**
   - Inspect sectors ranked by **Composite RS Score** (`0.4 × 1M RS + 0.6 × 3M RS` vs. Nifty 50).
   - Concentrate your scanning energy on the **Top 2–3 Focus Sectors** marked `LEADING` or `IMPROVING`, and compare 60-day normalized curves against Nifty 50.

4. **Screen Setups & Exclusion Flags (`/screener`)**
   - Run scans for **Tight Base Breakouts** (`<= 10%` 12–15d consolidation near 60-day highs) and **Rising 20 EMA Pullbacks**.
   - Look for candidates in **Focus Sectors** (emerald star) with **Delivery % Spikes** above their 20-day Bhavcopy average.
   - Open **Manage Risk Flags** to sync upcoming earnings calendars and upload ASM/GSM surveillance CSVs; toggle **Hide Blocked (ASM/Earnings)** to avoid binary event risk.
   - Click any ticker symbol to open the **120-Day Daily Candlestick Chart** (`20 EMA`, `50 EMA`, volume, and suggested Entry/Stop lines).

5. **Size & Plan with Rule Checks (`/planner`)**
   - Click **Plan Trade →** on any screener candidate to auto-hydrate Symbol, Sector, Setup, Entry, Stop-Loss, and a default `1:2.5` Target.
   - Review the **7-point Rulebook Checklist** (Regime, `<= 8%` stop distance, `>= 1:2` R:R, `25%` single-stock allocation cap, ASM/Earnings, Sector Clustering `<= 2`, and Max Open Positions).
   - Copy the **Zerodha GTT (Single Buy Entry + OCO Stop-Loss / Target)** levels and note the **Skip If Gap Above (`+2.5%`)** ceiling so you never chase gap-ups.
   - Click **Save as Planned Trade**, then click **Mark Open** once filled.

6. **Manage Stops, Charges & Drawdown (`/journal`)**
   - Track **Open Positions** against cached daily closes with automated management prompts:
     - **`MOVE TO BREAKEVEN`** at `+1R`
     - **`TRAIL 2R`** at `+2R`
     - **`TIME STOP WARN`** if stagnant for `10+` trading days
   - **Trail Stop** enforces the rulebook guard: stops can only move **upward** (never widened downward).
   - When exiting, **Close Trade** pre-calculates Indian equity delivery charges (STT, NSE txn, SEBI fee, stamp duty, GST, and DP charge — editable to match your broker contract note).
   - Keep an eye on the **Monthly Drawdown Breaker** (`-5%` default in **Settings**). Wait until you have logged **20–30 closed trades** before modifying your strategy rules.

---

## Configuration & Customization

- **Capital & Risk Settings:** Click **Settings** in the top bar to configure `Portfolio Capital (INR)`, `Risk per Trade (%)`, and `Monthly Breaker (%)` (persisted in SQLite `app_settings`).
- **Watchlist:** On `/screener`, click **Manage Watchlist** to add or remove NSE symbols (seeded with 38 liquid large/midcap stocks across 7 Nifty sectors on first startup).
- **Environment Variables:** See [backend/.env.example](backend/.env.example) (`DB_PATH`, `CORS_ORIGINS`).

---

## Privacy & Local Data

All SQLite databases (`backend/data/swing_desk.db`) and cached NSE Bhavcopy CSVs (`backend/data/bhavcopy/`) stay strictly local on your machine and are excluded via `.gitignore`.
