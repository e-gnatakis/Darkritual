# MCP tenant context boundary

**Status:** Implemented adapter-neutral resolver; not wired into the local stdio server or any remote transport.

## Why this exists

MCP tool arguments may include a tenant selector so a user or agent can choose among tenants it belongs to. That selector is untrusted input. It is not proof of identity, membership, role, or permission.

`resolveMcpTenantContext` in `src/mcp/tenant-context.js` accepts:
- a principal context minted by the configured authentication adapter;
- a requested tenant ID used only as a selection hint;
- the server-owned `TenantAccessControl` instance;
- an optional minimum role.

It then:
1. verifies that the principal context was minted by `principal-context.js` and is not expired;
2. validates the tenant ID format;
3. asks `TenantAccessControl` to mint a capability for that principal and tenant;
4. revalidates current membership and the requested role;
5. checks that the returned capability is module-minted and bound to the same principal and tenant;
6. returns only that opaque capability.

Missing membership, revoked membership, expired identity, malformed selectors, invalid roles and forged contexts fail closed.

## Transport integration contract

A future authenticated MCP transport must:
- authenticate each incoming request using a real provider verifier;
- create a request-scoped principal context from the verified credential;
- treat any tenant ID in tool arguments as a selector only;
- call `resolveMcpTenantContext` for every tenant-scoped operation;
- pass the resulting opaque tenant capability to service methods;
- never accept a principal-shaped object or pre-minted tenant capability from tool arguments;
- avoid caching capabilities across requests or membership changes;
- ensure write authorization and revocation are atomic at the persistence boundary before enabling concurrent remote mutation.

## Current limitation

The current `src/mcp/server.js` process is local stdio and uses a process-configured local principal. It has no authenticated request-scoped identity, OAuth/OIDC provider, remote transport or tenant selector. It is deliberately **not** wired to this resolver. Adding a `tenantId` parameter to that local server without a real authenticated principal would create a false security boundary, so it has not been done.

This helper is an adapter building block, not production authentication, not a remote MCP service, and not an independent security audit. Production use requires a selected identity provider, cryptographic verification adapter, remote transport, durable membership store, atomic authorization/write semantics, rate limits, monitoring and independent penetration testing.
