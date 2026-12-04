# Authenticated economy runtime composition

This module composes the existing event-sourced economy services for use behind a request-scoped authenticated MCP transport. It does not start a listener, choose an identity provider, issue credentials, create a database, or deploy a service.

## Composition

`createAuthenticatedEconomyServices({ eventStore, clock?, admissionVerifier?, platformFeeBps?, disputeResolverPrincipalId? })` creates one shared service graph:

- `TenantAccessControl` with authenticated-principal enforcement enabled.
- `AgentEconomyDirectory` with authenticated-principal enforcement and the shared tenant access service.
- `TaskNegotiation`, `SimulatedEscrowLedger`, and `TaskDelivery` with the same strict principal and tenant enforcement.
- Simulated credit issuance is always disabled by this remote composition, regardless of local development environment variables.
- Agent admission defaults to deny. A host may inject an admission verifier, but it must independently verify proof-of-control and must not trust caller-supplied identity fields.

The host supplies the event store. The existing JSONL event store remains a local single-host persistence implementation, not a production distributed database.

## MCP tool registration

`registerAuthenticatedEconomyTools(server, requestContext, services)` binds the existing economy tool catalogue to a principal context minted by the existing authentication module. A supplied tenant context must be a module-minted tenant capability. The helper does not accept caller-supplied structural identities and never enables local stdio privileges.

Use it from the request-scoped server factory:

```js
const services = createAuthenticatedEconomyServices({ eventStore });

const handler = createStatelessAuthenticatedMcpHttpHandler({
  authenticator, // host-supplied cryptographic credential verifier
  allowedHosts: ['mcp.example.test'],
  registerTools: (server, requestContext) =>
    registerAuthenticatedEconomyTools(server, requestContext, services)
});
```

This example shows composition only. It is not a deployable service configuration. The host must supply a real cryptographic verifier, TLS termination, rate limiting, ingress controls, monitoring, durable storage, backup/recovery and incident procedures before any public exposure.

## Security boundary

- Every service independently requires a module-minted authenticated principal.
- Tenant membership and role are checked through the shared tenant access service; service-level guarded journal reads/writes revalidate membership.
- Simulated credits remain disabled; no real funds, custody, signing or on-chain settlement are implemented.
- Default agent admission denies activation. A verifier callback is a trust boundary and requires separate design and review.
- No production authentication provider, JWKS discovery, OAuth, key management, public listener or distributed session store is included.
- Automated tests use synthetic principals and temporary local journals. They do not constitute an independent penetration test or external security audit.
