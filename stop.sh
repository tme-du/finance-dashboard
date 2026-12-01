#!/bin/bash

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo ""
echo "  MABAJE & CO // COMMAND CENTER"
echo "  Stopping..."
echo ""

# Kill from saved PIDs
if [ -f "$ROOT_DIR/.pids" ]; then
  while read pid; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null
    fi
  done < "$ROOT_DIR/.pids"
  rm "$ROOT_DIR/.pids"
fi

# Also kill by port in case PIDs are stale
lsof -ti:8100 | xargs kill -9 2>/dev/null || true
lsof -ti:8101 | xargs kill -9 2>/dev/null || true

echo "  ✓ Stopped"
echo ""
