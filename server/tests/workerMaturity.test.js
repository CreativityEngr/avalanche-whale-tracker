const test = require("node:test");
const assert = require("node:assert/strict");

const { classifyEvent } = require("../application/services/workerMaturityService");
const { createWorkerHandlers } = require("../workers/createWorkerHandlers");
const { WORKER_ROLES } = require("../workers/workerRunner");

function event(overrides = {}) {
  return {
    asset_symbol: "AVAX",
    usd_value: "100000",
    from_entity_type: "unknown_whale",
    to_entity_type: "unknown_whale",
    from_whale_qualified: true,
    to_whale_qualified: true,
    from_is_contract: false,
    to_is_contract: false,
    from_is_infrastructure: false,
    to_is_infrastructure: false,
    ...overrides,
  };
}

test("AVAX exchange flow classifications remain strict", () => {
  assert.equal(classifyEvent(event({ from_entity_type: "exchange", from_whale_qualified: false })).classification, "Accumulation");
  assert.equal(classifyEvent(event({ to_entity_type: "exchange", to_whale_qualified: false })).classification, "Distribution");
  assert.equal(classifyEvent(event()).classification, "Whale Transfer");
});

test("stablecoins never become accumulation or distribution", () => {
  const decision = classifyEvent(event({ asset_symbol: "USDT", from_entity_type: "exchange", from_whale_qualified: false }));
  assert.notEqual(decision.classification, "Accumulation");
  assert.notEqual(decision.classification, "Distribution");
});

test("contracts and infrastructure are rejected", () => {
  const contract = classifyEvent(event({ to_is_contract: true }));
  const infrastructure = classifyEvent(event({ from_is_infrastructure: true }));
  assert.equal(contract.rejected, true);
  assert.equal(infrastructure.rejected, true);
});

test("every worker role has a concrete handler", () => {
  const runtime = { maturity: { recordRun() {} } };
  const handlers = createWorkerHandlers(runtime, "test");
  for (const jobType of Object.values(WORKER_ROLES).flat()) assert.equal(typeof handlers[jobType], "function");
});
