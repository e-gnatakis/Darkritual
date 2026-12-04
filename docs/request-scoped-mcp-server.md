# Request-scoped MCP server composition

DARK RITUAL now has a provider-neutral composition boundary for creating one MCP protocol server per authenticated request/session.

## Request lifecycle

1. A future transport adapter extracts the Authorization header from the incoming request. It must not accept a principal ID or tenant role from request JSON.
2. The adapter calls `createRequestScopedMcpServer()` with the header, the configured `createPrincipalContextAuthenticator()`, and trusted synchronous tool-registration code.
3. The authenticator's injected credential verifier performs provider-specific cryptographic checks. The principal module independently checks issuer, audience and time claims and mints an opaque process-local context.
4. If a tenant selector is supplied, the factory resolves it through `resolveMcpTenantContext()`; the selector is only a lookup hint and current membership/role are checked before tool registration.
5. The factory constructs a fresh `McpServer` and passes trusted registration code a frozen context containing the verified principal and optional tenant capability.

## Isolation rules

- Call the factory separately for each authenticated MCP session. Never cache or share its returned server across principals.
- Never pass a request-body principal object to this factory. Unknown configuration fields, including `principalContext`, are rejected.
- Tool registration is synchronous so a partially registered server cannot escape while asynchronous registration continues.
- Tool handlers must close over only the context supplied by the factory. They must not read identity or tenant authority from tool arguments.
- Tenant-scoped service calls must pass the opaque tenant capability to existing service boundaries, which revalidate it and enforce current membership.
- Keep neutral dispute-resolution authority as a separate privileged path.

## Explicit non-goals

This is a composition boundary, not a transport or identity-provider integration. It does not open a socket, implement HTTP/SSE/Streamable HTTP, OAuth, token issuance, refresh, revocation lists, CSRF/CORS policy, rate limiting, or session storage. It must not be used to expose the local stdio adapter as a public endpoint. A concrete remote transport and provider-specific verifier require separate design, tests and security review.

The existing stdio bootstrap remains local-only and single-principal. No public remote MCP endpoint is introduced by this change.
