# Avalanche Whale Tracker

Premium Avalanche whale intelligence for major AVAX flows, exchange movement, native whale positioning, and high-value C-Chain activity.

Avalanche Whale Tracker is built to feel closer to an institutional intelligence terminal than a block explorer. The V1 dashboard focuses on clean signal: live whale behavior, cumulative movement composition, native whale positioning, top AVAX holders, and broader recent high-value C-Chain activity.

## V1 Highlights

- Live Whale Feed for curated AVAX/WAVAX whale behavior
- Hero cumulative flow composition across AVAX, USDT, and USDC
- Dedicated Top 50 AVAX Holders page
- Top 10 Native AVAX Whales section
- Broader Recent High Movements stream for important C-Chain activity
- Verified exchange/entity labeling with strict contract and infrastructure filtering
- Premium dark interface with responsive desktop and mobile layouts
- Background ledger foundation for future historical source-of-truth work

## Tech Stack

- React
- TailwindCSS
- Framer Motion
- Recharts
- Node.js
- Express
- SQLite ledger foundation

## Data Sources

- Avalanche Glacier API for live C-Chain intelligence
- Snowtrace API for entity enrichment and historical ledger backfill work
- DexScreener for AVAX market pricing

## Getting Started

```bash
npm install
cp .env.example .env
npm start
```

Open:

```text
http://localhost:3000
```

`npm start` and `node index.js` both run the Express app. In development, Express mounts Vite middleware. After `npm run build`, the same server serves the production `dist` build.

## Environment

Create `.env` from `.env.example`:

```bash
GLACIER_API_KEY=your_glacier_key
SNOWTRACE_API_KEY=your_snowtrace_key
WHALE_THRESHOLD_USD=50000
```

`GLACIER_API_KEY` and `SNOWTRACE_API_KEY` are optional for local UI development but recommended for real data quality.

## Scripts

```bash
npm start
npm run build
node index.js
npm run test:entities
npm run ledger:sync
npm run ledger:endurance
```

## API

```text
GET /health
GET /api/whales?timeframe=24h
GET /api/whales?timeframe=7d
GET /api/whales?timeframe=30d
```

## Project Structure

```text
src/
  components/   Shared navigation, logo, footer, controls
  sections/     Hero, feed, holders, native whales, high movements
  pages/        Dedicated Top Holders page
  styles/       Tailwind entry and global UI polish
  utils/        Fetch hook and formatters

server/
  config/       Environment and wallet/entity registry
  routes/       Express API routes
  services/     Whale engine, labels, price, Glacier, Snowtrace, ledger
  scripts/      Registry checks and ledger sync tools
  utils/        Small TTL cache helpers
```

## V1 Scope

V1 uses the stable production intelligence engine for the live dashboard. The SQLite ledger is committed as future infrastructure and background tooling, but Hero and Feed reads remain production-engine backed until historical coverage is complete enough to become authoritative.

## Verification

Before shipping changes:

```bash
npm run build
Invoke-RestMethod "http://localhost:3000/health"
Invoke-RestMethod "http://localhost:3000/api/whales?timeframe=24h"
Invoke-RestMethod "http://localhost:3000/api/whales?timeframe=7d"
Invoke-RestMethod "http://localhost:3000/api/whales?timeframe=30d"
```
