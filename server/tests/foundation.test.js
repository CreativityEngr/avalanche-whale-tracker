const test = require("node:test");
const assert = require("node:assert/strict");
const { createCanonicalEvent } = require("../domain/events/canonicalEvent");
const { createConfidenceMetadata } = require("../domain/intelligence/confidence");
const {
  advanceLifecycle,
  assertSnapshotEligible,
  createLifecycleState,
} = require("../application/services/intelligenceLifecycle");
const { ProviderAdapterRegistry } = require("../infrastructure/providers/providerAdapterRegistry");
const { LegacyIntelligenceAdapter } = require("../compatibility/legacyIntelligenceAdapter");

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
