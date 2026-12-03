/** DARK RITUAL MODULE
 * Strict canonical JSON hashing and replay-key lookup. It detects duplicate commands but does not authorize the principal or validate business rules.
 */
import { createHash } from 'node:crypto';

const MAX_CANONICAL_DEPTH = 64;
const MAX_CANONICAL_NODES = 10_000;
const MAX_CANONICAL_BYTES = 1_048_576;
const MAX_ARRAY_LENGTH = 10_000;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const PRINCIPAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const COMMAND_PATTERN = /^[a-z][a-z0-9_.-]{1,63}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

/**
 * Canonicalize JSON-compatible data without invoking getters or accepting
 * JavaScript-only values. This makes idempotency hashes deterministic and
 * rejects ambiguous or hostile object shapes at the trust boundary.
 */
function stableSerialize(value) {
  const ancestors = new WeakSet();
  let visitedNodes = 0;

  function serialize(current, depth) {
    visitedNodes += 1;
    if (visitedNodes > MAX_CANONICAL_NODES || depth > MAX_CANONICAL_DEPTH) {
      throw new TypeError('canonical_request_limit_exceeded');
    }

    if (current === null) return 'null';
    if (typeof current === 'string' || typeof current === 'boolean') {
      return JSON.stringify(current);
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('non_finite_number');
      // JSON treats -0 and 0 as the same numeric value.
      return Object.is(current, -0) ? '0' : JSON.stringify(current);
    }
    if (typeof current !== 'object') throw new TypeError('unsupported_json_value');

    if (ancestors.has(current)) throw new TypeError('cyclic_json_value');
    ancestors.add(current);

    try {
      if (Array.isArray(current)) {
        if (Object.getPrototypeOf(current) !== Array.prototype ||
            current.length > MAX_ARRAY_LENGTH) {
          throw new TypeError('invalid_json_array');
        }
        const keys = Reflect.ownKeys(current);
        if (keys.length !== current.length + 1 ||
            keys.some(key => typeof key !== 'string' ||
              (key !== 'length' && !/^(0|[1-9][0-9]*)$/.test(key)))) {
          throw new TypeError('invalid_json_array_shape');
        }

        const values = [];
        for (let index = 0; index < current.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
          if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
            throw new TypeError('invalid_json_array_item');
          }
          values.push(serialize(descriptor.value, depth + 1));
        }
        return '[' + values.join(',') + ']';
      }

      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError('non_plain_json_object');
      }

      const keys = Reflect.ownKeys(current);
      if (keys.length > MAX_CANONICAL_NODES ||
          keys.some(key => typeof key !== 'string' || FORBIDDEN_OBJECT_KEYS.has(key))) {
        throw new TypeError('invalid_json_object_keys');
      }

      const serialized = [];
      for (const key of keys.sort()) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw new TypeError('invalid_json_object_property');
        }
        serialized.push(JSON.stringify(key) + ':' + serialize(descriptor.value, depth + 1));
      }
      return '{' + serialized.join(',') + '}';
    } finally {
      ancestors.delete(current);
    }
  }

  try {
    const serialized = serialize(value, 0);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_CANONICAL_BYTES) {
      throw new TypeError('canonical_request_too_large');
    }
    return serialized;
  } catch {
    // Normalize proxy traps and serialization failures to one stable API error.
    throw new Error('invalid_idempotency_request');
  }
}

/**
 * Build the metadata stored alongside a command event.
 *
 * The request hash covers canonical JSON data only. Callers must still validate
 * business rules and authorize the principal before executing the command.
 */
export function createIdempotencyMetadata(principalId, key, command, request) {
  if (typeof principalId !== 'string' || !PRINCIPAL_PATTERN.test(principalId) ||
      typeof key !== 'string' || !KEY_PATTERN.test(key) ||
      typeof command !== 'string' || !COMMAND_PATTERN.test(command)) {
    throw new Error('invalid_idempotency_metadata');
  }

  const requestHash = createHash('sha256')
    .update(stableSerialize(request), 'utf8')
    .digest('hex');

  return { principalId, key, command, requestHash };
}

/**
 * Find an earlier command result. Reusing a key for another command or payload
 * is a hard conflict; it never silently creates a second economic action.
 */
export function findIdempotentEvent(events, metadata) {
  if (!Array.isArray(events) || !metadata || typeof metadata !== 'object' ||
      Array.isArray(metadata) ||
      typeof metadata.principalId !== 'string' || !PRINCIPAL_PATTERN.test(metadata.principalId) ||
      typeof metadata.key !== 'string' || !KEY_PATTERN.test(metadata.key) ||
      typeof metadata.command !== 'string' || !COMMAND_PATTERN.test(metadata.command) ||
      typeof metadata.requestHash !== 'string' || !HASH_PATTERN.test(metadata.requestHash)) {
    throw new Error('invalid_idempotency_lookup');
  }

  const existing = events.find(event =>
    event?.payload?.idempotency?.principalId === metadata.principalId &&
    event.payload.idempotency.key === metadata.key
  );
  if (!existing) return null;

  const prior = existing.payload.idempotency;
  if (prior.command !== metadata.command || prior.requestHash !== metadata.requestHash) {
    throw new Error('idempotency_conflict');
  }
  return existing;
}
