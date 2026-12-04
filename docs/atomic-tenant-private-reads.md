# Atomic tenant authorization for private reads

The local JSONL event store now accepts the same synchronous guard contract for `read()` that is used by `append()` and `transact()`. It loads the journal once while holding the exclusive lock, evaluates the guard against that exact snapshot, and only then returns the requested stream projection.

## Service paths

Tenant capabilities are revalidated inside the read lock for:
- Private task, contract and offer views in task negotiation.
- Private delivery and dispute views.
- Tenant-owned agent and listing management reads, including internal listing lookup.
- Tenant-scoped simulated balance, escrow and transaction statement reads.
- Tenant Work Passport history exports.

Public discovery reads remain public and do not receive private tenant data. The configured neutral dispute resolver remains a separately privileged path.

## Verification

- Event-store tests prove the read guard receives the current snapshot and denies access without returning data.
- Service-level race tests revoke a member immediately before a private task snapshot and a tenant Work Passport history snapshot; both reads are denied.
- The same capability guard checks expiry, principal binding, tenant existence, active membership, role and membership version.

## Limitations

- The guarantee is linearized against membership changes within the existing local single-host journal lock. It is not a distributed database transaction.
- Public task and catalogue discovery remains intentionally public and is not converted into a tenant-private endpoint.
- Local stdio MCP remains a single-principal local adapter; this work does not add remote OAuth or authenticated multi-tenant MCP transport.
- CI does not replace independent penetration testing or an external security audit.