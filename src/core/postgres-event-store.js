/**
 * DARK RITUAL MODULE
 * PostgreSQL-backed append-only event store.
 *
 * The host supplies a transaction callback that executes each operation in a
 * READ COMMITTED transaction protected by transaction-scoped stream locks.
 * Event bodies are AES-256-GCM encrypted before leaving the process.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

const TABLE = 'dark_ritual_events';

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function createKeyLifecycle(key, errorCode) {
  let disposed = false;
  let active = 0;
  let resolveDrained;
  let disposal;

  function run(operation) {
    if (disposed) return Promise.reject(new Error(errorCode));
    active += 1;
    return Promise.resolve().then(operation).finally(() => {
      active -= 1;
      if (disposed && active === 0) resolveDrained?.();
    });
  }

  function dispose() {
    if (!disposal) {
      disposed = true;
      disposal = (async () => {
        if (active > 0) {
          await new Promise(resolve => { resolveDrained = resolve; });
        }
        key.fill(0);
      })();
    }
    return disposal;
  }

  return Object.freeze({ run, dispose });
}

function evaluateGuard(guard, guardStreams, allEvents) {
  if (guard === undefined && guardStreams === undefined) return;
  if (typeof guard !== 'function' || !Array.isArray(guardStreams) ||
      guardStreams.length < 1 || guardStreams.length > 16 ||
      guardStreams.some(stream => typeof stream !== 'string' || !stream.trim() || stream.length > 160) ||
      new Set(guardStreams).size !== guardStreams.length) {
    throw new TypeError('invalid_event_guard');
  }
  const snapshot = Object.create(null);
  for (const streamId of guardStreams) {
    snapshot[streamId] = allEvents.filter(event => event.streamId === streamId)
      .map(event => structuredClone(event));
  }
  const result = guard(deepFreeze(snapshot));
  if (result && typeof result.then === 'function') throw new TypeError('invalid_event_guard');
  if (result === false) throw new Error('event_guard_denied');
}

function encryptEvent(record, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('dark-ritual:event:v1', 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url')].join('.');
}

function decryptEvent(envelope, metadata, key) {
  try {
    if (typeof envelope !== 'string') throw new Error('invalid_envelope');
    const [version, ivText, tagText, ciphertextText, extra] = envelope.split('.');
    if (version !== 'v1' || !ivText || !tagText || !ciphertextText || extra !== undefined) {
      throw new Error('invalid_envelope');
    }
    const iv = Buffer.from(ivText, 'base64url');
    const tag = Buffer.from(tagText, 'base64url');
    const ciphertext = Buffer.from(ciphertextText, 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length < 1) throw new Error('invalid_envelope');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from('dark-ritual:event:v1', 'utf8'));
    decipher.setAuthTag(tag);
    const record = JSON.parse(Buffer.concat([
      decipher.update(ciphertext), decipher.final()
    ]).toString('utf8'));
    if (!record || record.id !== metadata.id || record.streamId !== metadata.stream_id ||
        record.version !== Number(metadata.version) || record.type !== metadata.type ||
        record.at !== new Date(metadata.occurred_at).toISOString()) throw new Error('metadata_mismatch');
    return record;
  } catch {
    throw new Error('event_record_decryption_failed');
  }
}

function validateEventInput({ streamId, type, actor, payload }) {
  if (typeof streamId !== 'string' || !streamId.trim() || streamId.length > 160) {
    throw new TypeError('invalid_stream_id');
  }
  if (typeof type !== 'string' || !/^[a-z][a-z0-9_.-]{1,79}$/.test(type)) {
    throw new TypeError('invalid_event_type');
  }
  if (!actor || typeof actor !== 'object' || typeof actor.type !== 'string' || typeof actor.id !== 'string') {
    throw new TypeError('invalid_event_actor');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('invalid_event_payload');
  }
}

function mapRow(row, key) {
  return decryptEvent(row.encrypted_event, row, key);
}

function assertStreamContinuity(events) {
  const versions = new Map();
  for (const event of events) {
    const expected = (versions.get(event.streamId) ?? 0) + 1;
    if (event.version !== expected) throw new Error('postgres_event_stream_version_gap');
    versions.set(event.streamId, event.version);
  }
  return events;
}

async function lockStreams(query, streamIds) {
  for (const streamId of [...new Set(streamIds)].sort()) {
    await query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [streamId]);
  }
}

async function readStreams(query, streamIds, key) {
  if (!streamIds.length) return [];
  const result = await query(
    `SELECT id, stream_id, version, type, occurred_at, encrypted_event
     FROM ${TABLE} WHERE stream_id = ANY($1::text[]) ORDER BY sequence_id ASC`,
    [streamIds]
  );
  return assertStreamContinuity((result?.rows ?? []).map(row => mapRow(row, key)));
}

async function insertEvent(query, record, key) {
  await query(
    `INSERT INTO ${TABLE}
      (id, stream_id, version, type, occurred_at, encrypted_event)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [record.id, record.streamId, record.version, record.type, new Date(record.at), encryptEvent(record, key)]
  );
}

/**
 * transaction(operation) must acquire a dedicated client, BEGIN READ COMMITTED,
 * invoke operation(client.query.bind(client)), COMMIT on success and ROLLBACK
 * on error. Do not pass pool.query directly: multi-statement transactions must
 * use the same PostgreSQL connection. Every operation acquires all relevant
 * stream advisory locks in sorted order before reading. READ COMMITTED is
 * intentional: after waiting for a lock, the following read must receive a
 * fresh snapshot that includes the preceding writer's commit. SERIALIZABLE
 * would pin a snapshot at the lock statement and can turn a normal version
 * conflict into a raw unique-constraint error.
 */
export function createPostgresEventStore({ transaction, encryptionKey, clock = () => new Date() } = {}) {
  if (typeof transaction !== 'function' || !Buffer.isBuffer(encryptionKey) ||
      encryptionKey.length !== 32 || typeof clock !== 'function') {
    throw new TypeError('invalid_postgres_event_store_configuration');
  }
  const key = Buffer.from(encryptionKey);
  const lifecycle = createKeyLifecycle(key, 'postgres_event_store_disposed');

  const operations = {
    async append(input) {
      validateEventInput(input);
      const { streamId, expectedVersion, type, actor, correlationId, causationId, payload, guard, guardStreams } = input;
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
        throw new TypeError('invalid_expected_version');
      }
      return transaction(async query => {
        await lockStreams(query, [streamId, ...(guardStreams ?? [])]);
        const allEvents = await readStreams(query, [...new Set([streamId, ...(guardStreams ?? [])])], key);
        evaluateGuard(guard, guardStreams, allEvents);
        const actualVersion = allEvents.reduce((version, event) =>
          event.streamId === streamId && event.version > version ? event.version : version, 0);
        if (actualVersion !== expectedVersion) throw new Error('event_stream_version_conflict');
        const now = clock();
        if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('invalid_event_clock');
        const record = {
          id: randomUUID(), streamId, version: actualVersion + 1, type, schemaVersion: 1,
          at: now.toISOString(), actor: structuredClone(actor),
          correlationId: correlationId ?? null, causationId: causationId ?? null,
          payload: structuredClone(payload)
        };
        await insertEvent(query, record, key);
        return structuredClone(record);
      });
    },

    async transact(input = {}) {
      const { streamId, type, actor, correlationId, causationId, decide, guard, guardStreams } = input;
      validateEventInput({ streamId, type, actor, payload: {} });
      if (typeof decide !== 'function') throw new TypeError('invalid_event_transaction_decider');
      return transaction(async query => {
        await lockStreams(query, [streamId, ...(guardStreams ?? [])]);
        const allEvents = await readStreams(query, [...new Set([streamId, ...(guardStreams ?? [])])], key);
        evaluateGuard(guard, guardStreams, allEvents);
        const events = allEvents.filter(event => event.streamId === streamId)
          .map(event => structuredClone(event));
        const plan = decide(events);
        if (!plan || typeof plan !== 'object' || typeof plan.append !== 'boolean' ||
            Object.hasOwn(plan, 'then')) throw new TypeError('invalid_event_transaction_plan');
        const value = structuredClone(plan.value);
        if (!plan.append) return value;
        if (!plan.payload || typeof plan.payload !== 'object' || Array.isArray(plan.payload)) {
          throw new TypeError('invalid_event_payload');
        }
        const actualVersion = events.reduce((version, event) =>
          event.version > version ? event.version : version, 0);
        const now = clock();
        if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('invalid_event_clock');
        const record = {
          id: randomUUID(), streamId, version: actualVersion + 1, type, schemaVersion: 1,
          at: now.toISOString(), actor: structuredClone(actor),
          correlationId: correlationId ?? null, causationId: causationId ?? null,
          payload: structuredClone(plan.payload)
        };
        await insertEvent(query, record, key);
        return value;
      });
    },

    async read({ streamId, fromVersion = 1, guard, guardStreams } = {}) {
      if (!Number.isSafeInteger(fromVersion) || fromVersion < 1) throw new TypeError('invalid_from_version');
      if (streamId !== undefined && (typeof streamId !== 'string' || !streamId.trim())) {
        throw new TypeError('invalid_stream_id');
      }
      return transaction(async query => {
        const requested = streamId ? [streamId] : [];
        const guarded = guardStreams ?? [];
        await lockStreams(query, [...requested, ...guarded]);
        let allEvents;
        if (requested.length) {
          allEvents = await readStreams(query, [...new Set([...requested, ...guarded])], key);
        } else {
          const result = await query(
            `SELECT id, stream_id, version, type, occurred_at, encrypted_event
             FROM ${TABLE} ORDER BY sequence_id ASC`
          );
          allEvents = assertStreamContinuity((result?.rows ?? []).map(row => mapRow(row, key)));
        }
        evaluateGuard(guard, guardStreams, allEvents);
        return allEvents.filter(event =>
          (!streamId || event.streamId === streamId) && event.version >= fromVersion
        ).map(event => structuredClone(event));
      });
    },

    async streamVersion(streamId) {
      if (typeof streamId !== 'string' || !streamId.trim()) throw new TypeError('invalid_stream_id');
      return transaction(async query => {
        await lockStreams(query, [streamId]);
        const result = await query(
          `SELECT COUNT(*)::int AS count, COALESCE(MIN(version), 0)::int AS min_version,
                  COALESCE(MAX(version), 0)::int AS version
           FROM ${TABLE} WHERE stream_id = $1`,
          [streamId]
        );
        const count = Number(result?.rows?.[0]?.count ?? 0);
        const minVersion = Number(result?.rows?.[0]?.min_version ?? 0);
        const version = Number(result?.rows?.[0]?.version ?? 0);
        if (!Number.isSafeInteger(count) || count < 0 ||
            !Number.isSafeInteger(version) || version < 0 ||
            !Number.isSafeInteger(minVersion) || minVersion < 0) {
          throw new Error('invalid_event_stream_version');
        }
        if (count !== version || minVersion !== (count === 0 ? 0 : 1)) {
          throw new Error('postgres_event_stream_version_gap');
        }
        return version;
      });
    }
  };
  return Object.freeze({
    ...Object.fromEntries(Object.entries(operations).map(([name, operation]) => [
      name, (...args) => lifecycle.run(() => operation(...args))
    ])),
    dispose: lifecycle.dispose
  });
}

/** Build the transaction callback expected above from a node-postgres Pool. */
export function createNodePostgresTransaction(pool) {
  if (typeof pool?.connect !== 'function') throw new TypeError('invalid_postgres_pool');
  return async operation => {
    const client = await pool.connect();
    let began = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      began = true;
      const result = await operation(client.query.bind(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      if (began) await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  };
}
