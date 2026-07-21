const { randomUUID } = require("node:crypto");

class WorkerRunner {
  constructor({ role, jobTypes, jobs, handlers, pollMs = 1000, logger = console }) {
    this.role = role;
    this.jobTypes = jobTypes;
    this.jobs = jobs;
    this.handlers = handlers;
    this.pollMs = pollMs;
    this.logger = logger;
    this.workerId = `${role}:${process.pid}:${randomUUID()}`;
    this.running = false;
  }

  async runOnce() {
    const job = await this.jobs.claim(this.workerId, this.jobTypes);
    if (!job) return false;
    try {
      const handler = this.handlers[job.job_type];
      if (!handler) throw new Error(`No handler registered for ${job.job_type}`);
      await handler(job.payload, job);
      await this.jobs.complete(job.job_id);
    } catch (error) {
      await this.jobs.fail(job, error);
      this.logger.error(`[${this.role}] job failed`, error);
    }
    return true;
  }

  async start({ signal } = {}) {
    this.running = true;
    await this.jobs.recoverExpired();
    while (this.running && !signal?.aborted) {
      const worked = await this.runOnce();
      if (!worked) await new Promise((resolve) => setTimeout(resolve, this.pollMs));
    }
  }

  stop() {
    this.running = false;
  }
}

const WORKER_ROLES = Object.freeze({
  ingestion: ["ingest.transactions", "ingest.tokens"],
  enrichment: ["enrich.identity", "enrich.contract"],
  balances: ["balance.refresh"],
  classification: ["intelligence.classify"],
  validation: ["intelligence.validate"],
  snapshots: ["snapshot.generate"],
});

module.exports = { WORKER_ROLES, WorkerRunner };
