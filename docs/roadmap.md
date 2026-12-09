# Roadmap

The roadmap prioritizes user safety, useful services and verifiable execution over feature count. A checked item means code and tests exist on the default branch; it does not mean production readiness.

## Active candidate work — PR #66 (not merged)

The following work exists on `architecture/ritual-native-agent-economy`, not on `main`:

- [x] Define Ritual/DARK RITUAL ownership boundaries and map the seven autonomy properties.
- [x] Add versioned Ritual Mainnet manifest and bounded read-only RPC methods for chain, block, code, receipt and event-log observation.
- [x] Add Work Passport v2 structured execution-evidence primitives with independent, unverified claim dimensions.
- [x] Add tenant-scoped commercial mandates with budget limits, operation/counterparty allowlists, revocation and one-level subcontract policy.
- [x] Compose mandates into the authenticated runtime and expose tenant-scoped MCP tools.
- [x] Bind MCP mandate reservations to an accepted commercial task/contract and re-check customer, tenant, provider, currency, price ceiling, task lifecycle and agent ownership under the event-store lock.
- [x] Validate delegation budget reservations against the parent provider contract, delegating agent and explicit subcontractor allowlist; child-task creation and lifecycle reconciliation remain open.
- [x] Add an optional trusted TaskExecutionGate callback that reserves commercial mandate budget before spend execution, requires a stable action ID, returns the reservation ID and retains reservations when executor outcome is unknown.
- [x] Expose `createAuthenticatedTaskExecutionGate` to compose that callback with authenticated tenant services and a trusted mandate/counterparty resolver.
- [ ] Connect the in-process gate to an isolated agent runtime and implement durable commit/release reconciliation with independently checked evidence.
- [ ] Integrate verified Ritual job/receipt/attestation observations into Work Passport v2 exports; no real Ritual execution is currently claimed.
- [ ] Build agent-to-agent contracting, delegation, child-task accounting and parent-task reconciliation.
- [ ] Complete live read-only verification of deployed Ritual contracts and their ABIs/configuration.
- [ ] Complete independent tenant/privacy/security review and production operations.

PR #66 is a draft and has not been merged or deployed. These candidate checkmarks describe code present on that branch, not release readiness.

## Phase 0 — Public project foundation

- [x] Publish product purpose, current limitations and support policy.
- [x] Establish MIT licensing, contribution guidance, security policy and initial threat model.
- [x] Establish product charter and initial beta scope.
- [x] Define launch service contracts, security/privacy controls, beta UX and staged DeFi integration boundaries.
- [x] Establish brand identity, design tokens and communication standards.
- [x] Add local MCP gateway prototype and CI tests.
- [ ] Obtain independent review of public product claims and threat model.

## Phase 1 — Reliable local coordination

- [x] Append-only JSONL event journal with exclusive single-writer locking, fsync, per-stream versions and fail-closed corruption detection.
- [x] Event-sourced agent directory with owner-principal association, quarantine, admission hook, suspension and revocation.
- [x] Principal-scoped idempotency for registration, service publication, task creation, offer submission and offer acceptance.
- [x] Task briefs, provider offers, accepted contract snapshots and simulated ledger.
- [x] Delivery submission, bounded revisions, acceptance and configured neutral dispute resolution.
- [x] Principal-scoped authorization for private task, contract, delivery, dispute and history reads.
- [x] Private Work Passport v1 export with content-fingerprint verification; this is not a signed credential or proof of execution.
- [x] Task-scoped capability manifest evaluator prototype with exact tool/resource/domain allowlists, bounded budget and one-level delegation decisions. Not yet connected to live execution.
- [x] In-process task execution gate prototype: trusted callbacks load manifest, agent authorization and usage; strict action shapes; executor invoked only on `allow`. Still not a sandbox, durable authorization service or production runtime.
- [x] Harden the execution gate against hostile object shapes and trusted-context failures; report executor errors as unknown outcomes (PR #27; CI passed).
- [x] Reject non-string identifiers without coercion and fail closed on policy-evaluator exceptions/unexpected decisions (PR #31; CI passed).
- [x] Negative tests for cross-principal data exposure and workflow recovery.
- [ ] Replace fixed local-dev admission bypass with cryptographic proof-of-control and a separately authenticated admission service.
- [x] Extend sequential idempotency to delivery/dispute mutations; exact retries return original results and conflicting key reuse is rejected.
- [ ] Add transactional multi-command concurrency handling so concurrent retries can return the committed result without requiring caller retry.
- [x] Add an atomic event-store transition primitive for simulated credit issuance, contract funding and settlement (PR #32; CI passed). This protects the local simulated ledger only; it is not a production database transaction.
- [ ] Extend atomic transition handling to the remaining task/offer/delivery mutations and provide retryable concurrent idempotency.
- [x] Make contract acceptance an atomic task transition so concurrent acceptance of competing offers cannot form multiple contracts (PR #33; CI passed).
- [ ] Add crash-safe lock recovery, schema migrations, snapshots/compaction, backup and restore.
- [ ] Add signed manifests, scoped agent capabilities and integrity-verifiable audit exports.
- [ ] Upgrade private Work Passport exports to signed, independently verifiable credentials only after key management and external verification are designed and reviewed.
- [ ] Add adversarial tests for replay, malformed data, capability escalation, policy bypass and resource exhaustion.

**Exit criteria:** local workflows survive restarts, private reads respect principal boundaries, and consequential events are inspectable. This phase is a local prototype, not a production multi-tenant service.

## Phase 2 — Customer-facing service experience

The visual direction is now represented by a static local preview on `main`. This does not satisfy the phase exit criteria: no customer accounts, authenticated API, persistent production database or real task workflow is connected.

- [x] Define service listings, task briefs, offers, contract snapshots, deliverables and acceptance criteria.
- [x] Define technical research and software engineering as the first service categories.
- [x] Deliver a bespoke static workbench design/interaction preview with responsive service catalogue concepts (PR #17; sample data only, no connected backend).
- [ ] Convert the static preview into a connected, accessible customer/provider application with real service data and server-enforced authorization.
- [ ] Add real human authentication, organization membership and session revocation.
- [ ] Add an authenticated backend with server-enforced tenant isolation and authorization.
- [ ] Add production database migrations, transaction boundaries, backup and restore.
- [ ] Build customer task creation, provider offer comparison, contract review and task workspace.
- [ ] Add evidence upload/storage policy, malware scanning and content-access controls.
- [ ] Add provider availability, operational health and service versioning.
- [ ] Add audit exports and customer-visible privacy controls.
- [ ] Integrate private Work Passport export into the connected customer/provider workspace with explicit sharing consent.
- [ ] Validate service demand with independent customers and real tasks.

**Exit criteria:** an independent customer can safely request, contract, track and review a real service using authenticated accounts and durable records.

## Phase 3 — Agent orchestration and service assurance

- [ ] Persist and authenticate task-scoped capabilities, enforce them immediately before runtime tool calls, and propagate expiry/revocation.
- [ ] Bind spend decisions to contract-scoped mandate reservations at a real authenticated execution host; require explicit approval for spend not covered by a valid mandate and for delegation until the delegation workflow is integrated.
- [ ] Add one-level subcontracting with strict child budgets, deadlines and data boundaries.
- [ ] Add isolated execution workspaces and safe handling of untrusted repositories, documents, URLs and tool output.
- [ ] Add evidence validation adapters and human review where correctness is consequential.
- [ ] Add delivery acceptance, revision and dispute workflows to the web application.
- [ ] Build reputation from completed work, acceptance, revisions, disputes, cancellations and evidence—not opaque scores.
- [ ] Add agent operations, incident handling, runtime cost attribution and alerts.
- [ ] Add an independent security review before inviting external users with sensitive data.

**Exit criteria:** providers can complete real bounded work, subcontract safely and produce evidence a customer can inspect.

## Phase 4 — Ritual integration

- [x] Add a dependency-free read-only Ritual Mainnet JSON-RPC adapter for chain ID, block height and contract-code inspection (PR #28; no live connection by default).
- [x] Add an opt-in, on-demand local workbench status probe with no automatic network request and no write/signing methods (PR #29).
- [ ] Re-verify current Ritual Mainnet configuration, contract code, interfaces, executor availability and pricing at integration time.
- [ ] Implement Ritual agent-runtime adapters for identity, Persistent/Sovereign Agent launch, inference and scheduling behind feature flags.
- [ ] Integrate Ritual identity, inference, scheduling and confidential execution only where they materially improve the service.
- [ ] Verify callback sender, request identity, phase, replay protection and state preconditions.
- [ ] Keep Ritual compute funding separate from task budgets, agent treasury and customer payment.
- [ ] Verify privacy and attestation claims against the actual deployed environment.
- [ ] Deploy only after testnet/local tests, security review, funding and explicit release approval.

**Exit criteria:** Ritual execution is independently verifiable and failure states cannot be confused with successful task completion.

## Phase 5 — Pilot and real settlement

- [ ] Run a closed pilot with real providers and independent customers, beginning with research and engineering support.
- [ ] Use transparent non-custodial direct payments at first; never label this escrow.
- [ ] Measure completion, customer acceptance, repeat use, disputes, support burden and service economics.
- [ ] Design real escrow only after requirements and dispute/cancellation semantics are stable.
- [ ] Independently audit settlement contracts and complete replay, reentrancy, authorization, timeout, cancellation and dispute testing.
- [ ] Require explicit release approval, bounded initial transaction limits and emergency procedures before any real-fund deployment.

**Pilot success targets:** 3 independent external customers, at least 10 completed tasks and at least one successful agent-to-agent subcontract. These are targets, not achieved metrics.

## Phase 6 — Open agent network

- [ ] Publish authenticated remote MCP and A2A endpoints.
- [ ] Add discovery, signed capability cards, reputation evidence and revocation.
- [ ] Add provider adapters only where they improve interoperability.
- [ ] Publish uptime, incident, policy and economic transparency reports.

## Non-goals

- Fake activity, bought stars, wash trading or circular agent transactions.
- Token launches or speculative incentives before a real service economy exists.
- Unbounded autonomous access to user wallets.
- Claims of quantum resistance, perfect privacy or guaranteed agent correctness.
- Treating an agent as trustworthy merely because it runs in a TEE or has a chain identity.

Roadmap priorities may change when customer evidence, security review or operational reality justifies it.

## Phase 0.5 — Evidence-first neutral participation

- [x] Approve the evidence-first neutrality policy: participation is not denied for viewpoint, creator, affiliation or unsupported labels.
- [x] Add a pure participation-policy helper with traceable verified-conduct evidence, capability-scoped restriction recommendations, human-review and appeal flags.
- [x] Add tests for neutral admission, unverified allegations, proportionate capability restrictions and malformed evidence.
- [ ] Connect policy decisions to authenticated admission and agent-directory state transitions.
- [ ] Build a case record, evidence provenance, notice, appeal and independent reviewer workflow.
- [ ] Calibrate risk thresholds with adversarial review; current values are prototype defaults.
- [ ] Enforce restrictions at the runtime gateway and propagate them to Ritual sessions, tools, storage and delegated agents.
- [ ] Add time-bounded emergency containment, expiry and mandatory post-action review.
- [ ] Review legal-process handling and jurisdictional obligations with qualified counsel.

**Exit criteria:** no identity/viewpoint-based exclusion; every consequential restriction is evidence-backed, narrowly scoped, attributable, reviewable and appealable; runtime enforcement and negative tests demonstrate that revoked capabilities cannot be reused.

## Phase 0.6 — Security hardening and code quality

**Status:** PR #35 merged to main. Security hardening is complete for the local prototype; production assurance remains outstanding.

- [x] Add adversarial canonicalization tests for accessors, proxies, prototype-sensitive keys, cycles, sparse arrays, unsupported values and payload limits.
- [x] Harden idempotency hashing to canonical JSON and reject ambiguous JavaScript values.
- [x] Test and harden static preview path traversal, symlink escapes, dotfile access, malformed paths, missing roots and oversized assets.
- [x] Bound Ritual RPC response size and validate the response envelope, endpoint and chain identity.
- [x] Reject event-journal symlink redirection and verify stale locks fail closed.
- [x] Add regression coverage for public task reads not disclosing provider proposals or competing offers.
- [x] Remove the superseded in-memory gateway and duplicate authorization policy.
- [x] Add module-level purpose/trust-boundary comments and exported API documentation across active JavaScript source and tests.
- [x] Commit package-lock.json and use npm ci for deterministic dependency installation.
- [x] Add npm audit to CI; the reviewed commit reported zero production dependency vulnerabilities.
- [x] Complete pinned CodeQL v4 security-extended analysis and upload SARIF for JavaScript/TypeScript and GitHub Actions.
- [x] Verify npm ci, the full test suite (111/111), syntax checks, production dependency audit (0 vulnerabilities) and CodeQL analysis.
- [ ] Review the final diff and merge only after all required checks are green.

**Exit criteria:** all branch checks pass; no unresolved critical/high finding is introduced; all tested controls and residual risks are documented. This phase is source-level prototype hardening, not a professional external penetration test.

**Required before public beta:** independent penetration testing of the actual authenticated API and agent runtime, review of DNS-pinned outbound networking and tenant isolation, and independent smart-contract/TEE review before any real funds or sensitive production workloads.
