require("../config/env");

const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { runMigrations } = require("../infrastructure/db/migrationRunner");

async function main() {
  const runtime = createFoundationRuntime();
  try {
    await runMigrations(runtime.pool);
    const [ledger, context, intelligence, balances, jobs, runs, snapshots, coverage, sync] = await Promise.all([
      runtime.pool.query(`SELECT upper(asset_symbol) AS asset,count(*)::int AS events,min(occurred_at) AS oldest,max(occurred_at) AS newest FROM ledger_events GROUP BY 1 ORDER BY 1`),
      runtime.pool.query(`SELECT count(*)::int AS rows,count(DISTINCT event_id)::int AS events FROM event_context_versions`),
      runtime.pool.query(`SELECT classification,validation_status,count(*)::int AS events FROM event_intelligence GROUP BY 1,2 ORDER BY 1,2`),
      runtime.pool.query(`SELECT upper(asset_symbol) AS asset,count(*)::int AS rows,count(DISTINCT address)::int AS addresses FROM address_balance_snapshots GROUP BY 1 ORDER BY 1`),
      runtime.pool.query(`SELECT status,job_type,count(*)::int AS jobs FROM worker_jobs GROUP BY 1,2 ORDER BY 1,2`),
      runtime.pool.query(`SELECT worker_role,status,count(*)::int AS runs FROM worker_runs GROUP BY 1,2 ORDER BY 1,2`),
      runtime.pool.query(`SELECT surface,timeframe,status,event_count,published_at FROM snapshot_generations ORDER BY started_at DESC LIMIT 30`),
      runtime.pool.query(`SELECT DISTINCT ON (asset_symbol,timeframe) asset_symbol,timeframe,completion_score,completion_status,oldest_event_at,newest_event_at,assessed_at FROM coverage_assessments ORDER BY asset_symbol,timeframe,assessed_at DESC`),
      runtime.pool.query(`SELECT sync_key,provider,asset_symbol,last_synced_block,last_synced_at,completion_status,last_error,updated_at FROM sync_state ORDER BY updated_at DESC`),
    ]);
    console.log(JSON.stringify({
      ok: true,
      ledger: ledger.rows,
      contexts: context.rows[0],
      intelligence: intelligence.rows,
      balances: balances.rows,
      jobs: jobs.rows,
      workerRuns: runs.rows,
      snapshots: snapshots.rows,
      coverage: coverage.rows,
      syncState: sync.rows,
    }, null, 2));
  } finally {
    await runtime.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
