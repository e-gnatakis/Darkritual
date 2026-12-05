import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresOidcSessionStore } from '../src/web/postgres-oidc-session-store.js';

function fakeDatabase() {
  const calls = [];
  let encryptedPayload = null;
  const query = async (sql, values = []) => {
    calls.push({ sql, values });
    if (sql.includes('INSERT INTO dark_ritual_oidc_sessions')) {
      encryptedPayload = values[3];
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM dark_ritual_oidc_sessions') && sql.includes('RETURNING encrypted_payload')) {
      return { rows: encryptedPayload ? [{ encrypted_payload: encryptedPayload }] : [], rowCount: encryptedPayload ? 1 : 0 };
    }
    if (sql.includes('SELECT encrypted_payload FROM dark_ritual_oidc_sessions')) {
      return { rows: encryptedPayload ? [{ encrypted_payload: encryptedPayload }] : [], rowCount: encryptedPayload ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  };
  return { calls, query };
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
  assert.equal(typeof insert.values[3], 'string');
  assert.equal(insert.values[3].includes(challenge.verifier), false);
  assert.equal(insert.values[3].includes(challenge.nonce), false);

  assert.deepEqual(await store.consumePending('opaque-state-token', 1_800_000_000_000), challenge);
  assert.equal(db.calls.filter(call => call.sql.includes('DELETE FROM dark_ritual_oidc_sessions') && call.sql.includes('RETURNING encrypted_payload')).length, 1);
});

test('stores browser sessions encrypted and resolves them only before expiry', async () => {
  const db = fakeDatabase();
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 9) });
  const session = { accessToken: 'sensitive-access-token', principalId: 'prn_operator', expiresAt: 1_900_000_000_000 };

  await store.putSession('opaque-session-cookie', session);
  const insert = db.calls.find(call => call.sql.includes('INSERT INTO dark_ritual_oidc_sessions'));
  assert.equal(insert.values[1], 'session');
  assert.equal(insert.values[3].includes(session.accessToken), false);
  assert.deepEqual(await store.getSession('opaque-session-cookie', 1_800_000_000_000), session);
  assert.equal(await store.getSession('opaque-session-cookie', 2_000_000_000_000), null);
});

test('rejects weak encryption keys and malformed records', async () => {
  const db = fakeDatabase();
  assert.throws(() => createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(16) }), /invalid_postgres_oidc_session_store_configuration/);
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 3) });
  await assert.rejects(store.putSession('cookie', { accessToken: 'x', principalId: 'p', expiresAt: 0 }), /invalid_oidc_session_record/);
  await assert.rejects(store.putPending('state', { nonce: 'n', expiresAt: 0 }), /invalid_oidc_pending_record/);
});

test('deletes sessions by opaque cookie and prunes expired records', async () => {
  const db = fakeDatabase();
  const store = createPostgresOidcSessionStore({ query: db.query, encryptionKey: Buffer.alloc(32, 5) });
  await store.deleteSession('opaque-session-cookie');
  await store.pruneExpired(1_800_000_000_000);
  assert.ok(db.calls.some(call => call.sql.includes('DELETE FROM dark_ritual_oidc_sessions') && !call.sql.includes('RETURNING')));
  assert.ok(db.calls.some(call => call.sql.includes('expires_at <= $1')));
});
