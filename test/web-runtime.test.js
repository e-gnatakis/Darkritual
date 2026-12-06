import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfiguredWebServer } from '../scripts/serve-web.js';

test('configured web runtime injects one PostgreSQL store for OIDC and agent-admission persistence', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-persistence-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const queries = [];
  const query = async (sql, values = []) => {
    queries.push({ sql, values });
    if (sql.includes('INSERT INTO dark_ritual_admission_nonces')) {
      return { rows: [{ nonce_hash: values[0] }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const runtime = await createConfiguredWebServer({
    env: {
      DARK_RITUAL_DATA_DIR: dataDirectory,
      DARK_RITUAL_REQUIRE_DURABLE_SESSIONS: 'true'
    },
    databaseQuery: query,
    sessionEncryptionKey: Buffer.alloc(32, 11)
  });

  assert.ok(runtime.server);
  assert.ok(runtime.services);
  assert.equal(typeof runtime.sessionStore.putSession, 'function');
  assert.equal(typeof runtime.sessionStore.consumePending, 'function');
  assert.equal(typeof runtime.sessionStore.consumeNonce, 'function');
  assert.equal(await runtime.sessionStore.consumeNonce('runtime-shared-admission-nonce', Date.now() + 60_000), true);
  assert.ok(queries.some(item => item.sql.includes('dark_ritual_admission_nonces')));
});

test('configured web runtime refuses a durable-storage requirement without injected PostgreSQL persistence', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-required-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  await assert.rejects(createConfiguredWebServer({
    env: {
      DARK_RITUAL_DATA_DIR: dataDirectory,
      DARK_RITUAL_REQUIRE_DURABLE_SESSIONS: 'true'
    }
  }), /durable_session_store_required/);
});

test('configured web runtime rejects partial or malformed PostgreSQL persistence configuration', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-invalid-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  await assert.rejects(createConfiguredWebServer({
    env: { DARK_RITUAL_DATA_DIR: dataDirectory },
    databaseQuery: async () => ({ rows: [] })
  }), /incomplete_durable_session_store_configuration/);
});
