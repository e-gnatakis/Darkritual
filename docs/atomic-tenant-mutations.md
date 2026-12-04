# Atomic tenant authorization at the event-store write boundary

DARK RITUAL's local JSONL event store now supports a synchronous authorization guard evaluated while its exclusive journal lock is held. The guard sees only explicitly selected streams from the exact journal snapshot that will be used for the mutation.

## Authorization guard contract

- Callers provide both a guard callback and a bounded, unique list of stream IDs.
- The store reads and validates the journal once under its existing exclusive lock.
- The store creates a detached, deeply frozen snapshot containing only the selected streams.
- The guard executes synchronously before append or transaction decision/commit.
- A thrown error, explicit false, malformed configuration, or returned thenable rejects the write.
- No network, external I/O, or store re-entry is permitted from a guard.
- Omitting both guard options preserves the legacy event-store API.

createTenantMutationGuard() accepts only a process-local capability minted by TenantAccessControl. It rechecks expiry, principal binding, tenant existence, active membership, role and membership version against the locked tenancy:global snapshot. A copied object or caller-supplied tenant ID/role cannot create a valid guard.

## Tenant-scoped write paths using the guard

- Agent registration, activation, suspension/revocation and listing publication/status changes.
- Task creation, offer submission/withdrawal/rejection, contract formation and task cancellation.
- Delivery submission, revision requests, acceptance and dispute opening.
- Simulated credit issuance, contract funding and simulated settlement.

Neutral platform dispute resolution remains a separate privileged operation; it is not represented as a tenant member action. Tenant membership grant/revocation already evaluates authorization and mutation in a single event-store transaction.

## Verification and limitations

- Unit tests cover append and transaction guard evaluation, restricted snapshots, malformed/async guards, and denial without a committed event.
- A service-level race test revokes membership immediately before a task append; the write is rejected and no task event is persisted.
- A capability test confirms an active membership snapshot passes and a revoked snapshot fails.
- GitHub Actions CI passed 152/152 tests, syntax checks and the production dependency audit (0 vulnerabilities) on the current PR head.
- This is atomic only within the existing local single-host journal lock. It is not a distributed database transaction, remote authentication transport, or proof of production readiness.
- Reads and idempotent early-return paths still rely on their service-boundary checks; this change's guarantee is about mutations that commit through the guarded event-store methods.
- The guard callback is trusted in-process code. It must remain pure and synchronous.

No deployment, merge, paid service, wallet access, real funds or Ritual transaction was used.