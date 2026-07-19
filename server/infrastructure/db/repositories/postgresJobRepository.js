const { randomUUID } = require("node:crypto");
const { withTransaction } = require("../postgresPool");

class PostgresJobRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async enqueue(job) {
    const jobId = job.jobId || randomUUID();
    const result = await this.pool.query(
      `INSERT INTO worker_jobs (job_id,job_type,payload,status,priority,available_at,run_at,idempotency_key)
       VALUES ($1,$2,$3,'pending',$4,COALESCE($5,now()),COALESCE($5,now()),$6)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING *`,
      [jobId, job.jobType, job.payload || {}, job.priority || 100, job.availableAt || null, job.idempotencyKey || null],
    );
    return result.rows[0] || null;
  }

  async claim(workerId, jobTypes, leaseMs = 60000) {
    return withTransaction(this.pool, async (client) => {
      const result = await client.query(
        `SELECT * FROM worker_jobs
         WHERE status='pending' AND available_at <= now()
           AND COALESCE(run_at, available_at) <= now()
           AND job_type = ANY($1::text[])
         ORDER BY priority ASC, COALESCE(run_at, available_at) ASC
         FOR UPDATE SKIP LOCKED LIMIT 1`,
        [jobTypes],
      );
      if (!result.rowCount) return null;
      const job = result.rows[0];
      const claimed = await client.query(
        `UPDATE worker_jobs SET status='running',locked_by=$2,locked_at=now(),
           attempts=attempts+1,run_at=now() + ($3 * interval '1 millisecond'),updated_at=now()
         WHERE job_id=$1 RETURNING *`,
        [job.job_id, workerId, leaseMs],
      );
      return claimed.rows[0];
    });
  }

  async complete(jobId) {
    await this.pool.query(
      "UPDATE worker_jobs SET status='complete',completed_at=now(),run_at=NULL,locked_by=NULL,locked_at=NULL,updated_at=now() WHERE job_id=$1",
      [jobId],
    );
  }

  async fail(job, error, maxAttempts = 5) {
    const dead = Number(job.attempts) >= maxAttempts;
    const delaySeconds = Math.min(300, 2 ** Math.max(1, Number(job.attempts)));
    await this.pool.query(
      `UPDATE worker_jobs SET status=$2,last_error=$3,locked_by=NULL,locked_at=NULL,
       available_at=CASE WHEN $2='pending' THEN now() + ($4 * interval '1 second') ELSE available_at END,
       run_at=CASE WHEN $2='pending' THEN now() + ($4 * interval '1 second') ELSE NULL END,
       updated_at=now() WHERE job_id=$1`,
      [job.job_id, dead ? "failed" : "pending", String(error?.message || error), delaySeconds],
    );
  }

  async recoverExpired() {
    const result = await this.pool.query(
      `UPDATE worker_jobs SET status='pending',run_at=now(),available_at=now(),locked_by=NULL,locked_at=NULL,updated_at=now()
       WHERE status='running' AND run_at < now() RETURNING job_id`,
    );
    return result.rowCount;
  }
}

module.exports = { PostgresJobRepository };
