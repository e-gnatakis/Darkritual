import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inspectJsonlLock,
  jsonlLockPath,
  recoverJsonlLock
} from '../src/core/jsonl-lock-recovery.js';

async function fixture(t, metadata = null) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-lock-recovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const journalPath = join(directory, 'events.jsonl');
  const lockPath = jsonlLockPath(journalPath);
  await writeFile(journalPath, '{"event":"preserve-me"}\n');
  if (metadata !== null) await writeFile(lockPath, typeof metadata === 'string' ? metadata : JSON.stringify(metadata), { mode: 0o600 });
  return { journalPath, lockPath };
}

function staleMetadata(now = Date.now()) {
  return {
    version: 1,
    pid: 987654321,
    host: 'test-host',
    createdAtMs: now - 10 * 60 * 1000,
    token: '12345678-1234-4234-8234-123456789abc'
  };
}

test('recovery requires explicit confirmation and never edits the journal', async t => {
  const now = Date.now();
  const f = await fixture(t, staleMetadata(now));
  await assert.rejects(recoverJsonlLock({
    journalPath: f.journalPath, host: 'test-host', now,
    isProcessAlive: () => false
  }), /explicit_confirmation_required/);
  await access(f.lockPath);
  assert.equal(await readFile(f.journalPath, 'utf8'), '{"event":"preserve-me"}\n');
});

test('legacy, malformed and foreign-host lock files fail closed', async t => {
  const legacy = await fixture(t, 'stale lock marker');
  await assert.rejects(inspectJsonlLock({
    journalPath: legacy.journalPath, host: 'test-host', now: Date.now() + 600_000,
    isProcessAlive: () => false
  }), /event_store_lock_metadata_invalid/);

  const foreign = await fixture(t, staleMetadata());
  await assert.rejects(inspectJsonlLock({
    journalPath: foreign.journalPath, host: 'other-host', now: Date.now() + 600_000,
    isProcessAlive: () => false
  }), /event_store_lock_owned_by_another_host/);
});

test('recent or live-owner locks cannot be recovered', async t => {
  const now = Date.now();
  const recent = await fixture(t, { ...staleMetadata(now), createdAtMs: now });
  await assert.rejects(inspectJsonlLock({
    journalPath: recent.journalPath, host: 'test-host', now,
    isProcessAlive: () => false
  }), /event_store_lock_not_stale/);

  const live = await fixture(t, staleMetadata(now));
  await assert.rejects(inspectJsonlLock({
    journalPath: live.journalPath, host: 'test-host', now: now + 600_000,
    isProcessAlive: () => true
  }), /event_store_lock_owner_alive/);
});

test('confirmed recovery removes only a demonstrably stale local lock', async t => {
  const now = Date.now();
  const f = await fixture(t, staleMetadata(now));
  const result = await recoverJsonlLock({
    journalPath: f.journalPath,
    host: 'test-host',
    now: now + 600_000,
    isProcessAlive: () => false,
    confirm: true
  });
  assert.equal(result.recovered, true);
  assert.equal(result.ownerPid, 987654321);
  await assert.rejects(access(f.lockPath), { code: 'ENOENT' });
  assert.equal(await readFile(f.journalPath, 'utf8'), '{"event":"preserve-me"}\n');
});
