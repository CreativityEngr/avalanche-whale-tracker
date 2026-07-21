require("../config/env");

const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { runMigrations } = require("../infrastructure/db/migrationRunner");

const TOKENS = Object.freeze([
  ["WAVAX", "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7"],
  ["USDT", "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7"],
  ["USDC", "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E"],
  ["USDC.E", "0xA7D7079b0FEaD91F3e65F86E8915Cb59c1a4C664"],
]);

const DEFAULT_ANCHORS = Object.freeze([
  "0x4aefa39caeadd662ae31ab0ce7c8c2c9c0a013e8",
  "0x333d17d3b42bf7930dbc6e852ca7bcf560a69003",
  "0xf89d7b9c864f589bbf53a82105107622b35eaa40",
]);

async function main() {
  const runtime = createFoundationRuntime();
  try {
    await runMigrations(runtime.pool);
    const registry = await runtime.maturity.persistVerifiedRegistry();
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    const anchors = String(process.env.WORKER_MONITORED_ADDRESSES || "")
      .split(",").map((value) => value.trim()).filter(Boolean);
    const monitored = anchors.length ? anchors : DEFAULT_ANCHORS;
    const jobs = [];

    jobs.push(await runtime.jobs.enqueue({
      jobType: "ingest.transactions",
      payload: {
        provider: "glacier", assetSymbol: "AVAX", cutoff, live: true,
        pollMs: 60000, maxPages: 25, options: { page: 1, pageSize: 100 },
        syncKey: "glacier:native:AVAX:chain",
      },
      priority: 10,
      idempotencyKey: "maturity:live:glacier:AVAX",
    }));

    for (const address of monitored) {
      for (const [assetSymbol, tokenAddress] of TOKENS) {
        jobs.push(await runtime.jobs.enqueue({
          jobType: "ingest.tokens",
          payload: {
            provider: "snowtrace", assetSymbol, address, cutoff, live: true,
            pollMs: 60000, maxPages: 25,
            options: { page: 1, pageSize: 100, sort: "desc", tokenAddress },
            syncKey: `snowtrace:token:${assetSymbol}:${address.toLowerCase()}`,
          },
          priority: 20,
          idempotencyKey: `maturity:live:snowtrace:${assetSymbol}:${address.toLowerCase()}`,
        }));
      }
    }

    jobs.push(await runtime.jobs.enqueue({
      jobType: "intelligence.validate",
      payload: { limit: 2000, timeframes: ["24h", "7d", "30d"] },
      priority: 80,
      idempotencyKey: `maturity:validation:${new Date().toISOString().slice(0, 13)}`,
    }));
    jobs.push(await runtime.jobs.enqueue({
      jobType: "snapshot.generate",
      payload: { timeframes: ["24h", "7d", "30d"] },
      priority: 90,
      idempotencyKey: `maturity:snapshots:${new Date().toISOString().slice(0, 13)}`,
    }));

    console.log(JSON.stringify({
      ok: true,
      verifiedRegistry: registry,
      monitoredAddresses: monitored.length,
      jobsQueued: jobs.filter(Boolean).length,
      jobsDeduplicated: jobs.filter((job) => !job).length,
    }, null, 2));
  } finally {
    await runtime.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
