/** DARK RITUAL MODULE
 * Local append-only JSONL event persistence with exclusive file locking and stream versions. It is single-host prototype storage, not a distributed database or tamper-proof ledger.
 */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { hostname } from 'node:os';

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/**
 * Run a trusted, synchronous authorization guard against only the requested
 * streams from the journal snapshot already read under the exclusive lock.
 * Guard callbacks must be pure and must never perform I/O or re-enter the store.
 */
function evaluateGuard(guard, guardStreams, allEvents) {
  if (guard === undefined && guardStreams === undefined) return;
  if (typeof guard !== 'function' || !Array.isArray(guardStreams) ||
      guardStreams.length < 1 || guardStreams.length > 16 ||
      guardStreams.some(stream => typeof stream !== 'string' ||
        !stream.trim() || stream.length > 160) ||
      new Set(guardStreams).size !== guardStreams.length) {
    throw new TypeError('invalid_event_guard');
  }
  const snapshot = Object.create(null);
  for (const streamId of guardStreams) {
    snapshot[streamId] = allEvents
      .filter(event => event.streamId === streamId)
      .map(event => structuredClone(event));
  }
  const result = guard(deepFreeze(snapshot));
  if (result && typeof result.then === 'function') throw new TypeError('invalid_event_guard');
  if (result === false) throw new Error('event_guard_denied');
}

/**
 * Local append-only event store with per-stream optimistic versions.
 * All operations take a single-writer filesystem lock; this is not distributed
 * storage and a stale lock after process failure requires operator recovery.
 */
export class JsonlEventStore {
  #journalPath;
  #lockPath;
  #clock;
  #operationTail = Promise.resolve();

  constructor({ journalPath, clock = () => new Date() } = {}) {
    if (typeof journalPath !== 'string' || journalPath.trim() === '') throw new TypeError('journal_path_required');
    if (typeof clock !== 'function') throw new TypeError('invalid_clock');
    this.#journalPath = journalPath;
    this.#lockPath = join(dirname(journalPath), '.' + basename(journalPath) + '.lock');
    this.#clock = clock;
  }

  async #withLock(operation) {
    // Serialize this instance's own operations before acquiring the cross-process
    // exclusive lock. Concurrent HTTP reads from one workbench must queue rather
    // than fail with event_store_locked; a lock held by another process still fails closed.
    const previous = this.#operationTail;
    let release;
    this.#operationTail = new Promise(resolve => { release = resolve; });
    await previous;

    let lock;
    try {
      await mkdir(dirname(this.#journalPath), { recursive: true });
      try {
        lock = await open(this.#lockPath, 'wx', 0o600);
        await lock.chmod(0o600);
        await lock.writeFile(JSON.stringify({
          version: 1,
          pid: process.pid,
          host: hostname(),
          createdAtMs: Date.now(),
          token: randomUUID()
        }), 'utf8');
        await lock.sync();
      } catch (error) {
        if (error.code === 'EEXIST') throw new Error('event_store_locked');
        throw error;
      }
      return await operation();
    } finally {
      try {
        if (lock) {
          await lock.close();
          await unlink(this.#lockPath).catch(() => {});
        }
      } finally {
        release();
      }
    }
  }

  async #readUnlocked() {
    let source;
    let journal;
    try {
      // O_NOFOLLOW prevents a local symlink planted in the data directory from
      // redirecting journal reads into an unrelated file on supported platforms.
      journal = await open(this.#journalPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      if (!(await journal.stat()).isFile()) throw new Error('event_journal_not_regular_file');
      source = await journal.readFile('utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      if (error.code === 'ELOOP') throw new Error('event_journal_symlink_blocked');
      throw error;
    } finally {
      await journal?.close();
    }
    if (!source) return [];
    const lines = source.split('\n');
    if (!source.endsWith('\n')) {
      throw new Error('event_journal_unterminated_final_record_at_line_' + lines.length);
    }
    lines.pop();
    const events = [];
    const versions = new Map();
    for (let index = 0; index < lines.length; index += 1) {
      let event;
      try {
        event = JSON.parse(lines[index]);
      } catch {
        throw new Error('event_journal_corrupt_at_line_' + (index + 1));
      }
      if (!event || typeof event !== 'object' ||
          typeof event.id !== 'string' || typeof event.streamId !== 'string' ||
          typeof event.type !== 'string' || !Number.isSafeInteger(event.version) || event.version < 1) {
        throw new Error('event_journal_invalid_at_line_' + (index + 1));
      }
      const expected = (versions.get(event.streamId) ?? 0) + 1;
      if (event.version !== expected) throw new Error('event_journal_version_gap_at_line_' + (index + 1));
      versions.set(event.streamId, event.version);
      events.push(event);
    }
    return events;
  }

  async append({ streamId, expectedVersion, type, actor, correlationId, causationId, payload, guard, guardStreams }) {
    if (typeof streamId !== 'string' || !streamId.trim() || streamId.length > 160) throw new TypeError('invalid_stream_id');
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TypeError('invalid_expected_version');
    if (typeof type !== 'string' || !/^[a-z][a-z0-9_.-]{1,79}$/.test(type)) throw new TypeError('invalid_event_type');
    if (!actor || typeof actor !== 'object' || typeof actor.type !== 'string' || typeof actor.id !== 'string') {
      throw new TypeError('invalid_event_actor');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new TypeError('invalid_event_payload');

    return this.#withLock(async () => {
      const events = await this.#readUnlocked();
      evaluateGuard(guard, guardStreams, events);
      const actualVersion = events.reduce((version, item) => item.streamId === streamId ? item.version : version, 0);
      if (actualVersion !== expectedVersion) throw new Error('event_stream_version_conflict');
      const record = {
        id: randomUUID(), streamId, version: actualVersion + 1, type, schemaVersion: 1,
        at: this.#clock().toISOString(), actor: structuredClone(actor),
        correlationId: correlationId ?? null, causationId: causationId ?? null,
        payload: structuredClone(payload)
      };
      let handle;
      try {
        // Open without following a symlink and enforce private file permissions.
        handle = await open(this.#journalPath,
          constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600);
        if (!(await handle.stat()).isFile()) throw new Error('event_journal_not_regular_file');
        await handle.chmod(0o600);
        await handle.writeFile(JSON.stringify(record) + '\n', 'utf8');
        await handle.sync();
      } catch (error) {
        if (error.code === 'ELOOP') throw new Error('event_journal_symlink_blocked');
        throw error;
      } finally {
        await handle?.close();
      }
      return structuredClone(record);
    });
  }

  /**
   * Evaluate a synchronous state transition and append its event while holding
   * the same exclusive journal lock. This prevents read-check-append races for
   * invariants such as available-balance reservations.
   *
   * decide receives a detached snapshot of the selected stream and returns
   * { append: true, payload, value } or { append: false, value }. It must not
   * perform I/O or call back into this store.
   */
  async transact({ streamId, type, actor, correlationId, causationId, decide, guard, guardStreams } = {}) {
    if (typeof streamId !== 'string' || !streamId.trim() || streamId.length > 160) throw new TypeError('invalid_stream_id');
    if (typeof type !== 'string' || !/^[a-z][a-z0-9_.-]{1,79}$/.test(type)) throw new TypeError('invalid_event_type');
    if (!actor || typeof actor !== 'object' || typeof actor.type !== 'string' || typeof actor.id !== 'string') {
      throw new TypeError('invalid_event_actor');
    }
    if (typeof decide !== 'function') throw new TypeError('invalid_event_transaction_decider');

    return this.#withLock(async () => {
      const allEvents = await this.#readUnlocked();
      evaluateGuard(guard, guardStreams, allEvents);
      const events = allEvents
        .filter(item => item.streamId === streamId)
        .map(item => structuredClone(item));
      const plan = decide(events);
      if (!plan || typeof plan !== 'object' || typeof plan.append !== 'boolean' ||
          Object.hasOwn(plan, 'then')) {
        throw new TypeError('invalid_event_transaction_plan');
      }
      const value = structuredClone(plan.value);
      if (!plan.append) return value;
      if (!plan.payload || typeof plan.payload !== 'object' || Array.isArray(plan.payload)) {
        throw new TypeError('invalid_event_payload');
      }

      const actualVersion = events.reduce((version, item) => item.version > version ? item.version : version, 0);
      const record = {
        id: randomUUID(), streamId, version: actualVersion + 1, type, schemaVersion: 1,
        at: this.#clock().toISOString(), actor: structuredClone(actor),
        correlationId: correlationId ?? null, causationId: causationId ?? null,
        payload: structuredClone(plan.payload)
      };
      const serialized = JSON.stringify(record) + '\n';
      let handle;
      try {
        // Apply the same no-follow and restrictive-permission policy to transactions.
        handle = await open(this.#journalPath,
          constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600);
        if (!(await handle.stat()).isFile()) throw new Error('event_journal_not_regular_file');
        await handle.chmod(0o600);
        await handle.writeFile(serialized, 'utf8');
        await handle.sync();
      } catch (error) {
        if (error.code === 'ELOOP') throw new Error('event_journal_symlink_blocked');
        throw error;
      } finally {
        await handle?.close();
      }
      return value;
    });
  }

  async read({ streamId, fromVersion = 1, guard, guardStreams } = {}) {
    if (!Number.isSafeInteger(fromVersion) || fromVersion < 1) throw new TypeError('invalid_from_version');
    return this.#withLock(async () => {
      const events = await this.#readUnlocked();
      evaluateGuard(guard, guardStreams, events);
      return events
        .filter(item => (!streamId || item.streamId === streamId) && item.version >= fromVersion)
        .map(item => structuredClone(item));
    });
  }

  async streamVersion(streamId) {
    if (typeof streamId !== 'string' || !streamId.trim()) throw new TypeError('invalid_stream_id');
    return this.#withLock(async () => (await this.#readUnlocked())
      .reduce((version, item) => item.streamId === streamId ? item.version : version, 0));
  }
}
