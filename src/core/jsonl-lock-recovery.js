/** DARK RITUAL MODULE
 * Explicit, fail-closed recovery for abandoned JSONL writer lock files.
 *
 * This module never edits or truncates the event journal. It only removes a
 * lock whose recorded local owner is demonstrably absent and whose age exceeds
 * the operator-selected safety window.
 */
import { constants } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { hostname } from 'node:os';

export function jsonlLockPath(journalPath) {
  if (typeof journalPath !== 'string' || !journalPath.trim()) {
    throw new TypeError('journal_path_required');
  }
  return join(dirname(journalPath), '.' + basename(journalPath) + '.lock');
}

function defaultIsProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    if (error?.code === 'EPERM') return true;
    throw new Error('event_store_lock_owner_check_failed');
  }
}

export async function inspectJsonlLock({
  journalPath,
  host = hostname(),
  now = Date.now(),
  minimumAgeMs = 5 * 60 * 1000,
  isProcessAlive = defaultIsProcessAlive
} = {}) {
  const lockPath = jsonlLockPath(journalPath);
  if (typeof host !== 'string' || !host.trim() ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(minimumAgeMs) ||
      minimumAgeMs < 60_000 || typeof isProcessAlive !== 'function') {
    throw new TypeError('invalid_event_store_lock_recovery_configuration');
  }

  let handle;
  let raw;
  let info;
  try {
    handle = await open(lockPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    info = await handle.stat();
    if (!info.isFile()) throw new Error('event_store_lock_not_regular_file');
    raw = await handle.readFile('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('event_store_lock_not_found');
    if (error?.code === 'ELOOP') throw new Error('event_store_lock_symlink_blocked');
    throw error;
  } finally {
    await handle?.close();
  }

  let metadata;
  try { metadata = JSON.parse(raw); } catch {
    throw new Error('event_store_lock_metadata_invalid');
  }
  if (!metadata || metadata.version !== 1 ||
      !Number.isSafeInteger(metadata.pid) || metadata.pid < 1 ||
      typeof metadata.host !== 'string' || !metadata.host ||
      !Number.isSafeInteger(metadata.createdAtMs) || metadata.createdAtMs < 0 ||
      typeof metadata.token !== 'string' || !/^[0-9a-f-]{36}$/.test(metadata.token)) {
    throw new Error('event_store_lock_metadata_invalid');
  }
  if (metadata.host !== host) throw new Error('event_store_lock_owned_by_another_host');

  const ageMs = now - metadata.createdAtMs;
  const fileAgeMs = now - info.mtimeMs;
  if (ageMs < minimumAgeMs || fileAgeMs < minimumAgeMs) {
    throw new Error('event_store_lock_not_stale');
  }
  if (isProcessAlive(metadata.pid)) throw new Error('event_store_lock_owner_alive');

  return Object.freeze({
    lockPath,
    journalPath,
    ownerPid: metadata.pid,
    ownerHost: metadata.host,
    createdAtMs: metadata.createdAtMs,
    ageMs,
    token: metadata.token
  });
}

export async function recoverJsonlLock(options = {}) {
  if (options.confirm !== true) throw new Error('explicit_confirmation_required');
  const inspection = await inspectJsonlLock(options);
  await unlink(inspection.lockPath);
  return Object.freeze({
    recovered: true,
    lockPath: inspection.lockPath,
    journalPath: inspection.journalPath,
    ownerPid: inspection.ownerPid,
    ownerHost: inspection.ownerHost,
    ageMs: inspection.ageMs
  });
}
