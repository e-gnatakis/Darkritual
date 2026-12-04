// DARK RITUAL TEST MODULE: Atomic authorization guards for journal mutations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-event-guard-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
}

const actor = { type: 'principal', id: 'principal-1' };
const append = (streamId, expectedVersion, type, payload) => ({
  streamId, expectedVersion, type, actor, payload
});

test('append evaluates a synchronous guard against the current locked authorization snapshot', async t => {
  const store = await fixture(t);
  await store.append(append('tenancy:global', 0, 'tenant.created', {
    tenantId: 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', memberPrincipalId: 'principal-1', status: 'active'
  }));
  let observed;
  await store.append({
    ...append('economy:global', 0, 'ledger.simulated_credit', { amount: 10 }),
    guardStreams: ['tenancy:global'],
    guard: snapshot => {
      observed = snapshot;
      assert.equal(snapshot['tenancy:global'].length, 1);
      assert.equal(snapshot['tenancy:global'][0].type, 'tenant.created');
      assert.equal(Object.hasOwn(snapshot, 'economy:global'), false);
    }
  });
  assert.equal(observed['tenancy:global'][0].payload.memberPrincipalId, 'principal-1');
  assert.equal(await store.streamVersion('economy:global'), 1);
});

test('append rejects when the locked authorization guard denies the mutation', async t => {
  const store = await fixture(t);
  await assert.rejects(store.append({
    ...append('economy:global', 0, 'ledger.simulated_credit', { amount: 10 }),
    guardStreams: ['tenancy:global'],
    guard: () => { throw new Error('tenant_access_denied'); }
  }), /tenant_access_denied/);
  assert.equal(await store.streamVersion('economy:global'), 0);
});

test('transact evaluates its guard before deciding and appending under the same lock', async t => {
  const store = await fixture(t);
  await store.append(append('tenancy:global', 0, 'tenant.created', { status: 'active' }));
  let guardRan = false;
  await store.transact({
    streamId: 'economy:global',
    type: 'ledger.simulated_credit',
    actor,
    guardStreams: ['tenancy:global'],
    guard: snapshot => {
      guardRan = true;
      assert.equal(snapshot['tenancy:global'][0].payload.status, 'active');
    },
    decide: events => ({ append: true, payload: { amount: 5 }, value: events.length })
  });
  assert.equal(guardRan, true);
  assert.equal(await store.streamVersion('economy:global'), 1);
});

test('guard configuration and asynchronous guards fail closed without appending', async t => {
  const store = await fixture(t);
  const base = append('economy:global', 0, 'ledger.simulated_credit', { amount: 10 });
  await assert.rejects(store.append({ ...base, guard: () => true }), /invalid_event_guard/);
  await assert.rejects(store.append({
    ...base, guardStreams: ['tenancy:global'], guard: async () => true
  }), /invalid_event_guard/);
  assert.equal(await store.streamVersion('economy:global'), 0);
});


test('read evaluates authorization against the same locked snapshot as returned data', async t => {
  const store = await fixture(t);
  await store.append(append('tenancy:global', 0, 'tenant.created', { status: 'active' }));
  await store.append(append('economy:global', 0, 'task.private', { secret: 'private-value' }));
  let observed = false;
  const events = await store.read({
    streamId: 'economy:global',
    guardStreams: ['tenancy:global'],
    guard: snapshot => {
      observed = true;
      assert.equal(snapshot['tenancy:global'][0].payload.status, 'active');
    }
  });
  assert.equal(observed, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.secret, 'private-value');
});

test('read denies access and returns no private events when authorization fails', async t => {
  const store = await fixture(t);
  await store.append(append('economy:global', 0, 'task.private', { secret: 'private-value' }));
  await assert.rejects(store.read({
    streamId: 'economy:global',
    guardStreams: ['tenancy:global'],
    guard: () => { throw new Error('tenant_access_denied'); }
  }), /tenant_access_denied/);
});

