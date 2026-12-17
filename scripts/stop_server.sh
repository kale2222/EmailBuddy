#!/usr/bin/env bash
set -euo pipefail

GUI_DOMAIN="gui/$(id -u)"
PLIST_LABEL="local.emailbuddy.server"

# Stop the on-demand launchd service if running
launchctl kill SIGTERM "$GUI_DOMAIN/$PLIST_LABEL" 2>/dev/null || true
sleep 1

# Force-stop any lingering listener on port 8000 (e.g. open SSE stream holding graceful shutdown)
if command -v lsof >/dev/null 2>&1; then
  STRAY="$(lsof -ti tcp:8000 -sTCP:LISTEN || true)"
  if [[ -n "$STRAY" ]]; then
    kill -9 $STRAY 2>/dev/null || true
    echo "Stopped EmailBuddy backend on port 8000 ($STRAY)."
  else
    echo "EmailBuddy backend is stopped."
  fi
fi
