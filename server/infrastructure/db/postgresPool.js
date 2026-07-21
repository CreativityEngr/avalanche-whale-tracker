const { Pool } = require("pg");
const { loadRuntimeConfig } = require("../../config/runtimeConfig");

function createPostgresPool(options = {}) {
  const config = loadRuntimeConfig(options.env || process.env);
  const connectionString = options.connectionString || config.databaseUrl;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for the PostgreSQL foundation");
  }

  const pool = new Pool({
    connectionString,
    max: options.max || config.databasePoolMax,
    connectionTimeoutMillis:
      options.connectionTimeoutMillis ?? config.databaseConnectionTimeoutMs,
    idleTimeoutMillis: options.idleTimeoutMillis || 30000,
    allowExitOnIdle: options.allowExitOnIdle ?? true,
    ssl: options.ssl ?? (config.nodeEnv === "production" ? { rejectUnauthorized: false } : undefined),
  });

  pool.on("error", (error) => {
    console.error("PostgreSQL idle client error", error);
  });
  pool.on("connect", (client) => {
    // Managed PostgreSQL can retire pooled sockets without warning. Keep a
    // client-level boundary so a transient disconnect is handled by the job
    // retry path instead of becoming an unhandled EventEmitter error.
    client.on("error", (error) => {
      console.error("PostgreSQL client error", error);
    });
  });
  return pool;
}

async function withTransaction(pool, operation) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { createPostgresPool, withTransaction };
