import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyPostgresMigrations } from '../src/core/postgres-migrations.js';

function fakePool({ existing = new Map(), failOn = null } = {}) {
  const calls = [];
  let released = 0;
  let locked = false;
  const rows = new Map(existing);
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql === 'SELECT pg_advisory_lock($1)') {
        if (locked) throw new Error('migration_lock_already_held');
        locked = true;
        return { rows: [] };
      }
      if (sql === 'SELECT pg_advisory_unlock($1)') {
        locked = false;
        return { rows: [{ pg_advisory_unlock: true }] };
      }
      if (sql.startsWith('SELECT name, checksum FROM dark_ritual_schema_migrations')) {
        const row = rows.get(values[0]);
        return { rows: row ? [{ name: values[0], checksum: row }] : [] };
      }
      if (sql.startsWith('INSERT INTO dark_ritual_schema_migrations')) {
        rows.set(values[0], values[1]);
        return { rows: [], rowCount: 1 };
      }
      if (failOn && sql.includes(failOn)) throw new Error('migration_sql_failed');
      return { rows: [], rowCount: 0 };
    },
    release() { released += 1; }
  };
  return {
    calls, rows, get released() { return released; },
    async connect() { return client; }
  };
}

test('applies ordered migrations once and records their SHA-256 checksums under an advisory lock', async () => {
  const pool = fakePool();
  const result = await applyPostgresMigrations({ pool });
  assert.deepEqual(result.applied, ['002_oidc_browser_sessions.sql', '003_postgres_event_store.sql']);
  assert.deepEqual(result.skipped, []);
  assert.equal(pool.rows.size, 2);
  assert.equal(pool.released, 1);
  assert.ok(pool.calls.some(call => call.sql === 'SELECT pg_advisory_lock($1)'));
  assert.ok(pool.calls.some(call => call.sql === 'BEGIN'));
  assert.ok(pool.calls.some(call => call.sql === 'COMMIT'));
  assert.ok(pool.calls.some(call => call.sql === 'SELECT pg_advisory_unlock($1)'));
});

test('skips migrations already recorded with matching checksums', async () => {
  const first = fakePool();
  const initial = await applyPostgresMigrations({ pool: first });
  const second = fakePool({ existing: first.rows });
  const result = await applyPostgresMigrations({ pool: second });
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.skipped, initial.applied);
  assert.equal(second.calls.filter(call => call.sql === 'BEGIN').length, 0);
});

test('fails closed when an applied migration checksum differs from the checked-in file', async () => {
  const pool = fakePool({ existing: new Map([['002_oidc_browser_sessions.sql', '0'.repeat(64)]]) });
  await assert.rejects(applyPostgresMigrations({ pool }), /migration_checksum_mismatch/);
  assert.equal(pool.released, 1);
  assert.ok(pool.calls.some(call => call.sql === 'SELECT pg_advisory_unlock($1)'));
});

test('rolls back a failed migration and releases the advisory lock and connection', async () => {
  const pool = fakePool({ failOn: 'CREATE TABLE IF NOT EXISTS dark_ritual_events' });
  await assert.rejects(applyPostgresMigrations({ pool }), /migration_sql_failed/);
  assert.ok(pool.calls.some(call => call.sql === 'ROLLBACK'));
  assert.ok(pool.calls.some(call => call.sql === 'SELECT pg_advisory_unlock($1)'));
  assert.equal(pool.released, 1);
});

test('rejects invalid pools before opening a database connection', async () => {
  await assert.rejects(applyPostgresMigrations({ pool: {} }), /invalid_postgres_migration_pool/);
});
