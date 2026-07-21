const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createCanonicalEvent } = require("../domain/events/canonicalEvent");
const { createConfidenceMetadata } = require("../domain/intelligence/confidence");
const {
  advanceLifecycle,
  assertSnapshotEligible,
  createLifecycleState,
} = require("../application/services/intelligenceLifecycle");
const { ProviderAdapterRegistry } = require("../infrastructure/providers/providerAdapterRegistry");
const { LegacyIntelligenceAdapter } = require("../compatibility/legacyIntelligenceAdapter");
const { EventNormalizationService, decimalAmount } = require("../application/services/eventNormalizationService");
const { LedgerWriteService } = require("../application/services/ledgerWriteService");
const { SnapshotPublicationService } = require("../application/services/snapshotPublicationService");
const { GlacierAdapter } = require("../infrastructure/providers/glacierAdapter");
const { SnowtraceAdapter } = require("../infrastructure/providers/snowtraceAdapter");
const { RouteScanAdapter } = require("../infrastructure/providers/routeScanAdapter");
const { DexScreenerAdapter } = require("../infrastructure/providers/dexScreenerAdapter");
const { WORKER_ROLES, WorkerRunner } = require("../workers/workerRunner");

test("canonical event IDs are deterministic", () => {
  const input = {
    chainId: 43114,
    txHash: `0x${"a".repeat(64)}`,
    logIndex: 7,
    blockNumber: 100,
    occurredAt: "2026-07-17T00:00:00.000Z",
    fromAddress: `0x${"1".repeat(40)}`,
    toAddress: `0x${"2".repeat(40)}`,
    assetType: "erc20",
    assetAddress: `0x${"3".repeat(40)}`,
    assetSymbol: "usdc",
    rawAmount: "1000000",
    decimalAmount: "1",
    sourceProvider: "glacier",
  };
  assert.equal(createCanonicalEvent(input).eventId, createCanonicalEvent(input).eventId);
  assert.equal(createCanonicalEvent(input).assetSymbol, "USDC");
});

test("lifecycle rejects skipped stages and direct snapshot writes", () => {
  const state = createLifecycleState({ providerRow: true });
  assert.throws(() => advanceLifecycle(state, "classification", {}), /Invalid intelligence lifecycle transition/);
  assert.throws(() => assertSnapshotEligible(state), /validated, persisted intelligence/);
});

test("validated persisted intelligence is snapshot eligible", () => {
  let state = createLifecycleState({ providerRow: true });
  for (const stage of ["normalization", "identityResolution", "balanceContext", "classification"]) {
    state = advanceLifecycle(state, stage, { stage });
  }
  state = advanceLifecycle(state, "validation", { accepted: true }, { accepted: true });
  state = advanceLifecycle(state, "ledgerPersistence", { eventId: "event-1" });
  assert.equal(assertSnapshotEligible(state), true);
});

test("provider registry enforces unique adapters and capabilities", () => {
  const registry = new ProviderAdapterRegistry();
  registry.register({ name: "Glacier", capabilities: ["live-transfers"] });
  assert.equal(registry.forCapability("live-transfers").length, 1);
  assert.throws(() => registry.register({ name: "glacier", capabilities: ["history"] }), /already registered/);
});

test("confidence metadata is bounded and explainable", () => {
  const confidence = createConfidenceMetadata({
    score: 0.92,
    verificationStatus: "verified",
    sourceAuthority: "provider_verified_label",
    reasoning: ["snowtrace-label", "snowtrace-label"],
    intelligenceLevel: "verified",
  });
  assert.equal(confidence.score, 0.92);
  assert.deepEqual(confidence.reasoning, ["snowtrace-label"]);
});

test("legacy adapter preserves payload while adding the V1 boundary", async () => {
  const adapter = new LegacyIntelligenceAdapter({
    resolveTimeframe: () => "24h",
    getWhaleIntelligence: async () => ({ success: true, timeframe: "24h", whales: [] }),
    getHighValueActivityIntelligence: async () => ({ success: true, highValueActivity: [] }),
  });
  const payload = await adapter.getIntelligence("bad-input");
  assert.equal(payload.apiVersion, "v1");
  assert.equal(payload.source, "legacy-compatibility");
  assert.equal(payload.timeframe, "24h");
});

test("provider adapters expose normalized capability boundaries", () => {
  assert.deepEqual(new GlacierAdapter().capabilities, ["live-transfers", "balances"]);
  assert.equal(new SnowtraceAdapter().name, "snowtrace");
  assert.equal(new RouteScanAdapter().name, "routescan");
  assert.deepEqual(new DexScreenerAdapter().capabilities, ["prices"]);
});

test("all provider adapters return normalized provider results", async () => {
  const address = `0x${"1".repeat(40)}`;
  const other = `0x${"2".repeat(40)}`;
  const hash = `0x${"a".repeat(64)}`;
  const glacier = new GlacierAdapter({
    request: async () => ({ transactions: [{ hash, fromAddress: address, toAddress: other, blockNumber: 10, timestamp: 1_700_000_000, value: "1", status: "success" }] }),
  });
  const glacierResult = await glacier.discoverTransactions();
  assert.equal(glacierResult.provider, "glacier");
  assert.equal(glacierResult.capability, "live-transfers");
  assert.equal(glacierResult.records[0].txHash, hash);

  const etherscanPayload = { status: "1", message: "OK", result: [{ hash, from: address, to: other, blockNumber: "10", timeStamp: "1700000000", value: "1", isError: "0" }] };
  const snowtraceResult = await new SnowtraceAdapter({ request: async () => etherscanPayload }).discoverAddressTransactions(address);
  const routeScanResult = await new RouteScanAdapter({ request: async () => etherscanPayload }).discoverAddressTransactions(address);
  assert.equal(snowtraceResult.capability, "historical-native");
  assert.equal(routeScanResult.capability, "historical-native");
  assert.equal(snowtraceResult.records[0].fromAddress, address);
  assert.equal(routeScanResult.records[0].toAddress, other);

  const dexResult = await new DexScreenerAdapter({ request: async () => [{ priceUsd: "12.34", liquidity: { usd: 1000 }, baseToken: { symbol: "AVAX" }, priceChange: { h24: 2.5 } }] }).getTokenPrice(address);
  assert.equal(dexResult.capability, "prices");
  assert.equal(dexResult.records[0].priceUsd, "12.34");
});

test("PostgreSQL migrations define the complete V1 foundation contract", () => {
  const migrationDirectory = path.join(__dirname, "../infrastructure/db/migrations");
  const sql = fs.readdirSync(migrationDirectory)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => fs.readFileSync(path.join(migrationDirectory, name), "utf8"))
    .join("\n")
    .toLowerCase();
  const tables = [
    "ledger_events", "event_provenance", "sync_state", "sync_ranges",
    "dead_letter_events", "entities", "entity_addresses", "address_contract_status",
    "address_balance_snapshots", "event_context_versions", "event_intelligence",
    "snapshot_generations", "hero_snapshots", "hero_asset_snapshots",
    "feed_snapshot_items", "activity_snapshot_items", "holder_snapshot_items",
    "price_snapshots", "worker_jobs", "worker_leases",
  ];
  for (const table of tables) assert.match(sql, new RegExp(`create table if not exists ${table}`));
  for (const column of ["discovery_source", "classifier_version", "hero_eligible", "feed_eligible", "coverage_status", "source_watermark", "idempotency_key"]) {
    assert.match(sql, new RegExp(column));
  }
});

test("normalization converts provider rows without floating point loss", () => {
  assert.equal(decimalAmount("1000001", 6), "1.000001");
  const normalizer = new EventNormalizationService();
  const output = normalizer.normalizeProviderResult({
    provider: "snowtrace",
    observedAt: "2026-07-17T01:00:00.000Z",
    records: [{
      providerRecordId: "row-1",
      chainId: 43114,
      txHash: `0x${"b".repeat(64)}`,
      logIndex: 1,
      blockNumber: 100,
      occurredAt: "2026-07-17T00:00:00.000Z",
      fromAddress: `0x${"1".repeat(40)}`,
      toAddress: `0x${"2".repeat(40)}`,
      rawValue: "1000001",
      tokenAddress: `0x${"3".repeat(40)}`,
      tokenSymbol: "USDC",
      tokenDecimals: 6,
      status: "success",
    }],
  });
  assert.equal(output.events.length, 1);
  assert.equal(output.events[0].decimalAmount, "1.000001");
  assert.equal(output.providerEventIds[output.events[0].eventId], "row-1");
});

test("ledger write service persists canonical output with its checkpoint", async () => {
  const calls = [];
  const service = new LedgerWriteService({
    normalizer: { normalizeProviderResult: () => ({ events: [{ eventId: "e1" }], providerEventIds: {}, checksums: {}, rejected: [] }) },
    storage: { writeCanonicalEvents: async (...args) => { calls.push(args); return { inserted: 1, deduplicated: 0 }; } },
  });
  const result = await service.persistProviderResult({
    provider: "glacier", capability: "live-transfers", records: [], observedAt: "2026-07-17T00:00:00.000Z",
    checkpoint: { pageToken: "next" }, coverage: { complete: false },
  });
  assert.equal(result.inserted, 1);
  assert.equal(calls[0][1].checkpoint.syncKey, "glacier:live-transfers");
});

test("snapshot framework rejects unpersisted sources and publishes eligible generations", async () => {
  const published = [];
  const service = new SnapshotPublicationService({ storage: { publishSnapshotGeneration: async (value) => { published.push(value); return { status: "published" }; } } });
  await assert.rejects(() => service.publish({ completenessScore: 1, sourceStates: [] }), /validated persisted/);
  let state = createLifecycleState({ row: true });
  for (const stage of ["normalization", "identityResolution", "balanceContext", "classification"]) state = advanceLifecycle(state, stage, { stage });
  state = advanceLifecycle(state, "validation", { accepted: true }, { accepted: true });
  state = advanceLifecycle(state, "ledgerPersistence", { eventId: "e1" });
  const result = await service.publish({ surface: "hero", timeframe: "24h", asOf: new Date().toISOString(), completenessScore: 1, sourceStates: [state] });
  assert.equal(result.status, "published");
  assert.equal(published.length, 1);
});

test("all worker roles start from the same durable runner contract", async () => {
  assert.deepEqual(Object.keys(WORKER_ROLES), ["ingestion", "enrichment", "balances", "classification", "validation", "snapshots"]);
  const events = [];
  const jobs = {
    recoverExpired: async () => 0,
    claim: async () => events.length ? null : { job_id: "j1", job_type: "balance.refresh", payload: {}, attempts: 1 },
    complete: async (id) => events.push(`complete:${id}`),
    fail: async () => events.push("failed"),
  };
  const runner = new WorkerRunner({ role: "balances", jobTypes: WORKER_ROLES.balances, jobs, handlers: { "balance.refresh": async () => events.push("handled") } });
  assert.equal(await runner.runOnce(), true);
  assert.deepEqual(events, ["handled", "complete:j1"]);
});
