# Authenticated stateless MCP HTTP adapter

This adapter composes the existing request-scoped authenticated MCP server with the pinned v1 Streamable HTTP transport. It is a handler module only: it does not bind a socket, select an identity provider, deploy an endpoint, or add OAuth.

## Request lifecycle

1. The host application mounts `createStatelessAuthenticatedMcpHttpHandler()` on a Node.js HTTP route.
2. Only POST is accepted. The adapter extracts the Authorization header from the HTTP request; it never reads a principal ID from JSON-RPC parameters.
3. The existing `createRequestScopedMcpServer()` invokes the injected authenticator for this request and validates the verified issuer, audience and time claims.
4. A new `McpServer` is created and trusted tool registration receives the module-minted principal and optional tenant capability.
5. A new `StreamableHTTPServerTransport` is created in stateless JSON-response mode with DNS-rebinding protection enabled and explicit allowed hosts.
6. The transport handles exactly this HTTP request. The transport and server are closed after response completion or connection close. The next POST authenticates again and receives new instances.

## Security properties and boundaries

- No MCP session ID or server/transport instance is reused between HTTP requests. Client disconnects cancel pending authentication-to-registration work and cleanup remains safe if the disconnect races resource creation.
- Every tool-list and tool-call request must carry a valid bearer credential; expiry and verifier-side revocation are checked again by the injected verifier on every request.
- Tenant selection, if configured, is supplied through a trusted host callback only after bearer authentication succeeds, then resolved against current membership by the existing tenant-context resolver. Unauthenticated requests cannot trigger the selector callback. A tenant selector is not authority.
- The SDK transport enforces a 256 KiB maximum POST body and the MCP server caps tool argument traversal at 1,024 combined array elements/object members. These limits are deliberately above the current economy tool schemas' needs; increase only with a documented use case and matching resource controls.
- DNS-rebinding protection is mandatory and enforced at the Node HTTP handler boundary before authentication or MCP dispatch. `allowedHosts` is compared against the complete incoming `Host` header (including a non-default port), case-insensitively. Configure the exact host-header values the reverse proxy will pass through; wildcard and attacker-controlled host values are rejected. The loopback test binds first, then configures the exact ephemeral `127.0.0.1:<port>` value.
- The adapter does not implement CORS or preflight handling. It rejects every request carrying an `Origin` header unless that exact origin is explicitly allowlisted; this is an Origin validation check, not a CORS grant. A browser deployment must add a separately reviewed CORS/preflight layer and matching response headers. Non-browser clients without an `Origin` header need no origin entry.
- Authentication failures return a generic 401; tenant authorization failures return a generic 403; malformed tenant selectors return a generic 400; internal errors return a generic 500. Status mapping uses exact internal error identifiers rather than substring matching, and tenant-selector callback failures are normalized to an internal error so callback text cannot impersonate an authorization result. Credentials, claims and stack traces are not written to responses.
- If trusted tool registration throws or returns an asynchronous result, the request-scoped factory closes the partially initialized MCP server before failing. Rejected registration promises are observed so they do not become unhandled rejections.
- The host remains responsible for TLS, request rate limiting, reverse-proxy trust, network ingress policy, monitoring, and credential issuance/revocation. Do not expose this handler publicly until those controls and a security review exist.
- The adapter does not provide durable sessions, OAuth discovery/registration, token refresh, CSRF protection for cookie auth, distributed rate limiting, or a production database.
- Stateless mode means each POST is independent. Do not put mutable conversational state or per-client caches in the server instance. Persist only through separately authorized services with explicit tenant isolation.

## Verification scope

The HTTP tests use a local ephemeral loopback server and synthetic credentials. They exercise independent bearer authentication, per-request principal isolation including overlapping concurrent calls, no session ID, missing/invalid credential rejection, credential revocation between requests, method/configuration rejection, cancellation when a client disconnects during authentication, proof that unauthenticated requests cannot trigger tenant selection, forged Host and unapproved Origin rejection, successful tenant selection for a current member, and cross-tenant denial before tool registration. They are protocol/integration tests, not an external penetration test or deployment approval.

The synthetic test bearer strings intentionally satisfy the authenticator's minimum credential-length check; they are not usable credentials.
