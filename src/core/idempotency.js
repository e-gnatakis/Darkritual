import { createHash } from 'node:crypto';

function stableSerialize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableSerialize).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(key => JSON.stringify(key) + ':' + stableSerialize(value[key])).join(',') + '}';
}

export function createIdempotencyMetadata(principalId, key, command, request) {
  if (typeof principalId !== 'string' || principalId.trim().length < 3 ||
      typeof key !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(key) ||
      typeof command !== 'string' || !/^[a-z][a-z0-9_.-]{1,63}$/.test(command)) {
    throw new Error('invalid_idempotency_metadata');
  }
  const requestHash = createHash('sha256').update(stableSerialize(request)).digest('hex');
  return { principalId, key, command, requestHash };
}

/**
 * Find an earlier command result. Reusing a key for another command or payload
 * is a hard conflict; it never silently creates a second economic action.
 */
export function findIdempotentEvent(events, metadata) {
  const existing = events.find(event =>
    event.payload?.idempotency?.principalId === metadata.principalId &&
    event.payload?.idempotency?.key === metadata.key
  );
  if (!existing) return null;
  const prior = existing.payload.idempotency;
  if (prior.command !== metadata.command || prior.requestHash !== metadata.requestHash) {
    throw new Error('idempotency_conflict');
  }
  return existing;
}
