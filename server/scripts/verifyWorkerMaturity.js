require("../config/env");

const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { runMigrations } = require("../infrastructure/db/migrationRunner");
const { createWorkerHandlers } = require("../workers/createWorkerHandlers");
const { WORKER_ROLES } = require("../workers/workerRunner");

const REQUIRED_TABLES = [
  "worker_runs", "validation_runs", "validation_findings", "coverage_assessments",
  "event_context_versions", "event_intelligence", "address_balance_snapshots",
];

async function main() {
  const runtime = createFoundationRuntime();
  try {
    await runMigrations(runtime.pool);
    const registry = await runtime.maturity.persistVerifiedRegistry();
    const handlers = createWorkerHandlers(runtime, "verification");
    const missingHandlers = Object.values(WORKER_ROLES).flat().filter((jobType) => !handlers[jobType]);
    const tables = await runtime.pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1::text[])`,
      [REQUIRED_TABLES],
    );
    await runtime.maturity.assessCoverage();
    const validation = await runtime.maturity.validate({ limit: 25, timeframe: "24h" });
    const ok = tables.rowCount === REQUIRED_TABLES.length && missingHandlers.length === 0;
    const report = {
      ok,
      tables: tables.rows.map((row) => row.table_name).sort(),
      missingTables: REQUIRED_TABLES.filter((name) => !tables.rows.some((row) => row.table_name === name)),
      missingHandlers,
      verifiedRegistry: registry,
      validation,
    };
    console.log(JSON.stringify(report, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await runtime.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
