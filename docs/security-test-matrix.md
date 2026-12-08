# DARK RITUAL security test matrix

**Last reviewed:** 2026-12-08  
**Assessment ref:** `integration/phase-one-hardening` at `faeb26553b23bd40596b36dd442f3ece7a8568ac`  
**Comparison baseline:** `main` at `ed6fe867b3efbfcf303c7aca1c8449e3ee1bb09f`; PR #63 candidate at `0bc6fde649983ddc6baff36be55fd73ee1ca3a1c`  
**Assessment type:** source review, regression tests, GitHub Actions CI, PostgreSQL integration, browser E2E and CodeQL execution.  
**Not performed:** independent penetration test, external security audit, production deployment, live-agent runtime test, on-chain transaction test or real-funds test.

This matrix describes the Phase One integration candidate, not the current `main` branch. Passing CI does not prove a production security boundary unless the test exercises that boundary.

| Area | Threat / failure mode | Current implementation and evidence | Status |
| --- | --- | --- | --- |
| OIDC ID-token validation | Missing expiry, expired token, issuer/audience mismatch, nonce replay, token-subject substitution | ID token now requires a future `exp`; issuer is checked explicitly; `jose` validates signature, issuer, audience, algorithm and nonce; ID-token issuer/subject is bound to the access-token principal ID. Negative tests cover missing/expired `exp` and cross-token subject mismatch. | Regression-tested; external IdP and production callback deployment not independently verified |
| Tenant authorization | Forged tenant ID, stale membership, cross-tenant read/write, revocation race | Tenant contexts are branded capabilities. Domain services pass `createTenantMutationGuard()` with `guardStreams`; JSONL evaluates under its exclusive lock and PostgreSQL evaluates under transaction-scoped stream locks. Concurrent append-versus-revocation test verifies the ordering invariant. | Application-level boundary regression-tested; database RLS remains absent |
| Ledger privacy | Counterparty principal IDs, tenant IDs or internal account names leak in tenant statements | Tenant transaction projections remove principal IDs, remove a non-local `tenantId`, reduce participant tenant IDs to the caller's tenant and mask counterparty account names. Customer/provider assertions cover both sides. | Regression-tested |
| PostgreSQL tenant isolation | Direct SQL bypasses application authorization or pooled connection retains tenant context | Shared PostgreSQL tables are still protected by application-layer authorization only. No tenant RLS policies or separate tenant DB roles have been established. | Not secured at database layer; production blocker |
| PostgreSQL event store | Ciphertext tampering, concurrent version conflict, transaction rollback, key disposal | AES-256-GCM event encryption; stream locks and transaction helper; ciphertext tampering test; disposal blocks new operations, waits for in-flight work and zeroes the store-owned key buffer. PostgreSQL integration job passes. | Covered for existing cases; stream-continuity checks and append-only DB privileges remain incomplete |
| OIDC session store | Session/token disclosure, tampering, key retention after shutdown | Session payloads are encrypted; opaque lookup hashes are used; tamper tests exist; disposal waits for in-flight operations and zeroes the store-owned key buffer. | Regression-tested; JavaScript zeroization is best-effort only |
| JSONL event store | Concurrent writers, partial append, process crash, stale lock, corruption, disk full | Exclusive `wx` lock file, per-instance operation queue, fsync, per-stream version continuity and fail-closed malformed-history handling. Existing stale locks fail closed. Cross-process fault injection, partial-tail recovery, crash recovery and disk-full tests are not complete. No automatic truncation is performed. | Partially covered; reliability blocker |
| MCP request lifecycle | Client disconnect while authentication is pending, cancellation propagation | PR #59 cancellation implementation and request-scope test are already present in the selected candidate with matching file blob identities. | CI-tested |
| MCP and browser API authorization | Missing authentication, tenant mismatch, route bypass, excessive requests, inconsistent errors | Authenticated browser routes and MCP tools use principal/tenant context and input schemas. A complete per-route security matrix, rate limiting, tenant quotas, request cancellation across every route, and consistent error classification are not complete. | Partially covered; production blocker |
| SSRF / DNS rebinding | User-controlled URL resolves to private IP, redirects to metadata endpoint, or changes after validation | HTTP host allow-list and DNS-rebinding protections exist for the stateless MCP transport. The general URL helper is not a controlled egress gateway; runtime DNS pinning, redirect policy and egress firewall are not established. | Not fully secured; production blocker |
| Secret leakage | Secret accidentally appears in source, logs or exports | Repository policy forbids secret commits; Work Passport tests cover selected sensitive-field projections. No verified secret-scanning workflow/result is recorded in this assessment. | Partially covered; scanner status unverified |
| Dependency compromise | Vulnerable package or malicious install script | `npm ci --ignore-scripts` uses the committed lockfile; `pg@8.16.3` is a declared production dependency; CI runs `npm audit --audit-level=high`. Latest verified run reported zero vulnerabilities. | CI verified; no SBOM/provenance/signing evidence |
| Static code vulnerabilities | Injection, unsafe flows, insecure API patterns | CodeQL JavaScript and GitHub Actions analysis completed successfully on the integration head; run `47954083612`. Individual alert count and findings have not been independently reviewed through repository Security alerts. | Scan execution verified; alert triage pending |
| Execution isolation | Agent escapes filesystem, shell, browser or network limits; usage overrun | Current task execution gate is an in-process/injected executor and policy prototype. It is not a sandbox and has no enforced filesystem/network isolation or durable atomic usage reservation. | Not secured; real execution prohibited |
| Financial operations | Double spend, unauthorized settlement, custody loss, real asset movement | Accounting remains simulated. No real deposits, withdrawals, custody, signing or on-chain settlement are enabled. | No real financial operations; production financial controls absent |
| Production bootstrap | Missing driver, wrong schema, exposed listener, abrupt shutdown | Locked `pg` dependency, executable `start:production`, explicit `migrate:production`, startup health/migration checks, loopback listener default and awaited store/Pool shutdown are implemented. CI verifies install, PostgreSQL migrations/stores and browser E2E. TLS-enabled production-role bootstrap has not been demonstrated end-to-end. | Controlled bootstrap implemented; deployment not approved |
| Operations and recovery | Lost keys, unrecoverable backups, undetected incidents, untested restore | Key disposal and an operator migration procedure are documented. Backup/restore drills, RPO/RTO, key rotation/recovery, monitoring, alerting, on-call and incident response remain absent. | Not production-ready |
| Repository governance | Unreviewed code lands on main or required CI is bypassed | Main was verified unprotected with no repository rulesets and no required status checks. Available GitHub connector can inspect but cannot configure branch protection/rulesets. | Governance blocker; owner must configure GitHub settings |

## Latest verification evidence

Integration head: `faeb26553b23bd40596b36dd442f3ece7a8568ac`

- CI run: [47954083624](https://github.com/e-gnatakis/Darkritual/actions/runs/47954083624) — unit tests, syntax checks, full dependency audit, PostgreSQL integration and browser E2E all succeeded.
- Test output: 296 tests, 295 passed, 0 failed, 1 skipped.
- Dependency audit: `npm audit --audit-level=high` reported 0 vulnerabilities.
- CodeQL run: [47954083612](https://github.com/e-gnatakis/Darkritual/actions/runs/47954083612) — JavaScript and GitHub Actions analysis succeeded.
- These are GitHub-hosted CI results. They are not represented as local execution.

## Release verdict

**Phase One engineering baseline: NO-GO for closure at this point.** Critical auth/key-lifecycle/tenant-statement findings have received remediation, but event-store crash recovery, full API inventory/abuse controls, database-level tenant isolation and governance remain open.

**Production readiness: NO-GO.** No production deployment, real execution or real financial operation is authorized by this assessment.


## PR #66 candidate delta — not an independent security assessment

**Candidate:** `architecture/ritual-native-agent-economy`  
**PR:** [#66](https://github.com/e-gnatakis/Darkritual/pull/66)  
**Status:** Draft, unmerged, not deployed.

The candidate adds test coverage for:
- Tenant-scoped commercial mandate creation, revocation, action reservations, required evidence categories and release/commit transitions.
- Contract-bound mandate reservation checks for customer/tenant ownership, provider counterparty, contract currency/price ceiling, active task lifecycle and mandated-agent identity.
- Parent-contract delegation budget checks for the delegating provider agent and explicit subcontractor allowlist.
- Authenticated MCP tool visibility boundaries: mandate tools are absent from local stdio and sessions without a selected tenant.
- Optional mandate-backed spend authorization in the in-process TaskExecutionGate, including stable action IDs, malformed/hostile callback responses, and retention of reservations when execution outcome is unknown.
- The authenticated runtime factory that composes the gate with CommercialMandateService through a trusted host resolver.

These tests exercise prototype/application-layer behavior. They do **not** establish a sandbox, production-grade atomic ledger, cross-process database locking, secure egress, evidence authenticity, TEE attestation, real Ritual execution, payment settlement or production tenant isolation.

The candidate's latest exact-head CI must be checked separately. The Phase One assessment ref above remains the baseline for the earlier integration branch; do not interpret it as a complete review of PR #66 or as a zero-risk certification.
