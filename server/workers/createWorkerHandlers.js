const { createHash } = require("node:crypto");

function createWorkerHandlers(runtime, role) {
  const wrap = (handler) => async (payload, job) => runtime.maturity.recordRun(
    job,
    role,
    () => handler(payload || {}, job),
  );

  return {
    "ingest.transactions": wrap((payload, job) => ingest(runtime, payload, job, false)),
    "ingest.tokens": wrap((payload, job) => ingest(runtime, payload, job, true)),
    "enrich.contract": wrap(async (payload) => {
      const result = await runtime.maturity.enrichContracts(payload);
      await enqueueNext(runtime, "enrich.identity", payload, "identity");
      return result;
    }),
    "enrich.identity": wrap(async (payload) => {
      const result = await runtime.maturity.enrichIdentity(payload);
      await enqueueNext(runtime, "balance.refresh", payload, "balances");
      return result;
    }),
    "balance.refresh": wrap(async (payload) => {
      const balances = await runtime.maturity.refreshBalances(payload);
      const identity = await runtime.maturity.enrichIdentity({ ...payload, force: true });
      await enqueueNext(runtime, "intelligence.classify", payload, "classification");
      return { ...balances, identity };
    }),
    "intelligence.classify": wrap(async (payload) => {
      const result = await runtime.maturity.classify(payload);
      await enqueueNext(runtime, "intelligence.validate", payload, "validation");
      return result;
    }),
    "intelligence.validate": wrap(async (payload) => {
      const result = await runtime.maturity.validate(payload);
      await enqueueNext(runtime, "snapshot.generate", {
        timeframes: payload.timeframes || ["24h", "7d", "30d"],
      }, "snapshots");
      return result;
    }),
    "snapshot.generate": wrap((payload) => runtime.maturity.generateSnapshots(payload)),
  };
}

async function ingest(runtime, payload, job, tokenMode) {
  const providerName = String(payload.provider || (tokenMode ? "snowtrace" : "glacier"));
  const provider = runtime.providers.get(providerName);
  if (!provider) throw new Error(`Unknown provider adapter: ${providerName}`);
  const options = { ...(payload.options || {}) };
  let result;
  if (tokenMode) {
    if (!payload.address) throw new Error("Token ingestion requires an address");
    result = await provider.discoverTokenTransfers(payload.address, options);
  } else if (providerName === "glacier") {
    result = await provider.discoverTransactions(options);
  } else {
    if (!payload.address) throw new Error("Historical native ingestion requires an address");
    result = await provider.discoverAddressTransactions(payload.address, options);
  }

  const assetSymbol = String(payload.assetSymbol || (tokenMode ? "TOKEN" : "AVAX")).toUpperCase();
  const syncKey = payload.syncKey || [providerName, tokenMode ? "token" : "native", assetSymbol, payload.address || "chain"].join(":");
  const persisted = await runtime.ledger.persistProviderResult(result, {
    assetSymbol,
    checkpoint: {
      syncKey,
      provider: providerName,
      assetSymbol,
      cursor: result.checkpoint || {},
      lastSyncedBlock: newestBlock(result.records),
      lastSyncedAt: result.coverage?.oldestTimestamp || result.observedAt,
      status: result.coverage?.complete ? "complete" : "running",
      targetCutoff: payload.cutoff || null,
      completionPercent: coveragePercent(payload.cutoff, result.coverage?.oldestTimestamp),
      healthMetadata: { capability: result.capability, address: payload.address || null },
    },
  });
  const priced = await runtime.maturity.applyEventPrices(persisted.eventIds);
  if (persisted.eventIds.length) {
    await enqueueNext(runtime, "enrich.contract", { eventIds: persisted.eventIds }, "contracts");
  }
  await enqueueContinuation(runtime, payload, job, result, tokenMode, syncKey);
  return { ...persisted, priced, provider: providerName, coverage: result.coverage };
}

async function enqueueContinuation(runtime, payload, job, result, tokenMode, syncKey) {
  const cutoff = payload.cutoff ? new Date(payload.cutoff).getTime() : null;
  const oldest = result.coverage?.oldestTimestamp ? new Date(result.coverage.oldestTimestamp).getTime() : null;
  const reachedCutoff = cutoff && oldest && oldest <= cutoff;
  const page = Number(payload.options?.page || 1);
  const maxPages = Number(payload.maxPages || 25);
  if (!result.checkpoint || result.coverage?.complete || reachedCutoff || page >= maxPages) {
    if (payload.live) await enqueueLivePoll(runtime, payload, job, tokenMode, syncKey);
    return;
  }
  const options = { ...(payload.options || {}), ...result.checkpoint };
  await runtime.jobs.enqueue({
    jobType: tokenMode ? "ingest.tokens" : "ingest.transactions",
    payload: { ...payload, options, syncKey },
    priority: Number(job?.priority || 100),
    idempotencyKey: `${syncKey}:${stableKey(options)}`,
  });
}

async function enqueueLivePoll(runtime, payload, job, tokenMode, syncKey) {
  const pollMs = Math.max(15_000, Number(payload.pollMs || 60_000));
  const availableAt = new Date(Date.now() + pollMs).toISOString();
  const options = { ...(payload.options || {}), page: 1 };
  delete options.cursor;
  delete options.pageToken;
  await runtime.jobs.enqueue({
    jobType: tokenMode ? "ingest.tokens" : "ingest.transactions",
    payload: { ...payload, options, syncKey },
    priority: Number(job?.priority || 100),
    availableAt,
    idempotencyKey: `${syncKey}:live:${Math.floor(Date.now() / pollMs) + 1}`,
  });
}

async function enqueueNext(runtime, jobType, payload, stage) {
  const eventIds = payload.eventIds || [];
  const key = eventIds.length ? stableKey(eventIds) : stableKey(payload);
  await runtime.jobs.enqueue({
    jobType,
    payload,
    priority: 100,
    idempotencyKey: `${stage}:${key}`,
  });
}

function stableKey(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

function newestBlock(records) {
  return records.reduce((max, row) => Math.max(max, Number(row.blockNumber || 0)), 0) || null;
}

function coveragePercent(cutoff, oldestTimestamp) {
  if (!cutoff || !oldestTimestamp) return 0;
  const now = Date.now();
  const start = new Date(cutoff).getTime();
  const oldest = new Date(oldestTimestamp).getTime();
  if (![start, oldest].every(Number.isFinite) || now <= start) return 0;
  return Math.max(0, Math.min(100, ((now - oldest) / (now - start)) * 100));
}

module.exports = { createWorkerHandlers };
