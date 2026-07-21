require("../config/env");

const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { createCanonicalEvent } = require("../domain/events/canonicalEvent");
const { runMigrations } = require("../infrastructure/db/migrationRunner");

async function main() {
  const runtime = createFoundationRuntime();
  try {
    await runMigrations(runtime.pool);
    const readiness = await runtime.storage.getReadiness();
    const tables = await runtime.pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_name = ANY($1::text[]) ORDER BY table_name`,
      [["ledger_events", "snapshot_generations", "sync_state", "worker_jobs"]],
    );
    const suffix = `${Date.now()}-${process.pid}`;
    const event = createCanonicalEvent({
      chainId: 43114,
      txHash: `0x${Buffer.from(suffix).toString("hex").padEnd(64, "0").slice(0, 64)}`,
      blockNumber: 1,
      occurredAt: new Date().toISOString(),
      fromAddress: `0x${"1".repeat(40)}`,
      toAddress: `0x${"2".repeat(40)}`,
      assetType: "native",
      assetSymbol: "AVAX",
      rawAmount: "1000000000000000000",
      decimalAmount: "1",
      sourceProvider: "foundation-verifier",
    });
    let ledgerResult;
    let snapshotResult;
    try {
      ledgerResult = await runtime.storage.writeCanonicalEvents([event]);
      snapshotResult = await runtime.storage.publishSnapshotGeneration({
        surface: "activity",
        timeframe: "foundation-check",
        asOf: new Date().toISOString(),
        completenessScore: 1,
        coverageStatus: "complete",
        eventCount: 1,
        items: [{ eventId: event.eventId, score: 1, payload: { verification: true } }],
      });
    } finally {
      await runtime.pool.query("DELETE FROM snapshot_generations WHERE timeframe='foundation-check'");
      await runtime.pool.query("DELETE FROM ledger_events WHERE event_id=$1", [event.eventId]);
    }
    console.log(JSON.stringify({
      ok: readiness.ready && ledgerResult?.inserted === 1 && snapshotResult?.status === "published",
      readiness,
      tables: tables.rows.map((row) => row.table_name),
      providers: runtime.providers.health(),
      ledger: ledgerResult,
      snapshot: snapshotResult,
    }, null, 2));
  } finally {
    await runtime.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
