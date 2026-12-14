# ArthaLedger — Indian Stock Portfolio Tracker & Historical Profit/Loss Simulator

A production-quality full-stack web application for tracking Indian equity investments (**NSE** & **BSE**) and simulating the exact profit or loss you would have realized if you had sold individual stocks or your complete portfolio on any historical trading date.

> **Analytics Only:** No live broker integration, order execution, or fabricated stock prices. All valuations and simulations use real historical end-of-day (EOD) market data cached in PostgreSQL.

---

## Key Features

- **Genuine Indian Market Data (NSE & BSE):**
  - Primary provider: **TejHQ Indian Markets** (`https://api.tejhq.dev`) using keyless `/v1/ohlcv/{exchange}/{symbol}`, `/v1/snapshot/{exchange}`, and `/v1/actions/{symbol}` endpoints, with optional free-tier API key support for `/v1/adjusted/{exchange}/{symbol}`.
  - Fallback provider: **Yahoo Finance** (`.NS` / `.BO` chart API) when TejHQ lacks early BSE coverage (pre-2024-07-08) or is temporarily unavailable.
  - Incremental PostgreSQL caching (`HistoricalPrice` unique on `stockId + exchange + tradingDate`), rate limiting, exponential-backoff retries, and scheduled post-market EOD sync (18:50 & 21:45 IST Mon–Fri).
- **Stock Search & Master Catalog:**
  - Search across NSE and BSE listings by company name, symbol, or ISIN.
  - Prevents duplicate `(symbol, exchange)` records while tracking NSE and BSE listings independently and surfacing demerger/symbol-transition notices (e.g., `TATAMOTORS` → `TMPV` / `TMCV`).
- **Portfolio & Lot-Level Transaction Ledger:**
  - Record multiple purchase lots of the same stock with date, quantity, price per share, brokerage/charges, and notes.
  - Supports recorded sales, partial sales, FIFO (default) and Weighted Average cost allocation.
- **Historical Sell Simulator (Core Feature):**
  - Simulate selling a single stock (full or partial quantity) or your entire portfolio on any historical date.
  - Retrieves actual exchange closing prices (falling back to the most recent prior trading close on weekends/holidays and displaying the exact price date used).
  - Computes gross sale value, allocated cost basis, gross P&L, return %, estimated Indian equity delivery charges (STT, exchange fee, SEBI turnover fee, 18% GST, DP charge), estimated net P&L, and dividends earned up to the sale date—without mutating your actual portfolio.
- **Historical Portfolio Valuation & Stock Detail Pages:**
  - Evaluate portfolio value on any historical date and view timelines across `1M`, `3M`, `6M`, `1Y`, `3Y`, `5Y`, `ALL`, and `Custom` ranges.
  - Per-stock OHLC charts (Daily / Weekly / Monthly), dividend history, and corporate actions (splits, bonuses, rights, mergers) with explicit coverage warnings.
- **INR Formatting & Light/Dark UI:**
  - Indian numbering (`₹1,25,000.00`), tabular numerals, light and dark themes, and explicit data provenance badges (`Recorded Transaction`, `Exchange EOD (TejHQ)`, `Yahoo Finance Fallback`, `Estimated Hypothetical`).

---

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Radix/Shadcn UI primitives, React Router, TanStack Query, Recharts, React Hook Form, Zod, Lucide React, Day.js, Axios.
- **Backend:** Node.js, Express.js, TypeScript, Zod, Axios, Day.js, node-cron, Helmet, Express Rate Limit.
- **Database:** PostgreSQL + Prisma ORM (`Decimal` / `NUMERIC` columns for all monetary & quantity fields).

---

## Setup & Installation

### 1. Prerequisites
- Node.js `>= 20`
- PostgreSQL `>= 15` (or use the included `embedded-postgres` dev script `npm run db:start` which runs a local PostgreSQL cluster in `backend/.pgdata` without requiring system installation).

### 2. Install Dependencies
```bash
npm --prefix backend install
npm --prefix frontend install
```

### 3. Configure Environment Variables
Copy `backend/.env.example` to `backend/.env` and update values as needed:
```env
PORT=4000
NODE_ENV=development
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/portfolio_tracker?schema=public"
JWT_SECRET="replace-with-a-strong-random-32-char-secret"
CORS_ORIGIN="http://localhost:5173"

# Optional free-tier API key from https://tejhq.dev/keys (unlocks /v1/adjusted)
TEJHQ_API_KEY=""
TEJHQ_BASE_URL="https://api.tejhq.dev"
ENABLE_BACKGROUND_SYNC="true"
```

### 4. Start PostgreSQL & Push Prisma Schema
If you don't have a separate PostgreSQL server running, start the local embedded PostgreSQL server in a terminal:
```bash
npm run db:start
```
Then push the Prisma schema and generate the Prisma client:
```bash
npm run db:push
```

### 5. Run Development Servers
Start backend (`http://localhost:4000`) and frontend (`http://localhost:5173`) in separate terminals:
```bash
npm run dev:backend
npm run dev:frontend
```

---

## Market Data Provider Setup (TejHQ Indian Markets)

1. **Keyless Tier (Default):** Works out of the box with zero configuration using `https://api.tejhq.dev/v1/ohlcv/{exchange}/{symbol}`, `/v1/snapshot/{exchange}`, and `/v1/actions/{symbol}`.
2. **Optional Free Key Tier:** Obtain a free key (1,000 calls/day) at [https://tejhq.dev/keys](https://tejhq.dev/keys) and set `TEJHQ_API_KEY` in `backend/.env`. The backend automatically upgrades requests to `/v1/adjusted/{exchange}/{symbol}` while keeping credentials strictly server-side.
3. **Fallback:** If TejHQ has no rows for an older BSE range (pre-`2024-07-08`) or is unreachable, `marketDataService` automatically falls back to Yahoo Finance (`SYMBOL.NS` / `SYMBOL.BO`) and labels rows as `YAHOO_FINANCE`.

---

## Testing & Verification

```bash
# Backend TypeScript check & Vitest unit tests (FIFO, Weighted Average, splits, bonuses, dividends, charges)
npm run build:backend
npm run test:backend

# Frontend TypeScript check & Vite production bundle
npm run build:frontend
```

---

## Production Deployment (Vercel FE + Vercel BE + Supabase DB)

This repository is structured as a monorepo with two deployable root directories (`frontend/` and `backend/`):

### 1. Database (Supabase PostgreSQL — Isolated `portfolio_tracker` Schema)
1. Copy your Supabase **Transaction Pooler** connection string (`port 6543`) and append `?schema=portfolio_tracker&pgbouncer=true&connection_limit=1` so all ArthaLedger tables stay isolated from any existing `public` schema tables.
2. Push the Prisma schema once from your machine:
   ```bash
   cd backend
   DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?schema=portfolio_tracker&pgbouncer=true&connection_limit=1" npx prisma db push
   ```

### 2. Backend API (Vercel Serverless)
1. In Vercel, import this GitHub repository and set **Root Directory** to `backend`.
2. `backend/vercel.json` routes all requests to `backend/api/index.ts`.
3. Add Environment Variables in Vercel:
   - `DATABASE_URL` (Supabase Transaction Pooler URL)
   - `JWT_SECRET` (strong 32+ char secret)
   - `CORS_ORIGIN` (your deployed frontend URL, e.g. `https://arthaledger.vercel.app`)
   - `TEJHQ_API_KEY` (optional free key from `https://tejhq.dev/keys`)
   - `ENABLE_BACKGROUND_SYNC=false` (serverless functions do not run cron daemons; use Vercel Cron or manual sync)

### 3. Frontend (Vercel Vite SPA)
1. In Vercel, import the same GitHub repository as a second project and set **Root Directory** to `frontend`.
2. Framework Preset: **Vite** (`frontend/vercel.json` handles React Router SPA rewrites).
3. Add Environment Variable in Vercel:
   - `VITE_API_URL` = `https://<your-backend-project>.vercel.app/api`
