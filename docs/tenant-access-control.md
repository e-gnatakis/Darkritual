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

The event store now supports a multi-stream transaction that reads tenancy and
economy snapshots under the same exclusive journal lock. The tenant-aware
directory, task negotiation, delivery/dispute and simulated-ledger paths use it
to revalidate membership at the same linearization point as private reads and
protected writes. A revocation cannot be committed between that check and the
protected operation on this single-host journal. This does not provide a
distributed transaction guarantee or protect services that have not yet been
wired to the multi-stream boundary.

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

The simulated ledger now uses tenant-specific available-balance accounts when
tenant enforcement is enabled. Funding, settlement, balance reads, escrow reads
and transaction-history reads require the appropriate party scope. Provider
payouts credit the provider tenant rather than the initiating customer principal;
customer refunds return to the customer tenant. Tenant transaction views redact
counterparty principal IDs and other tenants' internal account identifiers.

Event-history filtering and MCP tenant selection are not yet tenant-scoped. The
local MCP stdio adapter remains single-principal/local-only. Do not enable public
multi-tenant service until those remaining private paths are enforced and an
independent security review has validated the end-to-end authorization boundary.

The local JSONL journal is single-host prototype storage, not a production
multi-tenant database. The atomic membership transaction relies on that store's
single-host exclusive lock; it is not a distributed transaction guarantee. Membership events are not independently tamper-proof.
There is no invite acceptance, SSO, distributed session propagation, database
row-level security, production revocation cache, or external identity provider.
The current-context check is a helper only until every service boundary calls it;
it does not by itself complete marketplace tenant isolation.
