#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"
FRONTEND_DIR="$SCRIPT_DIR/frontend"
UVICORN_BIN="$BACKEND_DIR/.venv/bin/uvicorn"

if [ ! -x "$UVICORN_BIN" ]; then
  echo "Error: backend virtual environment not found at $UVICORN_BIN"
  echo "Run: cd backend && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt"
  exit 1
fi

BACKEND_PID=""
FRONTEND_PID=""

kill_tree() {
  local pid=$1
  local children
  children=$(pgrep -P "$pid" 2>/dev/null || true)
  for child in $children; do
    kill_tree "$child"
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  trap - INT TERM EXIT
  echo ""
  echo "Stopping Swing Desk servers..."
  if [ -n "$BACKEND_PID" ]; then
    kill_tree "$BACKEND_PID"
  fi
  if [ -n "$FRONTEND_PID" ]; then
    kill_tree "$FRONTEND_PID"
  fi
  sleep 0.3
  exit 0
}

trap cleanup INT TERM EXIT

echo "Starting Swing Desk backend (http://localhost:8000)..."
"$UVICORN_BIN" app.main:app --app-dir "$BACKEND_DIR" --reload --port 8000 &
BACKEND_PID=$!

echo "Starting Swing Desk frontend (http://localhost:5173)..."
npm run dev --prefix "$FRONTEND_DIR" &
FRONTEND_PID=$!

sleep 2

for _ in $(seq 1 30); do
  if curl -sf "http://127.0.0.1:8000/api/health" >/dev/null 2>&1 && \
     curl -sf "http://localhost:5173" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

echo "Swing Desk is ready at http://localhost:5173"
if command -v open >/dev/null 2>&1; then
  open "http://localhost:5173"
fi

wait "$BACKEND_PID" "$FRONTEND_PID"
