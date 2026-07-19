const { StoragePort } = require("./storagePort");
const { PostgresLedgerRepository } = require("./repositories/postgresLedgerRepository");
const { PostgresSnapshotRepository } = require("./repositories/postgresSnapshotRepository");

class PostgresStorage extends StoragePort {
  constructor(pool) {
    super();
    this.pool = pool;
    this.ledger = new PostgresLedgerRepository(pool);
    this.snapshots = new PostgresSnapshotRepository(pool);
  }

  writeCanonicalEvents(events, options) {
    return this.ledger.writeCanonicalEvents(events, options);
  }

  writeEventIntelligence(records) {
    return this.ledger.writeEventIntelligence(records);
  }

  publishSnapshotGeneration(generation) {
    return this.snapshots.publish(generation);
  }

  getPublishedSnapshot(surface, timeframe) {
    return this.snapshots.getPublished(surface, timeframe);
  }

  async getReadiness() {
    const result = await this.pool.query("SELECT 1 AS ready, now() AS checked_at");
    return { ready: result.rows[0]?.ready === 1, checkedAt: result.rows[0]?.checked_at };
  }
}

module.exports = { PostgresStorage };
