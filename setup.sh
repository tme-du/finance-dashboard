#!/bin/bash
set -e

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo ""
echo "  MABAJE & CO // COMMAND CENTER"
echo "  Setup Script"
echo ""

# Backend setup
echo "→ Setting up Python backend..."
cd "$ROOT_DIR/backend"

if [ ! -d "venv" ]; then
  python3 -m venv venv
  echo "  ✓ Virtual environment created"
else
  echo "  ✓ Virtual environment already exists"
fi

source venv/bin/activate
pip install -r requirements.txt --quiet
echo "  ✓ Python dependencies installed"

# Check .env
if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "  ✓ .env created from .env.example"
  echo ""
  echo "  ⚠ IMPORTANT: Fill in your credentials in backend/.env:"
  echo "    - PLAID_CLIENT_ID"
  echo "    - PLAID_SANDBOX_SECRET"
  echo "    - ANTHROPIC_API_KEY"
  echo ""
else
  echo "  ✓ .env already exists"
fi

deactivate
cd "$ROOT_DIR"

# Frontend setup
echo "→ Setting up React frontend..."
cd "$ROOT_DIR/frontend"
npm install --silent
echo "  ✓ Node dependencies installed"
cd "$ROOT_DIR"

echo ""
echo "  ✓ Setup complete. Run ./start.sh to launch the app."
echo ""
