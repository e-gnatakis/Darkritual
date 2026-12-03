# Security Hardening and Code Quality Implementation Plan

> **For agentic workers:** Implement task-by-task. Keep each change small, test-first, and independently verifiable.

**Goal:** Strengthen DARK RITUAL's existing local prototype against realistic attack paths and make its codebase consistently understandable and maintainable.

**Architecture:** Targeted hardening around existing trust boundaries, backed by adversarial tests. CI adds free automated dependency/static checks; documentation records achieved controls and remaining production gaps.

**Tech Stack:** Node.js 20+, built-in node:test, GitHub Actions, npm audit, CodeQL or equivalent static analysis.

**Spec:** docs/superpowers/specs/2026-12-03-security-hardening-design.md

## Global Constraints
- No paid services, new runtime dependencies, deployments, mainnet transactions or real credentials.
- Tests use disposable local fixtures and synthetic data only.
- Fail closed on malformed or untrusted inputs.
- Do not describe a local test campaign as an external penetration test.
- Preserve current public interfaces unless a concrete vulnerability requires a migration.
- Comments explain purpose, contracts, invariants and trust boundaries; avoid line-by-line narration.

## Review Focus
- Prototype-pollution, accessor, symbol, cyclic and non-JSON values at canonicalization/idempotency boundaries.
- Symlink and encoded path traversal, malformed URL paths, unexpected HTTP methods and request resource exhaustion in the preview server.
- Concurrent writes, stale locks, corrupted journals, duplicate commands and replay across principals.
- Principal isolation and private task/offer/delivery/evidence disclosure.
- Hostile RPC endpoint overrides, redirects, mismatched JSON-RPC IDs, unexpected chain IDs and oversized/invalid responses.
- MCP local-dev bypass flags and error/secret leakage.
- Integer overflow, negative values, rounding and repeated settlement/refund/credit attempts.

---

### Task 1: Establish baseline and adversarial test matrix
**Files:** Modify docs/status.md; create docs/security-test-matrix.md.
- [x] Record current repository state, test commands and CI evidence.
- [x] Map assets, trust boundaries, attack scenarios, current tests and uncovered cases.
- [x] Classify local-only tests vs external assessment requirements.

### Task 2: Harden canonical serialization and idempotency
**Files:** Modify src/core/idempotency.js; modify test/idempotency.test.js.
**Interfaces:** Preserve createIdempotencyMetadata(principalId, key, command, request) and findIdempotentEvent(events, metadata).
- [x] Add failing tests for unsupported values, accessors, symbols, cycles, sparse arrays, non-finite numbers and prototype-bearing objects.
- [x] Implement deterministic canonical JSON serialization that rejects non-JSON or ambiguous input without invoking getters.
- [x] Verify equivalent object-key order hashes identically and distinct values conflict.
- [x] Run focused and full suites.

### Task 3: Expand trust-boundary and concurrency tests
**Files:** Modify test/task-execution-gate.test.js, test/event-store.test.js, test/web-server.test.js, test/ritual-read-only-client.test.js; create test/authorized-history.test.js if missing.
- [x] Add adversarial proxy/getter/prototype/symbol cases to the execution gate.
- [x] Add lock contention, stale-lock, malformed envelope and concurrent transaction tests.
- [x] Add symlink, encoded traversal, malformed URL, HEAD/POST and oversized path tests.
- [x] Add redirect, request-ID mismatch, oversized/invalid response and chain-mismatch RPC tests.
- [x] Add cross-principal event visibility tests, including private offers and evidence.
- [x] Run all tests; document residuals.

### Task 4: Add CI security and supply-chain checks
**Files:** Modify .github/workflows/ci.yml and package.json; create .github/workflows/codeql.yml if compatible with public repository and reviewed action pinning.
- [x] Add npm audit with a high-severity failure threshold.
- [x] Use deterministic dependency installation; generate and commit a lockfile before switching to npm ci.
- [x] Add static analysis for JavaScript/Actions.
- [x] Set least-privilege workflow permissions and pin new third-party actions to reviewed immutable SHAs.
- [x] Confirm CI runs all checks on pull requests.

### Task 5: Code organization and explanatory comments
**Files:** active JS files under src/, scripts/, web/, test/.
- [x] Add concise module headers describing responsibility, inputs/outputs and trust boundaries.
- [x] Add JSDoc for exported classes/functions and explanatory comments around security invariants, concurrency, error handling and irreversible transitions.
- [x] Split a file only where a clear responsibility boundary and testable interface exists.
- [x] Remove only demonstrably dead code; keep demo data and compatibility surfaces explicitly labelled.
- [x] Keep behavior unchanged and run syntax/full tests.

### Task 6: Final security documentation and review
**Files:** THREAT_MODEL.md, SECURITY.md, docs/security-and-privacy-model.md, docs/status.md, docs/roadmap.md, CHANGELOG.md, README.md.
- [x] Record findings by severity, remediation and residual risk.
- [x] Distinguish tests run, CI checks, manual review and unperformed external penetration tests.
- [x] Record unsupported production controls and launch blockers.
- [ ] Run final full test, syntax, dependency audit and static scan.
- [ ] Review complete branch diff for regressions and accidental deletion.

## Verification
- npm ci --ignore-scripts --no-audit --no-fund
- npm test
- npm run check
- npm audit --omit=dev --audit-level=high
- CodeQL v4 security-extended analysis
- CodeQL / static scan result from GitHub Actions
- Review all changed paths and check no secrets, generated artifacts or unrelated changes entered the diff.


**Progress note:** Targeted source hardening, adversarial regression tests, module documentation, removal of the unused in-memory gateway, a committed npm lockfile, npm ci, dependency audit and pinned CodeQL v4 workflow are implemented. Final verification must be rerun after the last documentation/metadata edits, and the final branch diff must be reviewed before merge. An external penetration test remains outside this repository-only campaign.
