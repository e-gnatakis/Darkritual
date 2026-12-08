import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { startProductionWebHost } from '../src/web/production-host.js';

function validEnv() {
  return {
    DATABASE_URL: 'postgresql://darkritual:secret@db.example.test:5432/darkritual?sslmode=verify-full',
    DARK_RITUAL_OIDC_ISSUER: 'https://identity.example.test/',
    DARK_RITUAL_OIDC_AUDIENCE: 'dark-ritual-api',
    DARK_RITUAL_OIDC_JWKS_URI: 'https://identity.example.test/.well-known/jwks.json',
    DARK_RITUAL_OIDC_CLIENT_ID: 'dark-ritual-web',
    DARK_RITUAL_OIDC_REDIRECT_URI: 'https://app.example.test/auth/callback',
    DARK_RITUAL_SESSION_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
    DARK_RITUAL_EVENT_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
    PORT: '4173'
  };
}

function harness({ databaseFailure = false, migrationFailure = false, listenFailure = false } = {}) {
  const calls = [];
  let captured;
  class Pool {
    constructor(options) { calls.push(['pool', options]); }
    async query(sql) {
      calls.push(['query', sql]);
      if (databaseFailure) throw new Error('db_down');
      return { rows: [{ '?column?': 1 }] };
    }
    async connect() { return { query: async () => ({ rows: [] }), release() {} }; }
    async end() { calls.push(['pool_end']); }
  }
  class Server extends EventEmitter {
    listening = false;
    listen(port, host, callback) {
      calls.push(['listen', port, host]);
      if (listenFailure) {
        const error = new Error('bind_failed');
        queueMicrotask(() => this.emit('error', error));
        return;
      }
      this.listening = true;
      callback();
    }
    close(callback) {
      calls.push(['server_close']);
      this.listening = false;
      callback();
    }
    closeIdleConnections() { calls.push(['close_idle']); }
  }
  const createConfiguredWebServerImpl = async options => {
    captured = options;
    calls.push(['compose']);
    return {
      server: new Server(),
      async close() { calls.push(['composition_close']); }
    };
  };
  const verifyMigrations = async ({ pool }) => {
    calls.push(['verify_migrations', pool]);
    if (migrationFailure) throw new Error('migrations_missing');
  };
  return { Pool, calls, get captured() { return captured; }, createConfiguredWebServerImpl, verifyMigrations };
}

test('starts only after database health and migration verification, requiring durable stores', async () => {
  const h = harness();
  const host = await startProductionWebHost({
    env: validEnv(), Pool: h.Pool,
    createConfiguredWebServerImpl: h.createConfiguredWebServerImpl,
    verifyMigrations: h.verifyMigrations
  });
  assert.deepEqual(h.calls.map(call => call[0]), ['pool', 'query', 'verify_migrations', 'compose', 'listen']);
  assert.equal(h.calls.at(-1)[1], 4173);
  assert.equal(h.calls.at(-1)[2], '127.0.0.1');
  assert.equal(h.calls[0][1].connectionString, validEnv().DATABASE_URL);
  assert.equal(h.calls[0][1].max, 10);
  assert.equal(h.calls[0][1].connectionTimeoutMillis, 5000);
  assert.equal(h.calls[0][1].idleTimeoutMillis, 30000);
  assert.equal(h.calls[0][1].application_name, 'dark-ritual-web');
  assert.equal(h.captured.env.DARK_RITUAL_REQUIRE_DURABLE_STORAGE, 'true');
  assert.equal(h.captured.pool, host.pool);
  assert.equal(h.captured.env.DARK_RITUAL_OIDC_ISSUER, validEnv().DARK_RITUAL_OIDC_ISSUER);
  assert.equal(h.captured.sessionEncryptionKey.length, 32);
  assert.equal(h.captured.eventEncryptionKey.length, 32);
  const sessionKey = h.captured.sessionEncryptionKey;
  const eventKey = h.captured.eventEncryptionKey;
  await host.close();
  assert.equal(sessionKey.every(byte => byte === 0), true);
  assert.equal(eventKey.every(byte => byte === 0), true);
  assert.deepEqual(h.calls.slice(-4).map(call => call[0]), ['close_idle', 'server_close', 'composition_close', 'pool_end']);
  await host.close();
  assert.equal(h.calls.filter(call => call[0] === 'pool_end').length, 1);
});

test('requires a PostgreSQL Pool implementation before reading configuration', async () => {
  await assert.rejects(
    startProductionWebHost({ env: validEnv() }),
    /production_postgres_driver_required/
  );
});

test('closes the pool and zeroes keys if composition fails after database preflight', async () => {
  const h = harness();
  let sessionKey;
  let eventKey;
  const createConfiguredWebServerImpl = async options => {
    sessionKey = options.sessionEncryptionKey;
    eventKey = options.eventEncryptionKey;
    throw new Error('composition_failed');
  };
  await assert.rejects(startProductionWebHost({
    env: validEnv(), Pool: h.Pool,
    createConfiguredWebServerImpl, verifyMigrations: h.verifyMigrations
  }), /composition_failed/);
  assert.equal(sessionKey.every(byte => byte === 0), true);
  assert.equal(eventKey.every(byte => byte === 0), true);
  assert.deepEqual(h.calls.map(call => call[0]), [
    'pool', 'query', 'verify_migrations', 'pool_end'
  ]);
});

test('rejects invalid configuration before creating a database pool', async () => {
  const h = harness();
  const env = validEnv();
  delete env.DARK_RITUAL_OIDC_ISSUER;
  await assert.rejects(startProductionWebHost({ env, Pool: h.Pool }), /DARK_RITUAL_OIDC_ISSUER/);
  assert.equal(h.calls.length, 0);
});

test('closes the pool and zeroes keys if database health fails', async () => {
  const h = harness({ databaseFailure: true });
  let key;
  const createConfiguredWebServerImpl = async options => {
    key = options.sessionEncryptionKey;
    throw new Error('should_not_compose');
  };
  await assert.rejects(startProductionWebHost({
    env: validEnv(), Pool: h.Pool,
    createConfiguredWebServerImpl, verifyMigrations: h.verifyMigrations
  }), /db_down/);
  assert.deepEqual(h.calls.map(call => call[0]), ['pool', 'query', 'pool_end']);
  assert.equal(key, undefined);
});

test('fails closed and closes the pool when migration verification fails', async () => {
  const h = harness({ migrationFailure: true });
  await assert.rejects(startProductionWebHost({
    env: validEnv(), Pool: h.Pool,
    createConfiguredWebServerImpl: h.createConfiguredWebServerImpl,
    verifyMigrations: h.verifyMigrations
  }), /migrations_missing/);
  assert.deepEqual(h.calls.map(call => call[0]), ['pool', 'query', 'verify_migrations', 'pool_end']);
});

test('closes resources and zeroes composition keys if the listener cannot bind', async () => {
  const h = harness({ listenFailure: true });
  let sessionKey;
  let eventKey;
  const createConfiguredWebServerImpl = async options => {
    sessionKey = options.sessionEncryptionKey;
    eventKey = options.eventEncryptionKey;
    return h.createConfiguredWebServerImpl(options);
  };
  await assert.rejects(startProductionWebHost({
    env: validEnv(), Pool: h.Pool,
    createConfiguredWebServerImpl, verifyMigrations: h.verifyMigrations
  }), /bind_failed/);
  assert.equal(sessionKey.every(byte => byte === 0), true);
  assert.equal(eventKey.every(byte => byte === 0), true);
  assert.ok(h.calls.some(call => call[0] === 'composition_close'));
  assert.ok(h.calls.some(call => call[0] === 'pool_end'));
});
