const test = require("node:test");
const assert = require("node:assert/strict");
const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { runMigrations } = require("../infrastructure/db/migrationRunner");

const connectionString = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

test("PostgreSQL foundation migrates and exposes operational tables", { skip: !connectionString }, async () => {
  const runtime = createFoundationRuntime({ env: { ...process.env, DATABASE_URL: connectionString } });
  try {
    await runMigrations(runtime.pool);
    const result = await runtime.pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_name = ANY($1::text[])`,
      [["ledger_events", "snapshot_generations", "sync_state", "worker_jobs"]],
    );
    assert.equal(result.rowCount, 4);
    assert.equal((await runtime.storage.getReadiness()).ready, true);
  } finally {
    await runtime.close();
  }
});
