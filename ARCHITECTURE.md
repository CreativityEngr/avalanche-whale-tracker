# Avalanche Whale Tracker Architecture

## V1 Runtime

The app runs as one Express process. In development, Express mounts Vite middleware so `npm start` and `node index.js` serve the React app and API from `http://localhost:3000`. In production, the same entry point serves the built `dist` folder and API routes.

## Production Intelligence Path

V1 keeps the current production intelligence engine as the source of truth for the public dashboard:

```text
provider discovery
-> normalization
-> entity resolution
-> trust filtering
-> behavior classification
-> ranking / weighting
-> API response
```

The production dashboard intentionally does not read Hero or Feed data from the ledger yet. The ledger is present as future infrastructure and background proof-of-coverage tooling.

## Backend Modules

```text
server/
  config/
    env.js                 Runtime settings and provider keys
    walletLabels.js        Verified entity and exchange registry
  routes/
    whaleRoutes.js         Public whale intelligence endpoint
  services/
    addressLabelService.js Entity resolution and label normalization
    glacierService.js      Avalanche Glacier/Data API fetcher
    snowtraceBackfillService.js Historical ledger backfill prototype
    priceService.js        AVAX market price lookup
    ledgerService.js       SQLite ledger foundation
    whaleService.js        Core production intelligence engine
  scripts/
    verifyEntityRegistry.js
    syncLedgerCoverage.js
    validateLedgerEndurance.js
```

## Frontend Modules

```text
src/
  components/              Navbar, logo, footer, timeframe switcher
  sections/                Hero, feed, high movements, holders, native whales
  pages/                   Dedicated Top Holders page
  utils/                   Fetch hook and display formatters
  styles/                  Tailwind entry and global UI treatment
```

## Classification Guardrails

- Accumulation and Distribution are AVAX/WAVAX-only.
- Stablecoin transfers are not treated as bullish or bearish by default.
- Contracts, LP pools, routers, bridges, token contracts, and protocol infrastructure are blocked from whale-feed intelligence.
- Verified exchange/entity labels have priority over inferred or fallback labels.
- Native Whales exclude exchanges, custodians, treasuries, protocols, and infrastructure.
- High Value Activity is intentionally broader than Live Whale Feed and remains independent from the Hero timeframe selector.

## Caching And Stability

The API uses short-lived production caches and stale-safe response handling so warm requests feel fast while degraded provider responses do not poison stable state. The ledger tools maintain separate SQLite state and do not replace production reads in V1.
