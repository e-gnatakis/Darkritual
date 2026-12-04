# Authenticated MCP Tenant Context Resolver Implementation Plan

> **For agentic workers:** Implement task-by-task. Keep each change small, test-first, and independently verifiable.

**Goal:** Add a fail-closed adapter-neutral resolver that turns a tenant-selection hint into a fresh tenant capability only for a module-authenticated principal with current membership.

**Architecture:** The MCP transport remains local stdio and single-principal until a real authentication provider and request-scoped transport exist. A small adapter helper accepts the already-verified principal context and a requested tenant ID, verifies the principal's authenticity, asks TenantAccessControl to mint a capability, revalidates current membership, and returns the capability. The tenant ID is a selector only, never proof of authorization.

**Tech Stack:** Node.js ES modules, built-in node:test, existing principal-context and tenant-access-control modules.

**Spec:** docs/superpowers/specs/2026-12-03-security-hardening-design.md and docs/principal-authentication.md

## Global Constraints
- No paid services, new runtime dependencies, deployments, mainnet transactions or real credentials.
- No caller-supplied principal objects or tenant capabilities may be trusted.
- The resolver accepts only a principal context minted by principal-context.js and checks expiry.
- Tenant membership is revalidated on every resolution; stale or revoked membership fails closed.
- Do not wire tenant selection into the current local stdio process, which has no authenticated request-scoped identity.
- Do not describe this helper as a remote MCP server or production authentication.

## Review Focus
- Forged principal-shaped objects, including structurally identical copies, must be rejected.
- Expired authenticated contexts must be rejected before membership lookup.
- Missing, malformed, oversized or non-string tenant selectors must be rejected.
- Unknown, revoked or stale tenant membership must fail closed.
- A valid principal cannot use a selector to enter another principal's tenant.
- Tenant IDs and role labels are never accepted as a pre-minted capability.

---

### Task 1: Add authenticated tenant resolver with adversarial tests

**Files:**
- Create: `src/mcp/tenant-context.js`
- Create: `test/mcp-tenant-context.test.js`

**Interfaces:**
- Consumes: `createPrincipalContextAuthenticator`, `assertAuthenticatedPrincipalContext`, `TenantAccessControl`.
- Produces: `resolveMcpTenantContext({ principalContext, requestedTenantId, tenantAccessControl, minimumRole = 'member', clock }) -> Promise<TenantContext>`.
- `requestedTenantId` is a public selection hint only. The returned object must be minted by TenantAccessControl and current membership must be checked before return.

- [x] **Step 1: Write failing tests** for valid member resolution, forged principal rejection, expired context rejection, missing/malformed tenant selector rejection, cross-tenant selector rejection, and revocation after initial membership.
- [x] **Step 2: Verify RED** with GitHub Actions run 47389022449: `npm test` failed 139/140 because `src/mcp/tenant-context.js` did not exist; the failure was the expected missing-module failure.
- [x] **Step 3: Implement the resolver** with strict principal validation, bounded tenant ID validation, membership-backed capability minting, current-context revalidation, and principal binding.
- [x] **Step 4: Verify GREEN**: final full-suite run 47389237762 included all resolver tests and passed 146/146.
- [x] **Step 5: Run full suite and syntax checks**: run 47389237762 passed `npm test` (146/146), `npm run check`, and production dependency audit.
- [x] **Step 6: Commit** the resolver and its tests in the branch history.

### Task 2: Document the adapter boundary and remaining limitations

**Files:**
- Create: `docs/mcp-tenant-context.md`
- Modify: `docs/principal-authentication.md`

- [x] **Step 1: Document** that the tenant selector is not authorization and the resolver requires a verified request-scoped principal.
- [x] **Step 2: Document** that the current stdio server is intentionally not wired to this helper because it has only a process-configured local principal.
- [x] **Step 3: Document** the requirements for future authenticated MCP transport integration: verified identity per request, current membership revalidation, tenant capability passed only to services, and no caller-provided capability.
- [x] **Step 4: Verify** with run 47389237762: `npm test` 146/146, `npm run check`, and production dependency audit passed.
- [x] **Step 5: Commit** the documentation in the branch history.

## Verification
- GitHub Actions run 47389022449: expected RED, 139/140 passed because the resolver module was absent.
- GitHub Actions run 47389237762 on final head `a5ba2fb6cd25f0d0d71fa49ecc31f71ac5080cb1`: 146/146 tests passed, syntax checks passed, production dependency audit passed.
- CI is not an independent penetration test or external security review.
