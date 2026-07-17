# Avalanche Whale Tracker V1 Backend Architecture

Version: 1.0.0  
Updated: 2026-07-17
Applies To: Avalanche Whale Tracker V1

## 1. Authority And Purpose

This document is the normative backend architecture for Avalanche Whale Tracker V1. It defines data ownership, service boundaries, workers, storage, validation, APIs, failure behavior, and migration gates. Backend implementation must conform to it. Any exception requires an explicit architecture decision record (ADR).

The backend must answer three separate questions:

1. What high-value activity happened on Avalanche C-Chain?
2. Which activity is meaningful whale, exchange, treasury, or institutional behavior?
3. What stable read model should users see now?

Avalanche Whale Tracker is an intelligence terminal, not a blockchain explorer.

## 2. Non-Negotiable Principles

1. **Raw events are immutable facts.** Provider rows normalize into canonical ledger events and are never silently rewritten.
2. **Providers discover facts; they do not own application state.** Public requests never perform deep provider scans.
3. **The ledger is the durable source of truth.** Intelligence is derived from persisted facts and context.
4. **Identity precedes behavior.** Entity, contract, and balance context are resolved before intent is assigned.
5. **Derived intelligence is versioned and reproducible.**
6. **User reads come from atomic snapshots.** Partial scans or enrichment never produce partial UI state.
7. **Coverage is explicit.** Every window is complete, partial, stale, or degraded; row count is not coverage.
8. **Caches accelerate truth; they never define truth.**
9. **Unknown means unknown.** No invented labels or unsupported exchange attribution.
10. **Trust outranks density.** Fewer truthful signals are better than fabricated intelligence.

## 3. Engineering Philosophy

The backend is designed around five permanent principles:

1. Intelligence is earned, never assumed.
2. Every piece of intelligence must be explainable.
3. Public requests must always be deterministic.
4. Data quality always outranks data quantity.
5. Every architectural decision should reduce future complexity, not increase it.

These principles govern every future engineering decision.

## 4. Permanent Architecture Rules

Every proposed feature must answer all six questions before implementation begins:

1. Where does the intelligence originate?
2. How is it verified?
3. Where is it persisted?
4. How is it classified?
5. Which snapshot owns it?
6. How does the API expose it?

If a feature cannot answer every question, it is not ready to be implemented. No feature may bypass the canonical intelligence lifecycle, write directly to a snapshot, or make a provider response part of public application state.

## 5. V1 Technology Decisions

| Concern | Decision |
| --- | --- |
| API | Node.js + Express |
| Workers | Node.js processes from the same codebase |
| Production database | PostgreSQL 16+ |
| Local database | PostgreSQL preferred; existing SQLite ledger is migration/prototype input only |
| Jobs/leases | PostgreSQL-backed jobs and advisory/row leases |
| Cache | Bounded process LRU/TTL; Redis only after measured multi-instance need |
| Frontend | Existing React application |
| Deployment | Modular monolith with independently runnable API and workers |

SQLite must not be the public-production source of truth. It cannot safely provide the concurrency, operational durability, or observability required by the planned system.

The system remains Node.js for V1. Go or Rust is considered only after profiling proves a worker is CPU-bound. V1 does not split into microservices.

## 6. Transition Rule

The current request-time production engine remains a temporary compatibility path while ledger readiness is proven:

- It may serve Hero and Feed until migration gates pass.
- It receives only bug fixes and bounded performance safeguards.
- New permanent intelligence capabilities must be built on the target architecture.
- It is isolated behind `LegacyIntelligenceAdapter`.
- It must be removable without changing public API contracts.
- Surfaces migrate independently after shadow comparisons pass.

```mermaid
flowchart LR
  P["Provider adapters"] --> I["Ingestion workers"]
  I --> N["Canonical normalization"]
  N --> L[("Immutable fact staging")]
  L --> E["Identity, contract, balance enrichment"]
  E --> C["Versioned classification and trust"]
  C --> V["Validation"]
  V --> D[("Validated intelligence persistence")]
  D --> S["Atomic snapshot builders"]
  S --> R[("Published read models")]
  R --> A["Express query API"]
  A --> F["React frontend"]
  K["Coverage and repair workers"] --> L
```

## 7. Domain Model

### 7.1 Canonical event

One event represents one asset movement. One transaction may produce several events.

Required facts:

- deterministic event ID
- chain ID, transaction hash, event/log index, event kind
- block number, block hash, block timestamp
- sender and receiver
- asset ID, symbol, contract, decimals
- raw integer and normalized amounts
- USD value plus price source/timestamp
- discovery source and ingestion timestamp

Event IDs:

- Native AVAX: `avax:{txHash}:native`
- ERC-20: `erc20:{txHash}:{logIndex}`
- If a provider omits log index: deterministic hash of chain, transaction, asset, endpoints, raw amount, and stable provider sequence

### 7.2 Entity

Supported entity types:

- exchange, custodian, market_maker
- treasury, foundation
- bridge, protocol, lp_pool, router, token_contract, staking_contract
- smart_wallet, native_whale, unknown

Identity authority:

1. verified local registry
2. verified provider label
3. corroborated provider labels
4. persisted high-confidence inference
5. unknown

Inference never overrides contradictory verified identity.

### 7.3 Classifications

Primary V1 classifications:

- Accumulation
- Distribution
- Whale Transfer
- Treasury Movement
- Exchange Movement
- Stablecoin Transfer
- Significant AVAX Movement
- Protocol/Infrastructure
- Unclassified

Strict invariants:

- Accumulation: AVAX/WAVAX only, verified exchange to trusted non-exchange wallet.
- Distribution: AVAX/WAVAX only, trusted non-exchange wallet to verified exchange.
- Stablecoins are never Accumulation/Distribution by default.
- Exchange-to-exchange is Exchange Movement.
- Treasury requires verified treasury/foundation identity.
- LP, router, bridge, token, contract, and protocol infrastructure never enter Live Whale Feed.

Classification and UI eligibility are separate decisions.

### 7.4 Surface policies

- **Hero:** weighted macro composition of trusted whale, exchange, treasury, and significant AVAX intelligence.
- **Live Whale Feed:** strict, conviction-focused whale behavior.
- **High Value Activity:** broader factual high-value C-Chain stream.
- **Top Holders:** verified balance ranking independent of recency.
- **Native Whales:** non-exchange, non-protocol, non-treasury AVAX/WAVAX holders.

### 7.5 Confidence Model

Every classified intelligence object carries internal confidence metadata:

- **confidence score:** normalized internal score representing evidence strength
- **verification status:** verified, trusted, observed, disputed, or rejected
- **source authority:** the highest-authority evidence supporting the result
- **reasoning:** structured reason codes and evidence references explaining the classification

Confidence is internal V1 infrastructure. It is persisted with versioned intelligence but is not required in public responses. It must remain explainable and reproducible; an opaque score without evidence is invalid. Future ranking models may use confidence, but confidence never overrides hard trust exclusions or verified contradictory identity.

### 7.6 Intelligence Levels

Every surfaceable intelligence object is assigned one level after identity, balance context, classification, and validation:

#### Level 1: Verified Intelligence

Examples: verified exchanges, Avalanche Foundation, verified treasuries, verified institutional entities, and verified whales.

This is the highest-priority intelligence and carries authoritative identity evidence.

#### Level 2: Trusted Intelligence

Examples: known whales, known entities, and wallets with strong corroborated historical confidence that do not yet meet Level 1 authority.

This is medium-priority intelligence. Its evidence and confidence must remain persisted and reviewable.

#### Level 3: Observed Intelligence

Examples: unknown wallets, large transfers, and unverified activity that pass basic event validation but lack trusted identity context.

This is the lowest-priority intelligence. It may support High Value Activity or enrichment workflows, but it cannot inherit verified behavior labels without stronger evidence.

Intelligence level is an input to ranking, Hero eligibility and weighting, Feed ordering, and future intelligence scoring. It does not replace surface-specific trust policy. Level 3 volume alone does not become Hero or Live Whale Feed intelligence.

## 8. Mandatory Intelligence Lifecycle

Every intelligence object follows this lifecycle in order:

```text
Discovery
  -> Normalization
  -> Identity Resolution
  -> Balance Context
  -> Classification
  -> Validation
  -> Ledger Persistence
  -> Snapshot Generation
  -> API
  -> Frontend
```

Lifecycle rules:

1. **Discovery** obtains provider observations with source provenance.
2. **Normalization** creates a deterministic canonical event.
3. **Identity Resolution** establishes verified, trusted, inferred, or unknown counterparties.
4. **Balance Context** records point-in-time AVAX/WAVAX exposure and whale qualification evidence.
5. **Classification** assigns behavior using the event and its versioned context.
6. **Validation** applies invariants, trust policy, confidence requirements, and surface eligibility.
7. **Ledger Persistence** commits validated context, classification, confidence, and reasoning beside the immutable event fact.
8. **Snapshot Generation** derives an atomic read model from persisted validated intelligence.
9. **API** exposes only published snapshot contracts.
10. **Frontend** presents the API contract without inventing or reclassifying intelligence.

Raw normalized provider observations may be durably staged in `ledger_events` immediately to prevent data loss. At that point they are immutable facts, not intelligence and not surfaceable. The Ledger Persistence stage above is completed only when validated, versioned context and classification are committed.

Nothing bypasses this lifecycle. Nothing writes directly to snapshots. Provider adapters, API controllers, and frontend components may not classify or promote intelligence independently. Reprocessing after improved identity or balance evidence creates new versioned context and classification before a replacement snapshot may publish.

## 9. Provider Adapters

Provider response shapes never enter domain services directly. Every adapter enforces timeouts, bounded retries with jitter, schema validation, provenance, rate-limit reporting, and circuit health.

### 9.1 GlacierAdapter

Primary for near-real-time C-Chain discovery, address transactions, supported token transfers, balances, and bytecode checks. Pagination stops at a block/time checkpoint, never an arbitrary row count.

### 9.2 SnowtraceAdapter

Primary for historical native AVAX/ERC-20 backfill and verified public labels. Historical jobs are checkpointed by block range. Public requests never wait for Snowtrace.

### 9.3 RouteScanAdapter

Secondary identity corroboration, holder verification, and historical gap fallback. It never automatically overrides verified local data.

### 9.4 DexScreenerAdapter

AVAX and supported-asset pricing. Every price carries source and observation time. Last-known-good prices may be served with `stale: true`; fake default prices are forbidden.

### 9.5 CovalentAdapter

Optional fallback only. If no measured V1 capability depends on it, remove it from the runtime path rather than maintaining an untested fallback.

## 10. Services

### 10.1 ProviderAdapterRegistry

Registers capabilities, selects primary/fallback providers, exposes health, and prohibits direct provider calls outside adapters.

### 10.2 EventNormalizationService

- validates and converts provider rows to canonical events
- normalizes addresses and integer amounts without floating-point arithmetic
- preserves original assets while mapping WAVAX to Hero AVAX and USDC.e to Hero USDC
- creates deterministic IDs and provenance

It does not assign identity or behavior.

### 10.3 LedgerWriteService

Performs idempotent inserts, provenance writes, conflict handling, dead-letter writes, and atomic checkpoint commits. A checkpoint advances only after its complete range is durable.

### 10.4 CoverageService

Computes contiguous coverage per provider, asset, and timeframe; detects gaps; exposes health and completion; and gates migration. Oldest row alone never proves completeness.

### 10.5 EntityRegistryService

Resolves labels by authority, normalizes aliases, groups same-entity addresses, persists evidence/confidence, and protects verified data from inferred overwrites. Generic placeholders are not verified labels.

### 10.6 ContractValidationService

Persists EOA/contract status and identifies LP, router, token, bridge, staking, and protocol infrastructure using bytecode, verified labels, registry data, and conservative heuristics.

### 10.7 BalanceVerificationService

Persists point-in-time AVAX/WAVAX balances, USD valuation, verification freshness, and internal whale tiers. Thresholds are centralized configuration.

### 10.8 EventContextService

Joins immutable events to point-in-time sender/receiver identity, contract, and balance evidence. Context is versioned rather than mutating raw events.

### 10.9 ClassificationService

Produces deterministic classification, tags, confidence, and reasons for an event/context/classifier version. It does not decide Hero weight or Feed rank.

### 10.10 TrustPolicyService

Applies surface-specific exclusions and records explicit rejection codes. Silent filtering is forbidden.

### 10.11 WhaleQualificationService

Determines AVAX/WAVAX exposure and internal whale tiers from persisted balance evidence. It distinguishes verified whale, verified entity, and merely high-value unknown.

### 10.12 FlowQualityService

Detects repeated pairs, circular loops, same-entity routing, treasury balancing, and settlement patterns. It assigns high/mid/low signal while retaining factual low-signal events for High Value Activity.

### 10.13 HeroAggregationService

- reads classified canonical events inside exact rolling windows
- applies versioned eligibility and weights
- aggregates AVAX, USDT, and USDC buckets
- publishes asset/category diagnostics

Rules:

- Window is `[cutoff, as_of]` using block time.
- For the same `as_of` and classifier version: `30D >= 7D >= 24H`.
- Totals fall only through age-out or an audited valuation/classification correction.
- Partial discovery/enrichment cannot lower a published snapshot.
- Hero never derives from visible Feed rows.

### 10.14 LiveFeedService

Selects strict whale-intelligence events and ranks by recency, classification quality, AVAX relevance, size, confidence, and timeframe age diversity. It caps operational exchange/stablecoin representation and deduplicates repeated routing.

### 10.15 HighValueActivityService

Maintains an independent broad rolling C-Chain stream with its own refresh and snapshots. It never inherits Hero timeframe or whale-only filtering.

### 10.16 HolderIntelligenceService

Discovers candidates, verifies balances, ranks holdings, and derives 7D/30D/1Y flows. Top Holders and Native Whales use independent policies. Holder visibility never requires recent activity.

### 10.17 SnapshotPublicationService

Builds one generation against one `as_of`, validates it, and atomically publishes it. Failed/incomplete generations never replace the last-known-good generation.

### 10.18 IntelligenceQueryService

Reads published snapshots only, exposes generation/coverage/staleness metadata, and provides stale-while-revalidate behavior. It never calls blockchain providers.

### 10.19 LegacyIntelligenceAdapter

Wraps the existing `whaleService`, supports shadow comparison, and preserves compatibility during migration. It owns no new permanent logic.

## 11. Workers

### LiveEventDiscoveryWorker

Every 15-30 seconds per independent asset/source: acquire lease, fetch confirmed range, normalize, insert and checkpoint atomically, then enqueue enrichment. A slow stablecoin stream cannot starve native AVAX.

### HistoricalBackfillWorker

Continuously processes low-priority block chunks until retention is complete. Chunk size adapts to response/rate limits, progress is resumable, and live ingestion has priority.

### EntityEnrichmentWorker

Priority: recent high-value counterparties, addresses blocking classification, holder candidates, then low-value history. Persists evidence even when identity remains unknown.

### BalanceVerificationWorker

- active/high-value: every 5-15 minutes
- stable verified entities: every 30-60 minutes
- dormant addresses: demand-driven/daily

### ClassificationWorker

Runs on new event/context or classifier rollout. Idempotency key: event, classifier version, context version.

### SnapshotBuilderWorker

- Hero/Feed: 15-30 seconds when source watermark changes
- High Value Activity: independent 15-30 seconds
- Native Whales: 5 minutes/material balance change
- Top Holders: 10-15 minutes

### CoverageReconciliationWorker

Every five minutes and after backfills: identifies gaps, updates readiness, and schedules targeted repair.

### PriceSyncWorker

Every 30-60 seconds. Price failure does not block event ingestion; deterministic valuation can occur later.

### MaintenanceWorker

Retries dead letters, recovers leases, applies retention, prunes old snapshots, and monitors indexes/statistics.

## 12. PostgreSQL Schema

All timestamps are UTC `timestamptz`. Addresses store lowercase. Raw token amounts use `numeric(78,0)`, normalized quantities `numeric(38,18)`, and USD `numeric(38,8)`. Financial floats are forbidden.

### Core facts

#### `schema_migrations`
`version PK`, `name`, `checksum`, `applied_at`.

#### `ledger_events`

`event_id PK`, chain/transaction/event identity, block data/time, endpoints, asset metadata, raw/normalized amounts, USD/price metadata, discovery source, ingestion time.

Indexes:

- unique chain/tx/event/kind
- block timestamp descending
- asset + timestamp
- from + timestamp
- to + timestamp
- tx hash

#### `event_provenance`

`event_id`, provider, provider record ID, observed time, payload hash, metadata. Unique per event/provider/record.

#### `sync_state`

Stream key, provider, chain, asset, direction, last block/time, target cutoff, contiguous block/time, completion percent, status, last error, update time.

#### `sync_ranges`

Processed block ranges with timestamps, status, events written, attempts, completion. Used to prove continuity and locate gaps.

#### `dead_letter_events`

Provider row, payload, error code, attempts, retry time, and resolution state.

### Identity and context

#### `entities`

Canonical entity ID/name/type, verification level, exchange/infrastructure flags, timestamps.

#### `entity_addresses`

Address, entity, clean label, source, confidence, verified flag, evidence, validity range, last checked. One current verified mapping per address; history retained.

#### `address_contract_status`

Address, contract status/type, infrastructure flag, evidence, verification and expiry.

#### `address_balance_snapshots`

Address, asset, raw/normalized balance, USD value, block, observation time, provider, whale-qualified flag/tier.

#### `event_context_versions`

Context ID, event, version, endpoint entities/types, contract states, whale flags, balance snapshot references, evidence, creation time.

#### `event_intelligence`

Event, classifier version, context, classification/tags, intelligence level, confidence score, verification status, source authority, structured reasoning/evidence, flow quality, Hero eligibility/weight, Feed eligibility/score, Activity eligibility, rejection codes/reasons, creation time.

Unique by event/classifier/context.

### Atomic read models

#### `snapshot_generations`

Generation ID, type, timeframe, `as_of`, classifier version, source watermark, coverage status, build status, diagnostics, creation/publication times. Only published generations are readable.

#### `hero_snapshots`

Generation, total weighted/raw USD, event count, coverage, completeness.

#### `hero_asset_snapshots`

Generation, asset bucket, raw/weighted USD, count, dominance. Unique generation/bucket.

#### `feed_snapshot_items`

Generation, event, deterministic rank, display payload, score.

#### `activity_snapshot_items`

Independent High Value Activity generation, event, rank, display payload.

#### `holder_snapshot_items`

Generation/kind, address/entity/rank, AVAX/WAVAX holdings, USD value, 7D/30D/optional 1Y flows, last active, display payload.

#### `price_snapshots`

Asset, price, provider, observation time, validity.

### Jobs

#### `worker_jobs`

Type, payload, priority, attempts, run time, status, error, timestamps.

#### `worker_leases`

Stream ownership with expiry and heartbeat. Expired work is recoverable.

## 13. Snapshot Contracts

### Hero

Timeframe, `as_of`, total, AVAX/USDT/USDC rows, event/category diagnostics, coverage, classifier version, generation ID. All fields commit atomically.

### Live Feed

Timeframe and deterministic ordered events with clean identities and event timestamps. Equal timestamps sort by event ID. A new generation prepends genuinely newer events without random reshuffling.

### High Value Activity

Independent rolling generation, unaffected by Hero timeframe selection.

### Holders

Top Holders and Native Whales are independent snapshots and policies. Balance ranking is independent of freshness.

## 14. Public APIs

Version all permanent routes under `/api/v1`. Existing `/api/whales` remains a temporary compatibility alias.

### `GET /api/v1/intelligence?timeframe=24h|7d|30d`

Returns compatible Hero and Feed snapshots plus market metadata. Includes `snapshotId`, `asOf`, coverage status/percent, `stale`, and classifier version. Never triggers scanning.

### `GET /api/v1/activity`

Independent High Value Activity with bounded cursor pagination.

### `GET /api/v1/holders?limit=&cursor=`

Top Holders, maximum 50.

### `GET /api/v1/native-whales`

Published Native Whales, maximum 10 for V1.

### `GET /api/v1/market/avax`

Price, 24H change, observed timestamp, provider, stale flag.

### `GET /health/live`

Process liveness only.

### `GET /health/ready`

Database access and usable published snapshots. Provider degradation does not fail readiness while valid snapshots exist.

### Internal admin APIs

Authenticated and network-restricted: coverage, sync state, bounded repair/backfill, provider health, classifier comparisons, and dead letters. Current unauthenticated ledger mutation routes must not ship publicly.

Production error envelope:

```json
{
  "error": {
    "code": "SNAPSHOT_UNAVAILABLE",
    "message": "Intelligence snapshot is temporarily unavailable",
    "requestId": "..."
  }
}
```

No stack traces, secrets, SQL, or provider payloads appear in production responses.

## 15. Validation Layers

1. **Request:** allowlisted timeframe, bounded limits/cursors, no public force/debug flags.
2. **Provider:** runtime schema, chain/address/block/timestamp/amount validation, provenance hash.
3. **Canonical event:** deterministic ID, valid endpoints, nonnegative integer amount, recognized asset, plausible time, dedupe identity.
4. **Identity:** authority and evidence required; inferred cannot override verified; unknown cache cannot hide later verified data.
5. **Classification:** stablecoin cannot be Accumulation/Distribution; exchange-to-exchange cannot be directional; infrastructure cannot enter Feed; Native Whale cannot be exchange/treasury/protocol/contract.
6. **Snapshot:** coverage/watermark present, totals equal asset sums, percentages deterministically round to 100, no duplicates, events inside window, cross-timeframe monotonicity at shared `as_of`, collapse protection.
7. **API:** versioned response contracts validated before return.

## 16. Data Flows

### Live write

Provider range -> validated adapter rows -> canonical events -> atomic event/provenance/checkpoint commit -> enrichment -> context -> classification -> atomic snapshots.

### Historical write

Uses exactly the same normalization and write path as live discovery, differing only in scheduling and chunk size.

### Hero/Feed read

Validate request -> fetch current published generation -> optional generation-keyed cache -> return. No provider, enrichment, classification, or scanning in request path.

### Holder build

Discover candidates -> verify current balance -> entity/contract policy -> derive ledger flows -> atomically publish Top Holder and Native Whale snapshots.

### Correction

Persist new identity/contract/balance context -> classify a new version -> build shadow snapshot -> validate -> atomically publish. Raw facts remain unchanged.

## 17. Cache And Reconciliation Rules

Cache layers:

- adapter response cache (seconds/minutes)
- database-backed identity/contract expiry
- last-known-good price cache
- generation-keyed API snapshot cache
- browser timeframe/generation cache

Forbidden behavior:

- replacing valid data with empty/partial payloads
- mutable state shared across timeframes
- permanent upward floors that block legitimate event age-out
- older responses overwriting newer generations
- treating cache presence as complete coverage

Snapshots are immutable generations. Reconciliation publishes a complete generation; it does not merge arbitrary request-time arrays.

## 18. Coverage And Migration Gates

A surface may migrate to ledger reads only when:

1. Native AVAX, WAVAX, USDT, USDC, and USDC.e have contiguous 24H/7D/30D coverage.
2. Rolling coverage stays healthy under repeated maintenance.
3. Value-weighted identity/contract enrichment meets the agreed threshold.
4. Shadow snapshots run for at least seven consecutive days.
5. Every material legacy/ledger difference has explicit event and rejection diagnostics.
6. Latency/error budgets pass.
7. Rollback to `LegacyIntelligenceAdapter` is tested.

Migration order:

1. High Value Activity
2. holder flow calculations
3. Hero
4. Live Whale Feed
5. remove request-time deep discovery

## 19. Performance Budgets

### API

- cached snapshot p95 below 150 ms server time
- database snapshot p95 below 500 ms
- zero external-provider waits
- bounded payload sizes

### Workers

- live ingestion keeps pace with chain head
- backfill yields to live work
- bounded provider concurrency
- no-op snapshot builds skipped by watermark
- reclassification chunked and resumable

### Database

- indexed timeframe queries
- no unbounded public-route scans
- primary-key/current-generation snapshot reads
- partition by month only when measured growth justifies it

## 20. Failure Behavior

| Failure | Behavior |
| --- | --- |
| Glacier unavailable | Serve snapshots; resume ingestion later |
| Snowtrace rate limit | Persist checkpoint and backoff |
| Label provider unavailable | Keep verified context; unresolved stays unknown |
| Price unavailable | Last-known-good with stale flag; never fake |
| Partial enrichment/build | Reject generation; keep previous published snapshot |
| Worker crash | Lease expires; worker resumes checkpoint |
| Database unavailable | Readiness fails; no fabricated fallback |
| Classifier regression | Roll back to previous classifier generation |
| Cache loss | Rehydrate from database without changing intelligence |

## 21. Security And Observability

Security:

- provider keys remain server-only
- admin mutation routes require authentication/network restriction
- public endpoints are rate-limited and bounded
- parameterized SQL only
- provider payloads are untrusted
- logs redact keys and sensitive payloads
- database backups and restore drills precede migration

Required metrics:

- API latency/error by endpoint/timeframe
- published generation age
- coverage/gaps by provider/asset/window
- ingestion lag, discovered/written/deduped/rejected events
- enrichment coverage by count and USD value
- classification volume and rejection reason
- provider latency/errors/rate limits/circuit state
- job depth/retries/dead letters/lease recovery
- snapshot duration/rejected publications
- database latency and table/index growth

Hero diagnostics always expose internally: total count/value, per-asset raw/weighted counts/values, exclusions by reason, coverage, enrichment completeness, classifier version, and generation ID.

## 22. Testing Constitution

### Unit

Provider normalization, event IDs, aliases, classification invariants, trust rules, Hero bucket/weight logic, Feed scoring/age diversity, holder/native separation.

### Integration

Idempotent ingestion, atomic checkpoints, interruption/resume, duplicate observations, context/classification versions, atomic publication, partial-build rejection, rolling age-out.

### Regression fixtures

Verified cases for major exchanges, Wintermute, Avalanche Foundation, contracts, LP/router noise, stablecoin routing, and known Accumulation/Distribution transactions. Fixtures include evidence source and expected outcome; they do not replace enrichment.

### Contract/E2E

Versioned API schemas, cold/warm startup, repeated timeframe switching, independent Activity, stable Holders/Native Whales, valid Snowtrace links, and graceful provider degradation.

## 23. Target Code Structure

```text
server/
  api/{routes,controllers,schemas,middleware}/
  domain/{events,entities,intelligence,holders,snapshots}/
  application/{services,policies,queries}/
  infrastructure/{db,providers,cache,jobs}/
  workers/{liveIngestion,backfill,enrichment,classification,snapshots,maintenance}/
  compatibility/legacyIntelligenceAdapter.js
  config/
  utils/
```

The current large `whaleService.js` is decomposed incrementally behind unchanged API contracts. Big-bang replacement is forbidden.

## 24. Implementation Sequence

1. Treat this constitution as frozen; record every approved deviation as an ADR.
2. Introduce repositories/interfaces around existing ledger/providers.
3. Add PostgreSQL schema and development migration from SQLite.
4. Move ingestion/checkpoints to independent workers.
5. Complete identity, contract, balance, and context persistence.
6. Add versioned classification/trust outputs.
7. Add atomic snapshots and read-only V1 APIs.
8. Run legacy-versus-ledger shadow comparisons.
9. Migrate one surface at a time through readiness gates.
10. Remove request-time provider discovery after all reads are proven.

## 25. V1 Non-Goals

- user accounts, authentication, alerts, or watchlists
- multi-chain support
- predictive trading signals
- machine-learning identity attribution
- WebSockets before polling snapshots proves insufficient
- language rewrite without measured need
- domain microservices

## 26. Architecture Evolution

This document is intentionally stable.

New capabilities should extend the architecture rather than replace it.

Major architectural changes require:

- measurable technical justification
- documented tradeoffs
- an Architecture Decision Record (ADR)
- approval before implementation

The architecture should evolve deliberately, never reactively.

## 27. Definition Of Done

The V1 backend foundation is complete when:

- public requests never call blockchain providers
- PostgreSQL owns complete rolling coverage
- facts, context, classifications, and snapshots are auditable
- Hero, Feed, Activity, Holders, and Native Whales read atomic snapshots
- strict identity/classification regression tests pass
- provider/enrichment failures cannot blank or corrupt the UI
- performance budgets pass
- coverage/freshness/staleness are observable
- the legacy request-time engine can be disabled without changing API contracts

---

This constitution deliberately chooses a modular monolith with durable state and separate workers. It avoids both dangerous extremes: extending one request-time service indefinitely, and prematurely creating operationally expensive microservices.
