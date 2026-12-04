// DARK RITUAL TEST MODULE: Adversarial tests for append-only journal integrity, stream versions, locking and transaction behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-events-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { store: new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') }), directory };
}

const makeEvent = (expectedVersion, payload = { amount: 10 }) => ({
  streamId: 'task:one', expectedVersion, type: 'task.created',
  actor: { type: 'principal', id: 'customer-1' }, payload
});


test('evaluates and appends a state transition under one journal lock', async t => {
  const { store } = await fixture(t);
  const first = await store.transact({
    streamId: 'task:one',
    type: 'task.reserved',
    actor: { type: 'principal', id: 'customer-1' },
    decide: events => ({
      append: true,
      payload: { amount: 10 },
      value: { status: 'reserved', previousEvents: events.length }
    })
  });
  assert.deepEqual(first, { status: 'reserved', previousEvents: 0 });
  assert.equal(await store.streamVersion('task:one'), 1);

  const repeated = await store.transact({
    streamId: 'task:one',
    type: 'task.reserved',
    actor: { type: 'principal', id: 'customer-1' },
    decide: events => ({
      append: false,
      value: { status: 'already_reserved', previousEvents: events.length }
    })
  });
  assert.deepEqual(repeated, { status: 'already_reserved', previousEvents: 1 });
  assert.equal(await store.streamVersion('task:one'), 1);
});

test('rejects asynchronous or malformed transaction decisions without appending', async t => {
  const { store } = await fixture(t);
  const base = {
    streamId: 'task:one',
    type: 'task.reserved',
    actor: { type: 'principal', id: 'customer-1' }
  };
  await assert.rejects(store.transact({
    ...base,
    decide: async () => ({ append: true, payload: { amount: 10 }, value: true })
  }), /invalid_event_transaction_plan/);
  assert.equal(await store.streamVersion('task:one'), 0);
});

test('appends ordered events and rebuilds stream version from journal', async t => {
  const { store } = await fixture(t);
  const first = await store.append(makeEvent(0));
  const second = await store.append({ ...makeEvent(1, { accepted: true }), type: 'task.accepted' });
  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.equal(await store.streamVersion('task:one'), 2);
  assert.deepEqual((await store.read({ streamId: 'task:one' })).map(item => item.type), ['task.created', 'task.accepted']);
});

test('rejects stale writes instead of silently overwriting state', async t => {
  const { store } = await fixture(t);
  await store.append(makeEvent(0));
  await assert.rejects(store.append(makeEvent(0)), /event_stream_version_conflict/);
});

test('rejects malformed journal history', async t => {
  const { store, directory } = await fixture(t);
  await store.append(makeEvent(0));
  const journal = await readFile(join(directory, 'events.jsonl'), 'utf8');
  await writeFile(join(directory, 'events.jsonl'), journal + '{broken json\n');
  await assert.rejects(store.read(), /event_journal_corrupt_at_line_2/);
});

test('rejects invalid event envelopes', async t => {
  const { store } = await fixture(t);
  await assert.rejects(store.append({ ...makeEvent(-1), expectedVersion: -1 }), /invalid_expected_version/);
  await assert.rejects(store.append({ ...makeEvent(0), actor: null }), /invalid_event_actor/);
});

test('refuses symlinked journal files instead of reading or writing through them', async t => {
  const { store, directory } = await fixture(t);
  const target = join(directory, 'outside.jsonl');
  const journal = join(directory, 'events.jsonl');
  await writeFile(target, 'private target content');
  await symlink(target, journal);

  await assert.rejects(store.read(), /event_journal_symlink_blocked/);
  await assert.rejects(store.append(makeEvent(0)), /event_journal_symlink_blocked/);
  assert.equal(await readFile(target, 'utf8'), 'private target content');
});

test('fails closed when a stale exclusive lock exists', async t => {
  const { store, directory } = await fixture(t);
  await writeFile(join(directory, '.events.jsonl.lock'), 'stale lock marker');
  await assert.rejects(store.read(), /event_store_locked/);
  await assert.rejects(store.append(makeEvent(0)), /event_store_locked/);
});



test('multi-stream transactions serialize tenant revocation against protected writes', async t => {
  const { store } = await fixture(t);
  await store.append({
    streamId: 'tenancy:global',
    expectedVersion: 0,
    type: 'tenant.member_granted',
    actor: { type: 'principal', id: 'tenant-owner' },
    payload: { tenantId: 'ten_' + 'a'.repeat(32), memberPrincipalId: 'member-1', role: 'member' }
  });

  // Race a membership revocation with an economy operation. The shared journal
  // lock must linearize them: the protected write may precede revocation, but
  // it must never be appended after the revocation has become durable.
  const revocation = store.transact({
    streamId: 'tenancy:global',
    type: 'tenant.member_revoked',
    actor: { type: 'principal', id: 'tenant-owner' },
    decide: events => ({
      append: true,
      payload: { tenantId: 'ten_' + 'a'.repeat(32), memberPrincipalId: 'member-1' },
      value: events.length
    })
  });
  const protectedWrite = store.transactWithStreams({
    streamId: 'economy:global',
    readStreamIds: ['tenancy:global'],
    type: 'task.created',
    actor: { type: 'principal', id: 'member-1' },
    decide: streams => {
      const currentMembership = streams['tenancy:global'].at(-1);
      if (currentMembership?.type === 'tenant.member_revoked') {
        throw new Error('tenant_access_denied');
      }
      return {
        append: true,
        payload: { tenantId: 'ten_' + 'a'.repeat(32), action: 'create_task' },
        value: 'created'
      };
    }
  });

  const results = await Promise.allSettled([revocation, protectedWrite]);
  const allEvents = await store.read();
  const revokeIndex = allEvents.findIndex(event => event.type === 'tenant.member_revoked');
  const writeIndex = allEvents.findIndex(event => event.type === 'task.created');
  assert.notEqual(revokeIndex, -1);
  if (writeIndex !== -1) assert.ok(writeIndex < revokeIndex);
  if (results[1].status === 'rejected') {
    assert.match(results[1].reason.message, /tenant_access_denied|event_store_locked/);
  }
});

test('multi-stream transaction validates its snapshot stream list', async t => {
  const { store } = await fixture(t);
  await assert.rejects(store.transactWithStreams({
    streamId: 'economy:global',
    readStreamIds: 'tenancy:global',
    type: 'task.created',
    actor: { type: 'principal', id: 'member-1' },
    decide: () => ({ append: false, value: null })
  }), /invalid_read_stream_ids/);
});
