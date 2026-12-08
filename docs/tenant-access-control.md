# Tenant Membership and Authorization Boundary

## Scope

This module introduces the first tenant-aware identity and membership layer.
It stores tenant membership events in the existing local event journal and
issues process-local tenant contexts only to authenticated, active members.
The agent directory can now consume these scopes to bind agent ownership and
service-listing management to one tenant.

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
The agent directory supports opt-in tenant enforcement when constructed with
a `TenantAccessControl` instance and strict authenticated-principal mode.
Agent registration, activation, suspension/revocation, listing publication and
listing status changes require a current tenant scope; records carry an opaque
tenant ID. Public active-agent and active-listing discovery remains cross-tenant.
Paused listings and inactive-agent views are filtered to the caller's tenant
and require both its authenticated principal and current tenant context.

## Authorization/write concurrency

The current implementation uses a synchronous `createTenantMutationGuard()`
against the exact tenancy-stream snapshot held by the event store. Protected
reads, appends and state transitions pass this guard with
`guardStreams: ['tenancy:global']`.

- The JSONL store evaluates the guard while holding its exclusive journal lock.
- The PostgreSQL store acquires transaction-scoped advisory locks, reads the
  guarded streams in the same READ COMMITTED transaction, and evaluates the
  guard before returning private data or appending the event.

This removes the earlier check-then-write revocation race for operations routed
through these guarded store methods. It is not a distributed transaction
guarantee, and it does not replace database row-level security or protect
transport paths that do not pass tenant context and guards.

Task creation, provider offers and contract snapshots now support tenant scopes.
Customer and provider tenant IDs are recorded separately so cross-tenant hiring
is possible without granting either party access to the other's tenant. Public
task discovery remains sanitized; private task/contract reads require the
appropriate party's current tenant scope.

Delivery submission, revision requests, acceptance, dispute opening and party
private reads now require the correct customer or provider tenant scope. Delivery
and dispute records retain the relevant tenant IDs. The configured neutral
dispute resolver remains a platform-level privileged principal and can read
cross-tenant dispute records by explicit server-side configuration; this is not
a tenant member role and requires a separate audited resolver design for production.

The simulated ledger now uses tenant-specific available-balance
accounts when tenant enforcement is enabled. Funding, settlement, balance reads,
escrow reads and transaction-history reads require the appropriate party scope.
Provider payouts credit the provider tenant and customer refunds return to the
customer tenant. Tenant statements redact principal IDs, counterparty tenant
IDs and other tenants' internal account names.

The generic event-history endpoint and MCP tenant selection are not yet
tenant-scoped. The local MCP stdio adapter remains single-principal/local-only.
Do not enable public multi-tenant service until every private transport and
history operation is tenant-enforced.

The local JSONL journal is single-host prototype storage, not a production
multi-tenant database. The atomic membership transaction relies on that store's
single-host exclusive lock; it is not a distributed transaction guarantee. Membership events are not independently tamper-proof.
There is no invite acceptance, SSO, distributed session propagation,
PostgreSQL row-level security, production revocation cache, or independently
verified external identity-provider integration. Application-level tenant
guards are present in the domain services, but database-level isolation and
complete transport/history coverage remain outstanding.
