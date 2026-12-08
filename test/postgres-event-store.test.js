import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createPostgresEventStore, createNodePostgresTransaction } from '../src/core/postgres-event-store.js';

function fakeDatabase() {
  const rows = [];
  const calls = [];
  let sequence = 0;
  const query = async (sql, values = []) => {
    calls.push({ sql, values });
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
    if (sql.includes('SELECT COUNT(*)::int AS count, COALESCE(MIN(version), 0)::int AS min_version')) {
      const versions = rows.filter(row => row.stream_id === values[0]).map(row => row.version);
      return {
        rows: [{
          count: versions.length,
          min_version: versions.length ? Math.min(...versions) : 0,
          version: versions.length ? Math.max(...versions) : 0
        }],
        rowCount: 1
      };
    }
    if (sql.includes('SELECT COALESCE(MAX(version), 0)::int AS version')) {
      const versions = rows.filter(row => row.stream_id === values[0]).map(row => row.version);
      return { rows: [{ version: versions.length ? Math.max(...versions) : 0 }], rowCount: 1 };
    }
    if (sql.includes('FROM dark_ritual_events WHERE stream_id = ANY')) {
      const ids = values[0];
      return { rows: rows.filter(row => ids.includes(row.stream_id)).sort((a, b) => a.sequence_id - b.sequence_id), rowCount: rows.length };
    }
    if (sql.includes('FROM dark_ritual_events ORDER BY sequence_id')) {
      return { rows: [...rows].sort((a, b) => a.sequence_id - b.sequence_id), rowCount: rows.length };
    }
    if (sql.includes('INSERT INTO dark_ritual_events')) {
      const [id, stream_id, version, type, occurred_at, encrypted_event] = values;
      if (rows.some(row => row.stream_id === stream_id && row.version === version)) {
        const error = new Error('duplicate_stream_version'); error.code = '23505'; throw error;
      }
      rows.push({ sequence_id: ++sequence, id, stream_id, version, type, occurred_at, encrypted_event });
      return { rows: [], rowCount: 1 };
    }
    throw new Error('unexpected_test_query: ' + sql);
  };
  return { rows, calls, query };
}

const actor = { type: 'principal', id: 'prn_test' };
const clock = () => new Date('2026-12-06T12:00:00.000Z');

test('PostgreSQL event store appends encrypted events and enforces expected stream versions', async () => {
  const db = fakeDatabase();
  const store = createPostgresEventStore({
    transaction: operation => operation(db.query),
    encryptionKey: Buffer.alloc(32, 21),
    clock
  });
  const first = await store.append({
    streamId: 'task:one', expectedVersion: 0, type: 'task.created',
    actor, payload: { privateBrief: 'do not store in plaintext' }
  });
  assert.equal(first.version, 1);
  assert.equal(first.at, clock().toISOString());
  assert.equal(db.rows[0].encrypted_event.includes('do not store in plaintext'), false);
  assert.equal(await store.streamVersion('task:one'), 1);
  await assert.rejects(store.append({
    streamId: 'task:one', expectedVersion: 0, type: 'task.updated',
    actor, payload: { state: 'wrong version' }
  }), /event_stream_version_conflict/);
});

test('PostgreSQL event store transacts state changes and evaluates guards over frozen snapshots', async () => {
  const db = fakeDatabase();
  const store = createPostgresEventStore({
    transaction: operation => operation(db.query),
    encryptionKey: Buffer.alloc(32, 22),
    clock
  });
  await store.append({
    streamId: 'workspace:one', expectedVersion: 0, type: 'workspace.created',
    actor, payload: { name: 'one' }
  });
  const value = await store.transact({
    streamId: 'workspace:one', type: 'workspace.updated', actor,
    guardStreams: ['workspace:one'],
    guard(snapshot) {
      assert.ok(Object.isFrozen(snapshot));
      assert.equal(snapshot['workspace:one'].length, 1);
      return snapshot['workspace:one'][0].payload.name === 'one';
    },
    decide(events) {
      assert.equal(events.length, 1);
      return { append: true, payload: { name: 'two' }, value: { updated: true } };
    }
  });
  assert.deepEqual(value, { updated: true });
  assert.equal(await store.streamVersion('workspace:one'), 2);
  assert.equal((await store.read({ streamId: 'workspace:one' })).length, 2);
  assert.equal((await store.read({ guard: snapshot => snapshot['workspace:one'].length === 2, guardStreams: ['workspace:one'] })).length, 2);
});

test('PostgreSQL event store rejects denied guards and invalid asynchronous transaction plans', async () => {
  const db = fakeDatabase();
  const store = createPostgresEventStore({
    transaction: operation => operation(db.query),
    encryptionKey: Buffer.alloc(32, 23),
    clock
  });
  await store.append({ streamId: 's1', expectedVersion: 0, type: 'stream.created', actor, payload: { ok: true } });
  await assert.rejects(store.append({
    streamId: 's2', expectedVersion: 0, type: 'stream.created', actor, payload: { ok: true },
    guardStreams: ['s1'], guard: () => false
  }), /event_guard_denied/);
  await assert.rejects(store.transact({
    streamId: 's1', type: 'stream.updated', actor, decide: async () => ({ append: true, payload: {} })
  }), /invalid_event_transaction_plan/);
  assert.equal(await store.streamVersion('s2'), 0);
});

test('PostgreSQL event store fails closed on ciphertext tampering', async () => {
  const db = fakeDatabase();
  const store = createPostgresEventStore({
    transaction: operation => operation(db.query),
    encryptionKey: Buffer.alloc(32, 24),
    clock
  });
  await store.append({ streamId: 's1', expectedVersion: 0, type: 'stream.created', actor, payload: { secret: 'private' } });
  const parts = db.rows[0].encrypted_event.split('.');
  parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1);
  db.rows[0].encrypted_event = parts.join('.');
  await assert.rejects(store.read({ streamId: 's1' }), /event_record_decryption_failed/);
});

test('node-postgres transaction helper commits, rolls back and always releases its client', async () => {
  const statements = [];
  let released = 0;
  const pool = {
    async connect() {
      return {
        async query(sql) { statements.push(sql); return { rows: [] }; },
        release() { released += 1; }
      };
    }
  };
  const transaction = createNodePostgresTransaction(pool);
  assert.equal(await transaction(async query => { await query('SELECT 1'); return 7; }), 7);
  assert.deepEqual(statements.slice(0, 3), ['BEGIN ISOLATION LEVEL READ COMMITTED', 'SELECT 1', 'COMMIT']);
  await assert.rejects(transaction(async () => { throw new Error('abort'); }), /abort/);
  assert.equal(statements.at(-1), 'ROLLBACK');
  assert.equal(released, 2);
  assert.throws(() => createNodePostgresTransaction({}), /invalid_postgres_pool/);
});


test('disposal waits for in-flight PostgreSQL event-store operations and rejects later calls', async () => {
  let releaseQuery;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const blocked = new Promise(resolve => { releaseQuery = resolve; });
  const suppliedKey = Buffer.alloc(32, 31);
  const store = createPostgresEventStore({
    transaction: operation => operation(async sql => {
      if (sql.includes('ORDER BY sequence_id ASC')) {
        markStarted();
        await blocked;
      }
      return { rows: [] };
    }),
    encryptionKey: suppliedKey,
    clock
  });

  const pendingRead = store.read();
  await started;
  let disposed = false;
  const disposing = store.dispose().then(() => { disposed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(disposed, false);
  releaseQuery();
  assert.deepEqual(await pendingRead, []);
  await disposing;
  assert.equal(disposed, true);
  assert.deepEqual(suppliedKey, Buffer.alloc(32, 31));
  await assert.rejects(store.read(), /postgres_event_store_disposed/);
  await assert.rejects(store.streamVersion('stream:one'), /postgres_event_store_disposed/);
});
