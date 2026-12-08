/** DARK RITUAL MODULE
 * Operator-controlled stale JSONL lock recovery. Never modifies event history.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inspectJsonlLock, recoverJsonlLock } from '../src/core/jsonl-lock-recovery.js';

const journalPath = process.env.DARK_RITUAL_JOURNAL_PATH ??
  join(process.env.DARK_RITUAL_DATA_DIR ?? join(homedir(), '.dark-ritual'), 'events.jsonl');
const options = { journalPath };
const confirmed = process.argv.includes('--confirm');

try {
  const result = confirmed
    ? await recoverJsonlLock({ ...options, confirm: true })
    : await inspectJsonlLock(options);
  process.stdout.write(JSON.stringify({
    ...result,
    action: confirmed ? 'stale_lock_removed' : 'dry_run_only',
    nextStep: confirmed ? 'inspect_journal_before_restarting_writers' : 'rerun_with_--confirm_only_after_review'
  }) + '\n');
} catch (error) {
  const code = typeof error?.message === 'string' && /^[a-z0-9_]{1,96}$/.test(error.message)
    ? error.message
    : 'event_store_lock_recovery_failed';
  process.stderr.write(code + '\n');
  process.exitCode = 1;
}
