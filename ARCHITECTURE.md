# Avalanche Whale Tracker Architecture

## Product Direction

Avalanche Whale Tracker is a premium, real-time whale intelligence interface for high-value AVAX movement. V1 prioritizes a cinematic frontend, clean information hierarchy, and a modular data surface that can later connect to Avalanche Glacier, Covalent, and DexScreener without reshaping the UI.

## Frontend Structure

```text
src/
  components/   Shared UI primitives and layout pieces
  constants/    Mock intelligence data and static product constants
  sections/     Homepage sections in visual order
  styles/       Tailwind entry point and global design tokens
  utils/        Formatting and presentation helpers
```

## Backend Structure

```text
server/
  config/       Environment and provider configuration
  routes/       Express route modules for future API endpoints
  services/     Glacier, Covalent, and DexScreener integration services
  utils/        Server-side normalization and formatting helpers
```

The backend folders are intentionally empty in this first pass. `index.js` only provides a production static server and health endpoint so the project remains compatible with `node index.js` without starting API work early.

## Homepage Component Hierarchy

```text
App
  Navbar
  Hero
  LiveWhaleFeed
    SectionHeader
  MarketPulseStrip
  WhaleActivityChart
    SectionHeader
    Recharts AreaChart
  SmartWalletSpotlight
    SectionHeader
  RecentWhaleMovements
    SectionHeader
  Footer
```

## Data Plan

V1 mock data lives in `src/constants/mockData.js` and mirrors the future API response shape:

- Live whale transfers: transaction type, AVAX amount, USD value, sender, receiver, timestamp, transaction URL, and smart label.
- Market pulse: AVAX price, whale sentiment, 24h whale volume, and largest transfer.
- Activity chart: whale inflow, outflow, and spike intensity in a single chart.
- Smart wallet spotlight: top accumulator, most active whale, and largest transfer.

Future service modules should normalize all provider responses before they reach React components. The frontend should not know whether a row came from Glacier, Covalent, or DexScreener.

## Design System Foundation

- Background: `#050816`, `#0B1120`
- Accent: `#E84142`
- Text: `#F8FAFC`, `#94A3B8`
- Typography: Inter-first stack with Geist and Satoshi-style fallbacks
- Surfaces: thin borders, restrained glass, deep layered backgrounds
- Motion: Framer Motion entrances only where they add polish
