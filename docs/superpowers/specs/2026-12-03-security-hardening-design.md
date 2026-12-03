# DARK RITUAL Security Hardening and Code Quality Design

**Status:** Approved by the user's explicit request to proceed autonomously.
**Scope:** Repository-level security assurance, adversarial regression tests, dependency/CI hardening, maintainability and documentation.

## Intent
Establish a defensible security baseline for the existing pre-alpha code before adding more product features. Exercise known and plausible attack paths against isolated test fixtures, improve fail-closed behavior, make the code easier for humans and agents to inspect, and record residual risks honestly.

## Goals
- Re-run the existing full test suite and syntax checks as a baseline.
- Add adversarial tests for input normalization, authorization boundaries, idempotency, event-journal integrity, static file serving, Ritual RPC allowlisting and economic state transitions.
- Add automated dependency and static security checks to CI without paid services.
- Review dependencies, workflows, secrets handling, permissions and source organization.
- Add module-level documentation and useful comments/JSDoc to production and test code; comments explain intent, invariants, trust boundaries and non-obvious behavior rather than narrating every line.
- Remove only code proven unreachable, duplicated or obsolete; preserve active prototype APIs and migration history.
- Update threat model, security policy, status, roadmap and changelog with findings, fixes and limitations.

## Approaches considered
1. Broad rewrite: rejected because it increases regression risk and obscures which security property each change establishes.
2. Targeted hardening with adversarial tests (selected): inspect trust boundaries, write tests that reproduce concrete failure modes, make small changes, then run the full suite. This preserves current architecture and is reviewable.
3. External penetration testing first: not feasible without a deployed, explicitly scoped target and an independent tester. We will do safe local adversarial testing now and document what requires a professional external assessment.

## Architecture and execution
The current app is a local Node.js/MCP prototype, not a deployed service. Testing uses disposable local fixtures and CI only; no production systems, third-party targets, mainnet transactions, wallet signing, paid services or destructive tests.

Workstreams: (1) baseline inventory and security test matrix; (2) core security hardening; (3) CI and supply-chain checks; (4) maintainability and comments; (5) documentation and final verification.

## Non-goals
- Claiming a complete penetration test, formal audit, exploit-proof system, or proof against unknown/future vulnerabilities.
- Attacking external services, Ritual infrastructure, user accounts or any public target.
- Adding production authentication, remote hosting, custody, wallet signing, real escrow or live agent execution.
- Deleting legacy files or APIs merely because they appear old; removal requires proof of non-use and migration safety.

## Constraints
- Node.js >=20.11.0 and existing dependency stack.
- No new paid services and no runtime dependencies unless justified.
- Do not expose secrets or use real credentials.
- No deploys, transactions or spending.
- Keep changes on an isolated feature branch and require CI before merge.
- Clearly separate tests executed from tests merely planned.

## Acceptance criteria
- Existing test suite and syntax checks pass on the branch.
- Added adversarial tests demonstrate both expected rejection and preservation of valid behavior.
- CI runs tests, syntax checks, dependency vulnerability audit and a static security scan.
- No critical/high issue introduced by the branch is knowingly left undocumented.
- Code modules have clear module-purpose comments; exported APIs and security-sensitive logic have explanatory JSDoc/comments.
- Threat model and status accurately distinguish verified controls from unresolved risks.
- No false claim of external penetration testing or production safety.
