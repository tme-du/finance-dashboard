#!/bin/bash

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo ""
echo "  MABAJE & CO // COMMAND CENTER"
echo "  Starting..."
echo ""

# Check .env exists
if [ ! -f "$ROOT_DIR/backend/.env" ]; then
  echo "  ✗ backend/.env not found. Run ./setup.sh first."
  exit 1
fi

# Check venv exists
if [ ! -d "$ROOT_DIR/backend/venv" ]; then
  echo "  ✗ Python venv not found. Run ./setup.sh first."
  exit 1
fi

# Kill anything already on our ports
lsof -ti:8100 | xargs kill -9 2>/dev/null || true
lsof -ti:8101 | xargs kill -9 2>/dev/null || true

# Start backend
echo "→ Starting backend on port 8101..."
cd "$ROOT_DIR/backend"
source venv/bin/activate
uvicorn app.main:app --reload --port 8101 --host 127.0.0.1 \
  --log-level warning &
BACKEND_PID=$!
cd "$ROOT_DIR"

# Wait for backend to be ready
echo "  Waiting for backend..."
for i in {1..20}; do
  if curl -s http://localhost:8101/health > /dev/null 2>&1; then
    echo "  ✓ Backend ready"
    break
  fi
  sleep 0.5
done

# Start frontend
echo "→ Starting frontend on port 8100..."
cd "$ROOT_DIR/frontend"
BROWSER=none PORT=8100 npm start > /dev/null 2>&1 &
FRONTEND_PID=$!
cd "$ROOT_DIR"

# Save PIDs for stop script
echo $BACKEND_PID > "$ROOT_DIR/.pids"
echo $FRONTEND_PID >> "$ROOT_DIR/.pids"

echo ""
echo "  ✓ COMMAND CENTER RUNNING"
echo ""
echo "  Dashboard  →  http://localhost:8100"
echo "  API Docs   →  http://localhost:8101/docs"
echo ""
echo "  Press Ctrl+C or run ./stop.sh to shut down"
echo ""

# Open browser
sleep 3
open http://localhost:8100 2>/dev/null || xdg-open http://localhost:8100 2>/dev/null || true

# Trap Ctrl+C to clean up
trap "echo ''; echo '  Stopping...'; kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; rm -f '$ROOT_DIR/.pids'; exit 0" INT TERM

# Wait
wait
