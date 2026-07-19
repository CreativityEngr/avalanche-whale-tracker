const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const MIGRATION_LOCK_ID = 43114001;

async function listMigrations(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /^\d+.*\.sql$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function migrationVersion(filename) {
  return path.basename(filename, ".sql");
}

function checksum(contents) {
  return crypto.createHash("sha256").update(contents).digest("hex");
}

async function ensureMigrationMetadata(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      name text,
      checksum text,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await client.query("ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS name text");
  await client.query("ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text");
}

async function runMigrations(pool, options = {}) {
  const directory = options.directory || path.join(__dirname, "migrations");
  const client = await pool.connect();
  const applied = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await ensureMigrationMetadata(client);
    for (const filename of await listMigrations(directory)) {
      const version = migrationVersion(filename);
      const contents = await fs.readFile(path.join(directory, filename), "utf8");
      const digest = checksum(contents);
      const existing = await client.query(
        "SELECT version, checksum FROM schema_migrations WHERE version = $1",
        [version],
      );
      if (existing.rowCount) {
        const stored = existing.rows[0].checksum;
        if (stored && stored !== digest) {
          throw new Error(`Migration checksum mismatch: ${version}`);
        }
        if (!stored) {
          await client.query(
            "UPDATE schema_migrations SET name = $2, checksum = $3 WHERE version = $1",
            [version, filename, digest],
          );
        }
        continue;
      }

      await client.query(contents);
      await client.query(
        `INSERT INTO schema_migrations (version, name, checksum)
         VALUES ($1, $2, $3)
         ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name, checksum = EXCLUDED.checksum`,
        [version, filename, digest],
      );
      applied.push(version);
    }
    return { applied, directory };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}

module.exports = { checksum, listMigrations, runMigrations };
