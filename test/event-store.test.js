// DARK RITUAL TEST MODULE: Adversarial tests for append-only journal integrity, stream versions, locking and transaction behavior.
import test from 'node:test';
import { spawn } from 'node:child_process';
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



test('queues concurrent operations on one store instance instead of rejecting its own lock contention', async t => {
  const { store } = await fixture(t);
  await store.append(makeEvent(0));
  const [firstRead, version, secondRead] = await Promise.all([
    store.read({ streamId: 'task:one' }),
    store.streamVersion('task:one'),
    store.read({ streamId: 'task:one' })
  ]);
  assert.equal(version, 1);
  assert.equal(firstRead.length, 1);
  assert.equal(secondRead.length, 1);
  assert.equal(firstRead[0].id, secondRead[0].id);
});


test('fails closed on an unterminated final journal record without truncating it', async t => {
  const { store, directory } = await fixture(t);
  await store.append(makeEvent(0));
  const journalPath = join(directory, 'events.jsonl');
  const validJournal = await readFile(journalPath, 'utf8');
  const damagedJournal = validJournal + '{"id":"partial-tail';
  await writeFile(journalPath, damagedJournal);
  await assert.rejects(store.read(), /event_journal_unterminated_final_record_at_line_2/);
  assert.equal(await readFile(journalPath, 'utf8'), damagedJournal);
});

test('exclusive JSONL lock prevents concurrent child processes from committing the same stream version', async t => {
  const { store, directory } = await fixture(t);
  const journalPath = join(directory, 'events.jsonl');
  const moduleUrl = new URL('../src/core/event-store.js', import.meta.url).href;
  const source = `
    import { JsonlEventStore } from ${JSON.stringify(moduleUrl)};
    const store = new JsonlEventStore({ journalPath: process.env.DARK_RITUAL_TEST_JOURNAL });
    try {
      await store.append({
        streamId: 'task:cross-process',
        expectedVersion: 0,
        type: 'task.created',
        actor: { type: 'principal', id: 'cross-process-writer' },
        payload: { writerPid: process.pid }
      });
      process.stdout.write('committed');
    } catch (error) {
      process.stdout.write(error.message);
      process.exitCode = 2;
    }
  `;

  const runWriter = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
      env: { ...process.env, DARK_RITUAL_TEST_JOURNAL: journalPath },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout, stderr }));
  });

  const results = await Promise.all([runWriter(), runWriter()]);
  assert.equal(results.filter(result => result.code === 0).length, 1, JSON.stringify(results));
  assert.equal(results.filter(result => result.code === 2).length, 1, JSON.stringify(results));
  assert.match(results.find(result => result.code === 2).stdout,
    /event_store_locked|event_stream_version_conflict/);
  assert.equal(await store.streamVersion('task:cross-process'), 1);
  assert.equal((await store.read({ streamId: 'task:cross-process' })).length, 1);
});
