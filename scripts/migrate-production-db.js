/** DARK RITUAL MODULE
 * Explicit operator-controlled PostgreSQL migration command.
 *
 * Uses a dedicated migration-role URL. The application runtime must use a
 * different, least-privilege DATABASE_URL and never apply schema migrations.
 */
import pg from 'pg';
import { applyPostgresMigrations } from '../src/core/postgres-migrations.js';

const { Pool } = pg;
const migrationUrl = process.env.DARK_RITUAL_MIGRATION_DATABASE_URL;

function validateMigrationUrl(value) {
  if (typeof value !== 'string' || !value) throw new Error('migration_database_url_required');
  let url;
  try { url = new URL(value); } catch { throw new Error('invalid_migration_database_url'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname || !url.username || !url.password ||
      url.searchParams.getAll('sslmode').length !== 1 ||
      url.searchParams.get('sslmode') !== 'verify-full' || url.hash) {
    throw new Error('invalid_migration_database_url');
  }
  const applicationUrl = process.env.DATABASE_URL;
  if (applicationUrl) {
    let app;
    try { app = new URL(applicationUrl); } catch { throw new Error('invalid_application_database_url'); }
    if (app.username === url.username) throw new Error('migration_role_must_differ_from_application_role');
  }
  return value;
}

let pool;
try {
  const connectionString = validateMigrationUrl(migrationUrl);
  pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    application_name: 'dark-ritual-migration'
  });
  const result = await applyPostgresMigrations({ pool });
  process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
  const code = typeof error?.message === 'string' && /^[a-z0-9_]{1,96}$/.test(error.message)
    ? error.message
    : 'postgres_migration_failed';
  process.stderr.write(code + '\n');
  process.exitCode = 1;
} finally {
  try { await pool?.end(); } catch { process.exitCode = 1; }
}
