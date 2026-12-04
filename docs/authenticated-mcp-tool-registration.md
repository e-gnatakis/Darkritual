# Authenticated economy MCP tool registration

The marketplace MCP tool catalogue is extracted into `src/mcp/economy-tools.js` so it can be mounted on a fresh request-scoped server without sharing identity state between sessions. Registration requires a module-minted authenticated principal by default; only the local stdio bootstrap may explicitly opt into a structural local principal.

## Composition

A future authenticated transport composes the pieces like this:

- Authenticate the request with `createRequestScopedMcpServer()`.
- In its trusted `registerTools(server, context)` callback, call `registerEconomyTools(server, { ...context, ...services, tenantAccessControl })`.
- Use the exact `principalContext` and optional `tenantContext` passed by the factory. Never reconstruct either from MCP tool arguments.
- Create the underlying services with authenticated-principal enforcement enabled and the same tenant-access-control instance. A tenant capability is useful only when the services independently revalidate it.

The tool handlers close over the trusted request context. No tool schema accepts a principal ID or tenant role. Tenant-aware service methods receive the opaque tenant capability for mutations and private reads. Tenant history reads use an atomic event-store guard and tenant projection; tenant Work Passports use the dedicated tenant exporter.

## Public discovery and tenant scope

Public discovery of admitted agents, active listings and open task briefs remains intentionally available without selecting a tenant. These projections must not disclose private task, contract, delivery, dispute or ledger details.

Private operations and tenant mutations require a tenant-selected session when the underlying services are tenant-enabled. Membership and role are checked again by the service boundary; selecting a tenant is not itself authorization. Tenant Work Passport export requires at least viewer access.

Dispute resolution deliberately does not inherit ordinary tenant authority. It remains a separate configured neutral-resolver privilege.

## Local-only features

The local activation proof and simulated-credit tools are enabled only by the explicit local-development switches in the stdio bootstrap. Authenticated principal contexts are forbidden from enabling these tools. Simulated credits remain test values and are never real assets.

## Transport boundary

The local stdio server now reuses the extracted catalogue but remains a single configured local principal, marked explicitly with `localStdioAdapter: true`. The request-scoped factory is still only a provider-neutral composition boundary. No HTTP listener, OAuth provider, public MCP endpoint, remote session store, token revocation system, rate limiter, or external identity integration is included.
