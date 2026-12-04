# Authenticated principal context boundary

**Status:** Adapter-neutral local security primitive. No OAuth/OIDC provider, HTTP API, session store or production authentication service is configured by this change.

## Purpose

The principal-context authenticator converts a bearer credential into an opaque, short-lived principal context only after a provider-specific verifier has cryptographically verified it.

The module:
- accepts an Authorization bearer header, not a principal ID from request JSON;
- delegates cryptographic signature verification to an injected credential verifier;
- independently checks the exact issuer, audience, subject, issued-at, expiry, optional not-before and maximum token lifetime;
- derives a stable opaque principal ID from issuer plus subject using SHA-256, without returning the raw subject;
- brands the resulting frozen context in a module-private WeakSet, so a caller cannot recreate a trusted context by copying JSON fields;
- checks context expiry at each explicit validation call;
- rejects malformed claims, accessor-backed claim objects and verifier failures;
- propagates an optional `AbortSignal` to the verifier and stops awaiting promptly when the request is cancelled. Provider adapters should pass the signal into their HTTP/key-resolution operations when supported.

## Required contract for the credential verifier

The injected `verifyCredential(token, { signal })` callback must perform all provider-specific security checks before returning claims. It should honor the optional abort signal for network and key-resolution work:
1. Verify the cryptographic signature using an explicit algorithm allowlist; never accept `none` or algorithm confusion.
2. Resolve keys only from the configured issuer's trusted key set; handle key rotation and retired/compromised keys.
3. Validate issuer, audience, token type and provider-required claims.
4. Enforce expiry, not-before, and any provider-specific nonce/session requirements.
5. Check credential/session revocation where the provider supports it.
6. Return verified claims, not claims decoded from an unverified token.

The helper independently checks configured issuer and audience plus standard time bounds, but it is not a JWT parser or signature verifier. Do not write a custom JWT verifier to bypass a mature provider SDK.

## Integration rule

A trusted HTTP/MCP adapter must extract the Authorization header and call `authenticateAuthorizationHeader`. It must pass the returned object to application services. It must never accept `principalId`, `ownerId`, `tenantId` or a principal-shaped object from an untrusted request body as authentication.

Call `assertAuthenticatedPrincipalContext(context)` at service boundaries that require this stronger context. For tenant-scoped MCP operations, use [the MCP tenant context boundary](mcp-tenant-context.md): the request's tenant ID is only a selection hint, and the resolver mints a capability only after checking current membership.

The existing local stdio MCP prototype still uses a configured local principal ID and does not use this module or the tenant resolver; that mode is local-only and is not remote authentication.

## Not yet provided

- No identity provider selected or connected.
- No OAuth/OIDC discovery, login, callback, browser session, cookie or CSRF handling.
- No authenticated request-scoped identity in the MCP stdio adapter or a remote MCP transport.
- No refresh-token/session rotation or revocation database.
- No database row-level security or cross-tenant integration in a production persistence layer.
- No rate limiting, abuse detection or production audit pipeline.
- The tenant resolver is a tested adapter building block, not a production remote integration.

Provider selection and the production API/session design remain explicit architecture decisions. This module must not be presented as production authentication until a real verifier and transport integration are independently tested.
