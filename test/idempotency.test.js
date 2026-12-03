// DARK RITUAL TEST MODULE: Adversarial tests for canonical serialization, malformed values, accessors, cycles and replay conflicts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createIdempotencyMetadata, findIdempotentEvent } from '../src/core/idempotency.js';

test('canonical hashing is independent of object key insertion order', () => {
  const first = createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', { b: 2, a: 1 });
  const second = createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', { a: 1, b: 2 });
  assert.equal(first.requestHash, second.requestHash);
});

test('rejects undefined and non-finite numeric values instead of hashing ambiguous JSON', () => {
  for (const request of [{ value: undefined }, { value: NaN }, { value: Infinity }, { value: -Infinity }]) {
    assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', request), /invalid_idempotency_request/);
  }
});

test('rejects BigInt, functions, symbols and unsupported primitive values', () => {
  for (const request of [{ value: 1n }, { value() {} }, { value: Symbol('x') }]) {
    assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', request), /invalid_idempotency_request/);
  }
});

test('rejects accessor properties without invoking their getter', () => {
  let invoked = false;
  const request = {};
  Object.defineProperty(request, 'secret', {
    enumerable: true,
    get() { invoked = true; return 'value'; }
  });
  assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', request), /invalid_idempotency_request/);
  assert.equal(invoked, false);
});

test('rejects symbol keys, custom prototypes and prototype-pollution keys', () => {
  const symbolKeyed = { safe: true, [Symbol('hidden')]: 'value' };
  const customPrototype = Object.assign(Object.create({ inherited: true }), { own: true });
  const dangerousKey = JSON.parse('{"__proto__":{"polluted":true}}');
  for (const request of [symbolKeyed, customPrototype, dangerousKey, { constructor: 'unexpected' }, { prototype: 'unexpected' }]) {
    assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', request), /invalid_idempotency_request/);
  }
});

test('rejects cyclic and sparse arrays without crashing the process', () => {
  const cyclic = {};
  cyclic.self = cyclic;
  const sparse = [];
  sparse[1] = 'gap';
  for (const request of [cyclic, { sparse }]) {
    assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', request), /invalid_idempotency_request/);
  }
});

test('rejects arrays with custom properties and non-plain built-in objects', () => {
  const decorated = ['value'];
  decorated.extra = true;
  for (const request of [{ list: decorated }, { date: new Date() }, { map: new Map() }]) {
    assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', request), /invalid_idempotency_request/);
  }
});

test('rejects hostile proxies without leaking proxy trap exceptions', () => {
  const hostile = new Proxy({}, { ownKeys() { throw new Error('proxy trap'); } });
  assert.throws(() => createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', hostile), /invalid_idempotency_request/);
});

test('treats a reused idempotency key with a different canonical payload as a conflict', () => {
  const metadata = createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', { title: 'alpha' });
  const events = [{ payload: { idempotency: metadata } }];
  const different = createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', { title: 'beta' });
  assert.throws(() => findIdempotentEvent(events, different), /idempotency_conflict/);
});

test('rejects malformed event collections and metadata before lookup', () => {
  const metadata = createIdempotencyMetadata('principal-1', 'request-key-0001', 'task.create', {});
  assert.throws(() => findIdempotentEvent({}, metadata), /invalid_idempotency_lookup/);
  assert.throws(() => findIdempotentEvent([], null), /invalid_idempotency_lookup/);
});
