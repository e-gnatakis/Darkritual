import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresOidcSessionStore } from '../src/web/postgres-oidc-session-store.js';

function fakeDatabase() {
  const calls = [];
  const rows = new Map();
  const admissionNonces = new Map();
  const query = async (sql, values = []) => {
    calls.push({ sql, values });
    if (sql.includes('INSERT INTO dark_ritual_oidc_sessions')) {
      rows.set(values[0].toString('hex'), {
        kind: values[1], encrypted_payload: values[2], expires_at: values[3]
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM dark_ritual_oidc_sessions') && sql.includes('RETURNING encrypted_payload')) {
      const key = values[0].toString('hex');
      const row = rows.get(key);
      if (!row || row.kind !== 'pending' || row.expires_at <= values[1]) return { rows: [], rowCount: 0 };
      rows.delete(key);
      return { rows: [{ encrypted_payload: row.encrypted_payload }], rowCount: 1 };
    }
    if (sql.includes('SELECT encrypted_payload FROM dark_ritual_oidc_sessions')) {
      const row = rows.get(values[0].toString('hex'));
      if (!row || row.kind !== (sql.includes("kind = 'pending'") ? 'pending' : 'session') || row.expires_at <= values[1]) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [{ encrypted_payload: row.encrypted_payload }], rowCount: 1 };
    }
    if (sql.includes('SELECT COUNT(*)::int AS count')) {
      const kind = sql.includes("kind = 'pending'") ? 'pending' : 'session';
      return { rows: [{ count: [...rows.values()].filter(row => row.kind === kind && row.expires_at > values[0]).length }], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM dark_ritual_oidc_sessions') && sql.includes("kind = 'session'")) {
      const row = rows.get(values[0].toString('hex'));
      if (row?.kind === 'session') rows.delete(values[0].toString('hex'));
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (sql.includes('DELETE FROM dark_ritual_oidc_sessions') && sql.includes('expires_at <= $1')) {
      for (const [key, row] of rows) if (row.expires_at <= values[0]) rows.delete(key);
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO dark_ritual_admission_nonces')) {
      const key = values[0].toString('hex');
      const existing = admissionNonces.get(key);
      if (existing && existing > values[2]) return { rows: [], rowCount: 0 };
      admissionNonces.set(key, values[1]);
      return { rows: [{ nonce_hash: values[0] }], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM dark_ritual_admission_nonces')) {
      for (const [key, expiry] of admissionNonces) if (expiry <= values[0]) admissionNonces.delete(key);
      return { rows: [], rowCount: 0 };
    }
    throw new Error('unexpected_test_query');
  };
  return { calls, rows, query };
}

test('persists pending OIDC transactions encrypted and consumes them atomically once', async () => {
  const db = fakeDatabase();
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 7) });
  const challenge = {
    nonce: 'private-nonce-value',
    verifier: 'private-pkce-verifier',
    browserBinding: 'private-browser-binding',
    expiresAt: 1_900_000_000_000
  };

  await store.putPending('opaque-state-token', challenge);
  const insert = db.calls.find(call => call.sql.includes('INSERT INTO dark_ritual_oidc_sessions'));
  assert.ok(insert);
  assert.ok(Buffer.isBuffer(insert.values[0]));
  assert.notEqual(insert.values[0].toString(), 'opaque-state-token');
  assert.equal(typeof insert.values[2], 'string');
  assert.equal(insert.values[2].includes(challenge.verifier), false);
  assert.equal(insert.values[2].includes(challenge.nonce), false);
  assert.deepEqual(await store.getPending('opaque-state-token', 1_800_000_000_000), challenge);
  assert.equal(await store.countPending(1_800_000_000_000), 1);

  assert.deepEqual(await store.consumePending('opaque-state-token', 1_800_000_000_000), challenge);
  assert.equal(await store.consumePending('opaque-state-token', 1_800_000_000_000), null);
  assert.equal(await store.countPending(1_800_000_000_000), 0);
});

test('stores browser sessions encrypted and resolves them only before expiry', async () => {
  const db = fakeDatabase();
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 9) });
  const session = { accessToken: 'sensitive-access-token', principalId: 'prn_operator', expiresAt: 1_900_000_000_000 };

  await store.putSession('opaque-session-cookie', session);
  const insert = db.calls.find(call => call.sql.includes('INSERT INTO dark_ritual_oidc_sessions'));
  assert.equal(insert.values[1], 'session');
  assert.equal(insert.values[2].includes(session.accessToken), false);
  assert.deepEqual(await store.getSession('opaque-session-cookie', 1_800_000_000_000), session);
  assert.equal(await store.countSessions(1_800_000_000_000), 1);
  assert.equal(await store.getSession('opaque-session-cookie', 2_000_000_000_000), null);
  assert.equal(await store.countSessions(2_000_000_000_000), 0);
});

test('rejects weak encryption keys, malformed records and ciphertext tampering', async () => {
  const db = fakeDatabase();
  assert.throws(() => createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(16) }), /invalid_postgres_oidc_session_store_configuration/);
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 3) });
  await assert.rejects(store.putSession('cookie', { accessToken: 'x', principalId: 'p', expiresAt: 0 }), /invalid_oidc_session_record/);
  await assert.rejects(store.putPending('state', { nonce: 'n', expiresAt: 0 }), /invalid_oidc_pending_record/);

  await store.putSession('tamper-test-cookie', {
    accessToken: 'sensitive-access-token', principalId: 'prn_operator', expiresAt: 1_900_000_000_000
  });
  const row = [...db.rows.values()].find(value => value.kind === 'session');
  const envelope = row.encrypted_payload.split('.');
  envelope[3] = (envelope[3][0] === 'A' ? 'B' : 'A') + envelope[3].slice(1);
  row.encrypted_payload = envelope.join('.');
  await assert.rejects(store.getSession('tamper-test-cookie', 1_800_000_000_000), /oidc_session_record_decryption_failed/);
});

test('deletes sessions by opaque cookie and prunes expired records', async () => {
  const db = fakeDatabase();
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 5) });
  await store.putSession('opaque-session-cookie', {
    accessToken: 'sensitive-access-token', principalId: 'prn_operator', expiresAt: 1_900_000_000_000
  });
  await store.deleteSession('opaque-session-cookie');
  assert.equal(await store.getSession('opaque-session-cookie', 1_800_000_000_000), null);

  const expiresAt = Date.now() + 1_000;
  await store.putSession('expired-session-cookie', {
    accessToken: 'sensitive-access-token', principalId: 'prn_operator', expiresAt
  });
  await store.pruneExpired(expiresAt + 1);
  assert.equal(await store.getSession('expired-session-cookie', expiresAt + 1), null);
  assert.ok(db.calls.some(call => call.sql.includes('DELETE FROM dark_ritual_oidc_sessions') && call.sql.includes('expires_at <= $1')));
});

test('consumes agent admission nonces once using an atomic insert and stores only a digest', async () => {
  const db = fakeDatabase();
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 4) });
  const nonce = 'durable-admission-nonce-2026-12-05';
  const expiry = Date.now() + 60_000;
  assert.equal(await store.consumeNonce(nonce, expiry), true);
  assert.equal(await store.consumeNonce(nonce, expiry), false);
  assert.equal(await store.consumeNonce(nonce, expiry + 60_000, expiry + 1), true);
  const insert = db.calls.find(call => call.sql.includes('INSERT INTO dark_ritual_admission_nonces'));
  assert.ok(insert);
  assert.ok(Buffer.isBuffer(insert.values[0]));
  assert.notEqual(insert.values[0].toString(), nonce);
  assert.match(insert.sql, /ON CONFLICT \(nonce_hash\) DO UPDATE/);
  await assert.rejects(store.consumeNonce('short', expiry), /invalid_admission_nonce_record/);
});


test('disposal waits for in-flight OIDC store writes and rejects later calls', async () => {
  let releaseQuery;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const blocked = new Promise(resolve => { releaseQuery = resolve; });
  const suppliedKey = Buffer.alloc(32, 41);
  const store = createPostgresOidcSessionStore({
    encryptionKey: suppliedKey,
    query: async () => {
      markStarted();
      await blocked;
      return { rows: [], rowCount: 1 };
    }
  });

  const pendingWrite = store.putPending('opaque-state-token', {
    nonce: 'private-nonce-value',
    verifier: 'private-pkce-verifier',
    browserBinding: 'private-browser-binding',
    expiresAt: Date.now() + 60_000
  });
  await started;
  let disposed = false;
  const disposing = store.dispose().then(() => { disposed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(disposed, false);
  releaseQuery();
  await pendingWrite;
  await disposing;
  assert.equal(disposed, true);
  assert.deepEqual(suppliedKey, Buffer.alloc(32, 41));
  await assert.rejects(store.countPending(), /postgres_oidc_session_store_disposed/);
  await assert.rejects(store.consumeNonce('valid-admission-nonce-123', Date.now() + 60_000), /postgres_oidc_session_store_disposed/);
});
