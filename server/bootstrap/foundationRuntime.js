const { EventNormalizationService } = require("../application/services/eventNormalizationService");
const { LedgerWriteService } = require("../application/services/ledgerWriteService");
const { SnapshotPublicationService } = require("../application/services/snapshotPublicationService");
const { WorkerMaturityService } = require("../application/services/workerMaturityService");
const { loadRuntimeConfig } = require("../config/runtimeConfig");
const { createPostgresPool } = require("../infrastructure/db/postgresPool");
const { PostgresStorage } = require("../infrastructure/db/postgresStorage");
const { PostgresJobRepository } = require("../infrastructure/db/repositories/postgresJobRepository");
const { createProviderRegistry } = require("../infrastructure/providers/createProviderRegistry");

function createFoundationRuntime(options = {}) {
  const config = loadRuntimeConfig(options.env || process.env);
  const pool = options.pool || createPostgresPool({ env: options.env });
  const storage = new PostgresStorage(pool);
  const providers = createProviderRegistry({
    glacier: { apiKey: config.glacierApiKey },
    snowtrace: { apiKey: config.snowtraceApiKey },
    routescan: { apiKey: config.routeScanApiKey },
    dexscreener: {},
  });
  const normalizer = new EventNormalizationService();
  const jobs = new PostgresJobRepository(pool);
  const ledger = new LedgerWriteService({ storage, normalizer });
  const snapshots = new SnapshotPublicationService({ storage });
  const maturity = new WorkerMaturityService({ pool, providers, ledger, snapshots, config });
  return {
    config,
    pool,
    storage,
    providers,
    jobs,
    ledger,
    snapshots,
    maturity,
    async close() { await pool.end(); },
  };
}

module.exports = { createFoundationRuntime };
