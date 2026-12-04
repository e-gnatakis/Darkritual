# Service Authentication Boundary

## Purpose

The marketplace and simulated-ledger services now share one principal-context
resolver. This prevents a caller from inventing a plain object such as
`{ type: "principal", id: "another-user" }` when strict service mode is enabled.

## Service configuration

Set `requireAuthenticatedPrincipalContext: true` on every service instance
reachable from a remote transport:

- `AgentEconomyDirectory`
- `TaskNegotiation`
- `TaskDelivery`
- `SimulatedEscrowLedger`

The services then accept only contexts minted by
`createPrincipalContextAuthenticator` in the same process, and check expiry
again at every service call. A context cannot be recreated from request JSON.

The default remains `false` solely for the existing local prototype and tests.
It accepts the legacy structural principal shape and is **not safe for a
publicly reachable service**. A future remote API must set strict mode
explicitly and fail startup if its trusted verifier is unavailable.

## Important limits

- The authenticator still requires a provider-specific cryptographic verifier.
  The test verifier in the test suite is deliberately fake and must never be
  used outside tests.
- This is process-local context branding, not distributed session storage.
  Do not serialize a context across process boundaries; authenticate the
  credential again at each trusted process boundary.
- Tenant membership, organization roles, account/session revocation, rate
  limiting, CSRF/session cookies, and database row-level security remain
  separate work and are not implemented by this change.
- The local JSONL store and simulated credits remain prototype-only. This
  change does not authorize real funds, custody, settlement, or deployment.

## Security invariant

When strict mode is enabled, every principal-bearing service operation must
receive a live, module-minted context. Missing, forged, reconstructed, and
expired contexts fail closed before the operation reads or mutates service
state.
