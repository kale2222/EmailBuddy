#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "🚀 Starting EmailBuddy v0.1..."

cleanup() {
  echo ""
  echo "🛑 Stopping EmailBuddy..."
  kill 0 2>/dev/null || true
}
trap cleanup EXIT INT TERM

(
  cd "$ROOT_DIR/backend"
  uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
) &

(
  cd "$ROOT_DIR/frontend"
  npm run dev -- --host 127.0.0.1 --port 5173
) &

echo "✅ Backend:  http://127.0.0.1:8000"
echo "✅ Frontend: http://127.0.0.1:5173"
wait
