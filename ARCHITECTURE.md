# Avalanche Whale Tracker Architecture

## Current Phase

The app now runs as one Express process. In development, Express mounts Vite middleware so `npm start` and `node index.js` both serve the React app and the live API from `http://localhost:3000`. In production, `node index.js` serves the built `dist` folder and the same `/api/whales` endpoint.

## Backend Modules

```text
server/
  config/
    env.js              Runtime settings and API configuration
    walletLabels.js     Expandable exchange and smart-wallet mapping
  routes/
    whaleRoutes.js      Public whale intelligence endpoint
  services/
    glacierService.js   Avalanche Glacier/Data API transaction fetcher
    covalentService.js  Optional fallback/enrichment placeholder
    priceService.js     DexScreener AVAX price lookup with fallback
    labelingService.js  Exchange, unknown wallet, and smart wallet labeling
    whaleService.js     Normalization, detection, chart, pulse, spotlights
  utils/
    cache.js            Small TTL cache for API stability
```

## Frontend Modules

```text
src/
  components/           Shared layout and navigation
  sections/             Premium homepage sections
  styles/               Tailwind entry and global surface styles
  utils/                Fetch hook and display formatters
```

## Whale Detection

The backend pulls recent successful Avalanche C-Chain transactions from the Avalanche Data API, converts native transaction value from wei to AVAX, prices AVAX with DexScreener, and keeps transfers above the default `$100,000` whale threshold.

Classification rules:

- `exchange -> private wallet`: Accumulation
- `private wallet -> exchange`: Distribution
- all other whale-sized flows: Internal Movement

Wallet labeling starts with a modular exchange mapping for Binance, Coinbase, OKX, and Bybit. Unknown addresses that appear repeatedly inside the current whale window can be surfaced as Smart Wallets.

## Performance

The API uses short TTL caches:

- Whale intelligence: 30 seconds
- AVAX price: 60 seconds

This avoids excessive Glacier and DexScreener calls while keeping the dashboard feeling live.
