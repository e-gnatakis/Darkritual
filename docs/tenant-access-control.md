# Tenant Membership and Authorization Boundary

## Scope

This module introduces the first tenant-aware identity and membership layer.
It stores tenant membership events in the existing local event journal and
issues short-lived, process-local tenant contexts only to authenticated,
active members.

## Roles

- `owner`: full tenant administration; may grant/revoke all roles.
- `admin`: may grant/revoke member and viewer roles; cannot grant/revoke
  owners or administrators.
- `member`: authenticated tenant participant; no membership administration.
- `viewer`: read-oriented tenant participant; no membership administration.

A tenant must always retain at least one active owner. Owner demotion requires
a future explicit ownership-transfer operation.

## Security invariants

- Tenant membership is resolved server-side from the event journal.
- Caller-supplied tenant IDs and role labels are not authorization evidence.
- Tenant contexts are WeakSet-branded, process-local capabilities; copying or
  reconstructing their visible fields does not recreate authorization.
- Every tenant context is bound to exactly one principal and one tenant.
- Role checks and tenant-scope checks fail closed.
- Membership grants/revocations evaluate authorization and append the event in one local event-store transaction, preventing stale-read races such as concurrent removal of the final owners.
- Strict mode requires a context minted by the principal authenticator.
- `assertCurrentTenantContext` rechecks membership, role and membership generation against the journal; services must await it on every private operation so revocation, regrant and role changes invalidate previously issued scopes immediately within this process.

## Important limits

This PR is a foundation, not complete tenant isolation for marketplace data.
The current agent, task, delivery and ledger records are not yet stamped with
tenant IDs, and their service queries do not yet enforce organization scope.
Existing principal-level ownership checks remain in place. The next integration
step must thread these tenant contexts through every service and enforce scope
on every private read and mutation before any multi-tenant deployment.

The local JSONL journal is single-host prototype storage, not a production
multi-tenant database. The atomic membership transaction relies on that store's
single-host exclusive lock; it is not a distributed transaction guarantee. Membership events are not independently tamper-proof.
There is no invite acceptance, SSO, distributed session propagation, database
row-level security, production revocation cache, or external identity provider.
The current-context check is a helper only until every service boundary calls it;
it does not by itself complete marketplace tenant isolation.
