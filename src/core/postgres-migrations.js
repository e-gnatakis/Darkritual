/**
 * DARK RITUAL MODULE
 * Ordered PostgreSQL schema migration runner for trusted host startup tooling.
 *
 * Migrations are checksum-pinned after application and serialized across
 * concurrent application instances with a session-level advisory lock.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATION_TABLE = 'dark_ritual_schema_migrations';
const MIGRATION_LOCK_ID = 1_145_130_836;
const DEFAULT_MIGRATIONS_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const MIGRATION_NAME_PATTERN = /^[0-9]{3}_[a-z0-9_]+\.sql$/;
const MAX_MIGRATION_BYTES = 1024 * 1024;

function validatePool(pool) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('invalid_postgres_migration_pool');
  }
}

async function loadMigrations(directory) {
  const names = (await readdir(directory))
    .filter(name => MIGRATION_NAME_PATTERN.test(name))
    .sort();
  if (names.length === 0) throw new Error('postgres_migrations_not_found');

  const migrations = [];
  for (const name of names) {
    const sql = await readFile(join(directory, name), 'utf8');
    if (!sql.trim() || Buffer.byteLength(sql, 'utf8') > MAX_MIGRATION_BYTES) {
      throw new Error('invalid_postgres_migration_file');
    }
    migrations.push({
      name,
      sql,
      checksum: createHash('sha256').update(sql, 'utf8').digest('hex')
    });
  }
  return migrations;
}

/**
 * Apply every checked-in migration exactly once.
 *
 * The supplied pool must be a node-postgres-compatible Pool. This helper is
 * an explicit operator/startup action; the web server never migrates schemas
 * implicitly. Each migration runs in its own transaction while a session lock
 * prevents two app instances from applying the same pending migration.
 */
export async function applyPostgresMigrations({
  pool,
  migrationsDirectory = DEFAULT_MIGRATIONS_DIRECTORY
} = {}) {
  validatePool(pool);
  if (typeof migrationsDirectory !== 'string' || !migrationsDirectory.trim()) {
    throw new TypeError('invalid_postgres_migrations_directory');
  }
  const migrations = await loadMigrations(migrationsDirectory);
  const client = await pool.connect();
  let lockAcquired = false;
  let activeTransaction = false;
  const applied = [];
  const skipped = [];

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    lockAcquired = true;
    await client.query(`CREATE TABLE IF NOT EXISTS ${MIGRATION_TABLE} (
      name TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

    for (const migration of migrations) {
      const existing = await client.query(
        `SELECT name, checksum FROM ${MIGRATION_TABLE} WHERE name = $1`,
        [migration.name]
      );
      const recorded = existing?.rows?.[0]?.checksum;
      if (recorded !== undefined) {
        if (recorded !== migration.checksum) throw new Error('migration_checksum_mismatch');
        skipped.push(migration.name);
        continue;
      }

      try {
        await client.query('BEGIN');
        activeTransaction = true;
        await client.query(migration.sql);
        await client.query(
          `INSERT INTO ${MIGRATION_TABLE} (name, checksum) VALUES ($1, $2)`,
          [migration.name, migration.checksum]
        );
        await client.query('COMMIT');
        activeTransaction = false;
        applied.push(migration.name);
      } catch (error) {
        if (activeTransaction) {
          await client.query('ROLLBACK').catch(() => {});
          activeTransaction = false;
        }
        throw error;
      }
    }
    return Object.freeze({ applied: Object.freeze(applied), skipped: Object.freeze(skipped) });
  } finally {
    if (activeTransaction) await client.query('ROLLBACK').catch(() => {});
    if (lockAcquired) await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}

/**
 * Verify that every checked-in migration has already been applied.
 *
 * This is the production startup preflight when migrations are managed as a
 * separate operator-controlled release step. It performs no schema writes.
 */
export async function verifyPostgresMigrations({ pool, migrationsDirectory = DEFAULT_MIGRATIONS_DIRECTORY } = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('invalid_postgres_migration_pool');
  }
  if (typeof migrationsDirectory !== 'string' || !migrationsDirectory.trim()) {
    throw new TypeError('invalid_postgres_migrations_directory');
  }
  const migrations = await loadMigrations(migrationsDirectory);
  let result;
  try {
    result = await pool.query(
      `SELECT name, checksum FROM ${MIGRATION_TABLE} ORDER BY name ASC`
    );
  } catch {
    throw new Error('postgres_migrations_not_applied');
  }
  const recorded = new Map((result?.rows ?? []).map(row => [row.name, row.checksum]));
  const expectedNames = new Set(migrations.map(migration => migration.name));
  for (const name of recorded.keys()) {
    if (!expectedNames.has(name)) throw new Error('database_migration_ahead_of_application');
  }
  for (const migration of migrations) {
    const checksum = recorded.get(migration.name);
    if (checksum === undefined) throw new Error('postgres_migrations_not_applied');
    if (checksum !== migration.checksum) throw new Error('migration_checksum_mismatch');
  }
  return Object.freeze({ verified: Object.freeze(migrations.map(migration => migration.name)) });
}
