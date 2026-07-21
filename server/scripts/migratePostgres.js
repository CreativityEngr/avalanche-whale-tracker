require("../config/env");

const { createPostgresPool } = require("../infrastructure/db/postgresPool");
const { runMigrations } = require("../infrastructure/db/migrationRunner");

async function main() {
  const pool = createPostgresPool();
  try {
    const result = await runMigrations(pool);
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
