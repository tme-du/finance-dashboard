# Mabaje & Co Command Center

Private family finance dashboard. Tracks net worth, bank accounts, transactions, investments, debt, and savings goals via the Plaid API.

## Quick Start

### First time setup
```bash
./setup.sh
```
Then fill in your credentials in `backend/.env`.

### Run the app
```bash
./start.sh
```

### Stop the app
```bash
./stop.sh
```

### Access
- Dashboard: http://localhost:8100
- API Docs: http://localhost:8101/docs

## Companies (LLC compliance)

The Companies page tracks each LLC's state standing, filings, deadlines and records.
Its data is plain files under `llc/` (register, uploaded documents, log), kept out of git.
`llc/AGENT.md` holds the rules for the weekly compliance agent that maintains them.
Uploaded documents are read by the `claude` command-line tool, which must be installed.

Tabs: Overview, To do, Deadlines, Filings (printable worksheets for each filing), Taxes
(profit per company and an estimated-tax figure), Companies and Documents. Business accounts
can be tagged to a company (`accounts.company_id`) so each LLC gets its own profit and loss.

## Taxes (personal)

The Taxes page tracks your personal return year by year: a running federal estimate for the
current year (wages, withholding and LLC profit), estimated payments made, a document checklist
and uploaded tax documents. Its data is plain files under `personal/taxes/`, kept out of git.
Tax tables live in `backend/app/api/v1/taxes.py` (`TAX_TABLES`) and need a new entry each year.

## Credit

The Credit page loads bureau reports (PDF) and score screenshots, and shows accounts matched
across bureaus, negative items with the month each drops off, hard inquiries, a dispute tracker
with printable draft letters, and what changed between two reports from the same bureau.
Data is plain files under `personal/credit/`, kept out of git. Reading a report needs
`pdftotext` (`brew install poppler`) and the `claude` command-line tool.

## Scripts

| Script       | Purpose                                       |
|-------------|-----------------------------------------------|
| `./setup.sh` | First-time setup — creates venv, installs deps, copies `.env` |
| `./start.sh` | Starts both backend and frontend              |
| `./stop.sh`  | Kills processes on ports 8100 and 8101        |

## Stack

- **Backend**: Python, FastAPI, SQLAlchemy, SQLite
- **Frontend**: React, TypeScript, Tailwind CSS, Vite, Recharts
- **Data**: Plaid API for bank connections

## Prerequisites

- Python 3.9+
- Node.js 18+
- Plaid account with sandbox credentials

## Manual Setup

If you prefer to set up manually instead of using `./setup.sh`:

```bash
# Backend
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Fill in your Plaid credentials in .env

# Frontend
cd frontend
npm install
```

## Running Manually

```bash
# Terminal 1 — Backend
cd backend
source venv/bin/activate
uvicorn app.main:app --reload --port 8101

# Terminal 2 — Frontend
cd frontend
npm start
```

## Connecting Your First Account

1. Start the app and open http://localhost:8100
2. Click **Connect Account** (or the Plaid Link button)
3. In sandbox mode, use these test credentials:
   - Username: `user_good`
   - Password: `pass_good`
4. Select any bank and accounts to link
5. Your balances and transactions will appear on the dashboard

## Ports

| Service  | Port | URL                          |
|----------|------|------------------------------|
| Frontend | 8100 | http://localhost:8100         |
| Backend  | 8101 | http://localhost:8101         |
| API Docs | 8101 | http://localhost:8101/docs    |
| Health   | 8101 | http://localhost:8101/health  |

> Do **not** use port 3000 or anything in the 3000s — other projects use those.

## Environment Variables

Located in `backend/.env` (copied from `.env.example` during setup):

| Variable              | Description                    |
|-----------------------|--------------------------------|
| `PLAID_CLIENT_ID`     | Your Plaid client ID           |
| `PLAID_SANDBOX_SECRET`| Your Plaid sandbox secret      |
| `PLAID_ENV`           | Plaid environment (`sandbox`)  |
| `DATABASE_URL`        | SQLite path (auto-created)     |

## Project Structure

```
command-center/
├── backend/
│   ├── app/              # FastAPI application
│   ├── requirements.txt  # Python dependencies
│   ├── .env.example      # Environment template
│   └── mabajeco.db       # SQLite database (auto-created)
├── frontend/
│   ├── src/              # React application
│   ├── package.json      # Node dependencies
│   └── vite.config.ts    # Vite configuration
├── start.sh              # Start both servers
├── stop.sh               # Stop both servers
└── setup.sh              # First-time setup
```
