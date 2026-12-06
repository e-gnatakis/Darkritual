import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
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

test('configured web runtime injects encrypted PostgreSQL event sourcing when durable storage is required', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-events-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const statements = [];
  const query = async (sql, values = []) => {
    statements.push({ sql, values });
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 0 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  const transaction = operation => operation(query);
  const runtime = await createConfiguredWebServer({
    env: {
      DARK_RITUAL_DATA_DIR: dataDirectory,
      DARK_RITUAL_REQUIRE_DURABLE_STORAGE: 'true'
    },
    databaseQuery: query,
    sessionEncryptionKey: Buffer.alloc(32, 31),
    databaseTransaction: transaction,
    eventEncryptionKey: Buffer.alloc(32, 32)
  });
  assert.equal(await runtime.eventStore.streamVersion('stream:durable'), 0);
  assert.ok(statements.some(item => item.sql.includes('pg_advisory_xact_lock')));
  assert.ok(statements.some(item => item.sql.includes('COALESCE(MAX(version)')));
});

test('configured web runtime refuses durable-storage mode when the event transaction adapter is missing', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-event-required-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  await assert.rejects(createConfiguredWebServer({
    env: {
      DARK_RITUAL_DATA_DIR: dataDirectory,
      DARK_RITUAL_REQUIRE_DURABLE_STORAGE: 'true'
    },
    databaseQuery: async () => ({ rows: [] }),
    sessionEncryptionKey: Buffer.alloc(32, 41)
  }), /durable_event_store_required/);
});


test('configured web runtime accepts a node-postgres Pool and wires both durable stores', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-pool-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const statements = [];
  let released = 0;
  const query = async (sql, values = []) => {
    statements.push({ sql, values });
    if (sql.includes('INSERT INTO dark_ritual_admission_nonces')) {
      return { rows: [{ nonce_hash: values[0] }], rowCount: 1 };
    }
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 0 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  const pool = {
    query,
    async connect() {
      return {
        query,
        release() { released += 1; }
      };
    }
  };
  const runtime = await createConfiguredWebServer({
    env: {
      DARK_RITUAL_DATA_DIR: dataDirectory,
      DARK_RITUAL_REQUIRE_DURABLE_STORAGE: 'true'
    },
    pool,
    sessionEncryptionKey: Buffer.alloc(32, 51),
    eventEncryptionKey: Buffer.alloc(32, 52)
  });

  assert.ok(runtime.sessionStore);
  assert.equal(await runtime.sessionStore.consumeNonce('pool-backed-admission-nonce', Date.now() + 60_000), true);
  assert.equal(await runtime.eventStore.streamVersion('pool:backed'), 0);
  assert.ok(statements.some(item => item.sql.includes('dark_ritual_admission_nonces')));
  assert.ok(statements.some(item => item.sql === 'BEGIN ISOLATION LEVEL READ COMMITTED'));
  assert.ok(statements.some(item => item.sql === 'COMMIT'));
  assert.equal(released, 1);
});

test('configured web runtime rejects ambiguous pool and callback injection', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-pool-invalid-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const pool = { query: async () => ({ rows: [] }), connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) };
  await assert.rejects(createConfiguredWebServer({
    env: { DARK_RITUAL_DATA_DIR: dataDirectory },
    pool,
    databaseQuery: async () => ({ rows: [] })
  }), /invalid_postgres_pool_configuration/);
});


test('configured web runtime normalizes singly and doubly escaped admission public-key PEM newlines', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-runtime-pem-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const { publicKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const singlyEscaped = publicKey.replace(/\n/g, '\\n');
  const doublyEscaped = publicKey.replace(/\n/g, '\\\\n');

  const single = await createConfiguredWebServer({
    env: { DARK_RITUAL_DATA_DIR: join(dataDirectory, 'single'), DARK_RITUAL_AGENT_ADMISSION_PUBLIC_KEY: singlyEscaped }
  });
  const double = await createConfiguredWebServer({
    env: { DARK_RITUAL_DATA_DIR: join(dataDirectory, 'double'), DARK_RITUAL_AGENT_ADMISSION_PUBLIC_KEY: doublyEscaped }
  });
  assert.ok(single.services.directory);
  assert.ok(double.services.directory);
});
