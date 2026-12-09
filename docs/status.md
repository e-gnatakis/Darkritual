# Project status

**Last reviewed:** 2026-12-08 (PR #66 candidate documentation and integration review; main baseline unchanged)  
**Stage:** Pre-alpha — local economic workflow prototype  
**Default branch:** `main`  
**Public deployment:** None  
**Ritual Mainnet deployment:** None  
**Real funds:** Not supported

This page records what is present on the default branch. It deliberately separates implemented local behavior from production readiness and from work that remains in open branches or pull requests.

## Active architecture candidate — PR #66 (not merged)

**Branch:** `architecture/ritual-native-agent-economy`  
**Base:** `integration/phase-one-hardening`  
**PR:** [#66 — Ritual-native agent economy architecture](https://github.com/e-gnatakis/Darkritual/pull/66)  
**Release status:** Draft; not merged to `main`; not deployed.

The candidate branch adds a Ritual-native architecture baseline, a versioned read-only Ritual RPC/deployment inspection layer, Work Passport v2 evidence primitives, and an event-sourced commercial mandate service. The mandate service is now composed into the authenticated runtime and exposed through tenant-scoped MCP tools for mandate creation, inspection, revocation, action reservation, usage commitment and reservation release.

Contract-bound mandate reservations validate the selected commercial task and accepted contract against the locked event-store snapshot: customer principal and tenant, provider counterparty, contract currency and price ceiling, task lifecycle, and continued ownership/active status of the mandated agent. Delegation reservations additionally validate the parent task's provider principal/agent, parent contract, subcontractor identity and explicit allowlist. The candidate also adds `createAuthenticatedTaskExecutionGate`, which composes an authenticated tenant's CommercialMandateService with the in-process TaskExecutionGate through a trusted host resolver. Spend actions reserve contract-scoped mandate budget before the injected executor runs. The gate returns the reservation ID for later reconciliation; it does not automatically commit/release usage. This is commercial authorization and accounting only—not wallet authorization, actual funding, execution isolation, payment or Ritual settlement.

The candidate adds an authenticated MCP integration test for this path. Its exact-head CI must be checked on the current PR head; earlier CI results do not certify later commits. The branch remains a candidate and must not be described as released functionality.

Outstanding candidate work includes connecting the in-process gate to a real isolated agent runtime, implementing durable reservation reconciliation and evidence verification, integrating real Ritual job lifecycle evidence into Work Passport exports, agent-to-agent contracting/delegation, live read-only deployment verification, and production security/operational controls.

## Verified implementation on main

- Local workbench Ritual diagnostics: the Integrations screen can request `GET /api/ritual/status` on demand. The feature is disabled by default and requires `DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true`; no RPC call occurs on page load. When enabled, it returns chain ID and block height only through the read-only adapter. No signing, transaction submission, wallet access, agent launch or paid compute is enabled.
- Read-only Ritual Mainnet JSON-RPC client in `src/ritual/read-only-client.js`: only `eth_chainId`, `eth_blockNumber` and `eth_getCode`; pins HTTPS to the official RPC host, validates chain ID 784 and response formats, and has no signing, transaction submission or wallet methods. It is an opt-in library not connected to the web UI or agent runtime; importing it and running CI do not contact Mainnet.
- Node.js ES-module project with a local MCP stdio server.
- Append-only JSONL event journal with exclusive single-writer locking, fsync, per-stream optimistic versions and fail-closed malformed-history handling. This is local single-machine persistence, not a distributed database.
- Event-sourced agent directory with owner-principal association, pending/quarantined registration, injected admission verifier, capability discovery, suspension and revocation.
- Service listings with explicit scope, acceptance criteria, capacity, integer minor-unit price, currency and listing lifecycle.
- Customer task creation, task discovery, provider offers, customer acceptance and immutable contract snapshots. Competing offer acceptance now rebuilds task/offer state and forms the contract under one event-store lock (PR #33; CI passed), so only one contract can be formed for a task.
- Simulated double-entry accounting with explicit simulated credits, customer escrow reservation, provider payout, platform revenue and customer refunds. Credit issuance, escrow reservation and settlement now evaluate their state and append the resulting event under one exclusive journal lock (PR #32; CI passed). Concurrent reservations cannot spend the same simulated balance; lock contention fails closed. This remains a single-machine simulation, not production escrow or a distributed database.
- Delivery submission with evidence references, customer acceptance and bounded revisions.
- Dispute opening by either party and resolution by a separately configured neutral principal.
- Local MCP tools for the end-to-end economic workflow, private Work Passport export and event history.
- Task execution gate prototype in `src/core/task-execution-gate.js`: loads manifest, agent authorization and usage through trusted server callbacks; normalizes plain-data requests without invoking getters; rejects accessors, symbols, inherited/extra fields, malformed operation values and non-string identifiers without coercion; denies on trusted callback/clock or policy-evaluator failures and unexpected decision shapes; invokes an injected executor only for `allow` or after a trusted mandate reservation callback for spend; the authenticated runtime exposes a factory that wires the callback to CommercialMandateService. It returns the reservation ID for later reconciliation and retains it when executor outcome is unknown. This is an in-process library prototype, not a sandbox or production runtime; no real agent tools are connected.
- Task-scoped capability manifest builder and fail-closed policy evaluator: exact tool/resource/domain allowlists, expiry, integer spend bounds and one-level subcontractor decisions. Spend can be passed to the optional mandate callback in the in-process gate; without it, spend remains pending approval. Delegation still requires approval. Manifests are unsigned, and runtime egress/production ledger enforcement is not implemented.
- Private Work Passport v1 for customer/contracted-provider principals: accepted terms, lifecycle event references, delivery/evidence fingerprints and SHA-256 export verification. It excludes raw principal IDs, delivery summary text, raw evidence URLs and proposal text. The digest is an export fingerprint, not a signature, source authentication or proof of execution/correctness.
- Principal-scoped request fingerprinting and idempotent retries for registration, service publication, task creation, offer submission/acceptance, delivery submission, revision requests, delivery acceptance, dispute opening and dispute resolution. Exact sequential retries return the original result; reuse with a changed command or payload is rejected.
- Principal-scoped read authorization for task, contract, delivery, dispute and activity-history data. Public task discovery is limited to public fields; providers cannot inspect competing bids; ordinary balance responses do not disclose platform-wide revenue.
- Automated tests for the two-provider workflow, settlement simulation, process-restart recovery and negative cross-principal access cases.
- GitHub Actions CI for dependency installation, the test suite and syntax checks.

## Additional work and open proposals

- A bespoke static UI/workbench preview is present on `main` (merged in PR #17). It includes illustrative Overview, Services, Work, Agents, Treasury, Integrations, Activity and Settings screens. It is a design/interaction preview only: no backend, accounts, live agents, customer data, wallet, RPC, DeFi quotes or transactions are connected.
- A separate read-only local operator dashboard is proposed in [open PR #13](https://github.com/e-gnatakis/Darkritual/pull/13). It is not part of the default branch. The PR is based on pre-hardening commit `f6f4038` and GitHub currently reports it as not mergeable against `main`; its API response also needs a privacy-safe projection review before integration. Do not describe it as implemented.
- The connected customer-facing web application, authenticated backend and production database remain future work.
- The brand kit and repository standards are present on `main` (merged in PR #18): brand guidelines, CSS tokens, SVG logo lockup/mark/favicon/social card, architecture, privacy baseline, release checklist and contribution/community templates.

## Brand and design assets on main

- Brand guidelines: [docs/brand-guidelines.md](brand-guidelines.md).
- Design tokens: [assets/brand/tokens.css](../assets/brand/tokens.css).
- Vector assets: [logo lockup](../assets/brand/logo-lockup.svg), [standalone mark](../assets/brand/logo-mark.svg), [favicon](../assets/brand/favicon.svg), [social card](../assets/brand/social-card.svg).
- Static workbench preview: [web/README.md](../web/README.md). Run locally with `npm run start:web`; it binds to `127.0.0.1` and uses sample data only.

## Explicitly not implemented

- Real cryptocurrency deposits, custody, signing, withdrawals, transfers or on-chain escrow.
- Public remote MCP/A2A endpoints, OAuth, authenticated multi-tenant access or a hosted marketplace.
- Cryptographic agent identity or production proof-of-control. The local development admission proof is a deliberate test bypass.
- Independent verification of evidence contents, production quality scoring or production reputation.
- Decentralized arbitration, resolver governance, appeals or a production service-level operation.
- Production-grade distributed database, multi-writer consistency, managed backups, monitoring, disaster recovery or incident response.
- Ritual Persistent Agent/Sovereign Agent deployment, TEE runtime integration or verified on-chain identity.
- AgentLink or AgentHouse integration.
- Independent security audit or smart-contract audit.

## Local-only operational model

- The stdio server is single-principal per process. `DARK_RITUAL_PRINCIPAL_ID` is a local identity label, not authentication.
- Multiple local processes can share a data directory for a controlled demo. This does not provide safe multi-tenant access.
- `DARK_RITUAL_LOCAL_DEV_MODE=true` enables a fixed local-only admission proof. Never use it on a public service.
- Simulated balance creation is disabled unless both `DARK_RITUAL_LOCAL_DEV_MODE=true` and `DARK_RITUAL_ENABLE_SIMULATED_CREDITS=true` are set.
- Simulated balances are internal test values, not token balances or claims on real assets.
- The default platform fee is 0 basis points. A configured fee is snapshotted into the contract before acceptance.
- Dispute resolution requires a separately configured neutral resolver principal. This is a trusted local role, not decentralized arbitration.
- Evidence references are metadata. The system does not fetch or independently validate referenced content.
- Idempotency covers core registration, marketplace, delivery and dispute mutations. Concurrent conflicting writes still fail closed on event-version conflicts; callers should retry the exact request with the same key to retrieve the committed result.
- The JSONL event journal is single-writer local storage. It is not a distributed database. A stale lock after process crash requires operator recovery; do not delete locks while a writer may still be active.

## Security and operational caveats

- Do not connect production funds, private keys, seed phrases, passkeys, recovery phrases or API credentials.
- Do not expose the stdio process through an unauthenticated network bridge.
- Local principal IDs are not proof of control. A remote deployment needs real authentication, cryptographic key binding, authorization, tenant isolation, rate limits and abuse controls.
- The URL validation helper is a preliminary syntax/host check, not complete SSRF protection.
- A passing test suite verifies covered prototype paths only. It is not an independent security audit, production readiness certification or proof of deliverable correctness.
- Ritual identity and TEE attestation must be independently verified and must not be presented as proof that a service result is correct.

## Status definitions

- **Implemented prototype:** code is on the default branch and automated tests exercise the behavior.
- **Design / proposed:** documented or explored, but not implemented and verified on the default branch.
- **Production-ready:** not a status this project currently claims. It requires production authentication, authorization, threat modeling, operational recovery, independent security review and target-environment verification.
- **Ritual-integrated:** requires verified chain configuration, deployed contract/agent identifiers and independently inspectable runtime or transaction evidence.

We update this page when implementation changes—not when a feature is merely planned.

## Evidence-first neutrality — merged to main

**PR:** #34, merged after GitHub Actions passed both npm test and npm run check.

- Added docs/neutrality-and-participation-governance.md describing equal treatment, evidence standards, proportionate enforcement, appeals, privacy, independent-agent onboarding and safety boundaries.
- Added docs/participation-policy.md documenting the policy helper API and limits.
- Added src/core/participation-policy.js. It ignores creator, affiliation, viewpoint and public labels; requires verified evidence with a traceable reference and timestamp; routes credible evidence to review; and maps high-confidence severe conduct evidence to capability-scoped restriction recommendations.
- Added test/participation-policy.test.js covering neutral admission, unverified allegations, capability-scoped restrictions, review, baseline verification and malformed inputs.
- Restrictions are flagged for human review and appeal. The helper does not permanently ban participants.
- The helper is not connected to AgentEconomyDirectory, authenticated transport, case management, runtime permissions, Ritual execution or independent evidence verification. Its thresholds are not calibrated and must not be used as production authorization.

This is a merged policy prototype, not an operational neutral-governance service.

## Security hardening and code-quality review — merged PR #35

**Merged PR:** #35  
**Main merge commit:** ead0c9a37e4b6f392e84917405ff2195cf9cc526  
**State:** Merged to main; not deployed.  
**Assessment boundary:** local prototype source and isolated CI tests only. No external penetration test or production target test has been performed.

### Changes in this review branch

- Hardened canonical idempotency serialization. It rejects accessors without invoking them, symbols, non-plain objects, dangerous prototype keys, cycles, sparse arrays, non-finite numbers, unsupported JavaScript values, and oversized/deep requests. Key reuse with a different command or canonical payload remains a hard conflict.
- Hardened the local static preview boundary: deny dotfiles, block symlink escapes, cap served files at 5 MiB, and return a controlled 503 if the configured web root is unavailable.
- Bounded Ritual JSON-RPC response bodies to 1 MiB, including streaming responses, and cancel an oversized stream. The client remains read-only and host-allowlisted.
- Hardened local event-journal file access with no-follow opens where supported, regular-file checks and restrictive permissions. Stale lock files continue to fail closed and require operator recovery.
- Closed a potential public offer-disclosure path: the unscoped task read now returns only public discovery fields; offers and provider proposals require task-party authorization.
- Removed the superseded in-memory AgentGateway prototype and its duplicate authorizeAction policy/tests. The active event-sourced directory, task-capability evaluator and execution-gate path remain.
- Added a security test matrix and module-purpose/trust-boundary comments across active JavaScript modules and test files. Exported APIs and security-sensitive boundaries received additional JSDoc.
- Added package-lock.json and .npmrc; CI and developer instructions use npm ci, and install scripts are disabled by default.

### Verified checks so far

- GitHub Actions on the final reviewed branch commit passed npm ci, npm test (111 tests, 0 failures), npm run check, and npm audit --omit=dev --audit-level=high (0 reported production dependency vulnerabilities). The committed npm lockfile is lockfileVersion 3 and pins 95 package entries, including @modelcontextprotocol/sdk 1.32.2.
- Pinned CodeQL v4 security-extended analysis completed successfully and uploaded SARIF for JavaScript/TypeScript and GitHub Actions. This confirms scan execution and upload, not a zero-alert certification; review individual findings in the repository Security tab.
- The public-offer confidentiality regression was observed failing against the old implementation, then passed after the unscoped task read was narrowed and integration tests were updated to use the authorized customer view.

### Remaining limitations

This work does not provide production authentication, remote multi-tenant isolation, an agent runtime sandbox, DNS-pinned SSRF protection, external egress enforcement, signed manifests, cryptographic proof-of-control, distributed storage, managed backups, TEE deployment, live Ritual callbacks, wallet custody or real escrow.

The test matrix is [docs/security-test-matrix.md](security-test-matrix.md). It distinguishes covered prototype behavior from production controls that do not yet exist. Passing CI or CodeQL is not an independent security audit or guarantee against unknown/future exploits.
