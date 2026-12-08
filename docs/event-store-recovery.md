# JSONL event journal recovery procedure

**Scope:** local JSONL prototype journal only. This procedure never repairs or truncates financial or contractual history automatically.

## Lock file format and recovery

New lock files contain versioned metadata: process ID, host name, creation time and a random owner token. The lock is created exclusively and the metadata is synced before journal operations begin.

A crashed process can leave a stale lock. Recovery is deliberately fail-closed:

- The lock must contain valid version-1 metadata.
- The recorded host must match the machine performing recovery.
- Both metadata age and filesystem modification time must exceed five minutes.
- The recorded PID must be demonstrably absent. Permission errors are treated as a live owner.
- Legacy/empty/malformed locks and locks owned by another host are never automatically removed.

Stop all DARK RITUAL writers before recovery. Select the exact journal using `DARK_RITUAL_JOURNAL_PATH` or `DARK_RITUAL_DATA_DIR`.

First inspect without changing anything:

```sh
npm run recover:jsonl-lock
```

Review the reported PID, host, age and lock path. Only if the process is confirmed dead and the host is correct, explicitly remove the stale lock:

```sh
npm run recover:jsonl-lock -- --confirm
```

The command removes only the lock file. It does not open, rewrite, truncate or repair the journal. Inspect the journal and preserve a byte-for-byte backup before restarting writers.

For a legacy lock without metadata, stop all application processes, verify the host process table/service manager and open file handles manually, copy both the journal and lock file, and have an operator remove only the lock file after confirming no writer is alive. Do not infer staleness from age alone.

## Partial append and corruption

The JSONL writer appends a newline-terminated record and calls `fsync`. A process crash, filesystem failure or power loss can still leave an incomplete final record. The reader now detects an unterminated final line and fails closed. Malformed JSON, invalid event envelopes and stream-version gaps also fail closed.

There is intentionally no automatic tail truncation or silent replay. If the journal is corrupt or has an incomplete tail:

1. Stop all writers and preserve the original journal read-only.
2. Create and hash a byte-for-byte forensic copy before any manual work.
3. Identify the last complete newline-terminated record and verify its event envelope, stream version and any external backup.
4. Preserve any incomplete bytes separately; do not discard them.
5. Prefer restoring a known-good full backup. If no trusted backup exists, do not claim a recovered financial/contractual state.
6. Have an operator review a separately reconstructed copy and compare event counts, stream versions, balances and contract state before any deliberate cutover.

The application must remain stopped if the history cannot be reconstructed without ambiguity.

## Guarantees and limits

- Exclusive `wx` lock-file creation prevents two processes from owning the same journal lock simultaneously on a supported local filesystem.
- The lock is not a distributed lock and network filesystems may not provide the required semantics.
- `fsync` improves durability but cannot guarantee persistence against every storage controller, filesystem or power-loss behavior.
- Partial append detection and stale-lock recovery do not provide automatic journal repair.
- Disk-full and forced process-termination fault injection remain open verification work.
- The JSONL journal is not suitable for production multi-host financial or contractual history.
