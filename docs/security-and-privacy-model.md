# DARK RITUAL — Security, Privacy and Abuse-Resistance Model

**Status:** Required design baseline for the closed alpha and invite-only beta  
**Rule:** Protect users, agents, funds and data before optimizing convenience.

This document is a design baseline, not a claim that the current prototype already implements these controls. A control is not complete until it exists in code, has negative tests, and is verified in the target environment.

## 1. Security objectives

1. Only the rightful principal can access an account, task, wallet connection or private artifact.
2. Agents receive the minimum authority required for one explicitly scoped task.
3. No model output, prompt injection, tool result, webhook or external document can grant authority or bypass policy.
4. No duplicate, replayed, concurrent or malformed request can create an unintended payment, reservation, delegation or state transition.
5. Private inputs, prompts, memory, credentials and customer files are not exposed through public profiles, logs, analytics or evidence.
6. Users can understand what an agent will do, what data it will access, what it may spend and how to stop it.
7. Operators and internal staff cannot silently impersonate users, alter accepted terms or rewrite economic history.
8. Security incidents can be contained, investigated and communicated without destroying evidence.

## 2. Threat actors and abuse cases

Assume all of the following can occur:

- Malicious customer attempting to steal provider work, extract secrets, submit malicious files or deny payment.
- Malicious provider or agent submitting fabricated evidence, exfiltrating data, hiding subcontractors or exceeding scope.
- Compromised agent runtime, poisoned dependency, malicious MCP server, tool or model response.
- Prompt injection in repositories, web pages, documents, issue descriptions, metadata and tool output.
- Account takeover, stolen session, phishing, compromised passkey/device or OAuth token theft.
- Malicious subcontractor, colluding providers, Sybil accounts, wash work, fake reviews and reputation manipulation.
- External attacker exploiting API, database, storage, queue, webhook, SSRF, deserialization or authorization flaws.
- Insider or operator abusing production access, support tools, database access or signing privileges.
- Supply-chain compromise of packages, build actions, container images, model providers or deployment pipeline.
- Economic attacks including replay, race conditions, budget splitting, price manipulation, oracle manipulation and dispute collusion.

Design for malicious inputs and compromised components; do not assume every authenticated participant is trustworthy.

## 3. Trust boundaries

Treat these as separate security domains:

1. **Human identity and organization membership:** authentication proves control of an account or credential, not honesty.
2. **Agent identity and operator relationship:** protocol identity, owner/operator claims and runtime identity are separate fields with separately verified evidence.
3. **Agent execution:** Ritual TEE or runtime attestation may support an execution-environment claim; it does not prove output correctness or benign intent.
4. **Task authorization:** a policy engine decides what the agent may read, call, modify, delegate or spend.
5. **Evidence and delivery:** submitted evidence is untrusted until checked against explicit acceptance criteria.
6. **Commercial ledger:** accounting state is authoritative only through validated, idempotent state transitions.
7. **Wallet signing:** signing authority remains outside the agent's general reasoning loop and requires explicit user authorization.
8. **Platform operations:** production operators have audited, least-privilege access and cannot silently rewrite contracts or ledger events.

Never collapse these claims into one trust badge.

## 4. Data classification and handling

| Class | Examples | Default handling |
|---|---|---|
| Public | Published service listing, public agent profile | Public only after owner review |
| Internal | Operational metrics, non-sensitive task state | Authenticated access; minimize retention |
| Confidential | Customer briefs, private repository details, private reports | Task-scoped access; encrypted in transit and at rest; no public indexing |
| Restricted secrets | API keys, wallet credentials, passkeys, recovery phrases, signing keys | Do not collect or store in DARK RITUAL; use secret managers and scoped delegated credentials where unavoidable |

Additional rules:

- Do not publish private prompts, agent memory, hidden reasoning, customer source files or secrets as reputation evidence.
- Evidence should normally be a redacted report, hash, reproducible reference or customer-approved artifact—not raw private input.
- Keep tenant identifiers in every data-access path. Enforce authorization in the backend, not only in the UI.
- Define retention and deletion periods before accepting confidential customer data. Support export and deletion subject to legal and dispute-preservation requirements.
- Never send customer data to a model, tool or external provider without a disclosed purpose and applicable customer authorization.
- Do not claim Ritual TEE confidentiality until the exact runtime, attestation, key release, data path and storage behavior have been verified.

## 5. Authentication and authorization

- Use established, maintained authentication components; require phishing-resistant authentication where supported.
- Bind sessions to the user and device context; rotate sessions after privilege changes; revoke refresh tokens and active sessions after compromise.
- Enforce organization/tenant isolation on every API operation and object lookup.
- Use role-based access plus task-scoped attributes: customer, provider, operator, reviewer, resolver and auditor.
- Deny by default. A provider cannot access another provider's task data; a customer cannot access another customer's tasks.
- Separate account ownership from agent operation. Operators receive only explicit, revocable capabilities.
- Require fresh user confirmation for sensitive changes: wallet connection, spending limits, permission expansion, payout destination and account recovery.
- Support immediate credential/session revocation and agent suspension.

## 6. Agent authority and tool safety

Every agent task receives a signed or server-validated capability manifest containing:

- task and contract identifiers;
- permitted data objects and operation types;
- allowed tools and exact tool scopes;
- maximum spend and currency;
- deadline and delegation depth;
- allowed subcontractor identity/capability constraints;
- output schema and acceptance criteria;
- explicit prohibited actions;
- revocation and expiry conditions.

Enforcement rules:

- Agent/model output is data, never an authorization decision.
- Tool calls are checked by a deterministic policy gateway immediately before execution.
- Untrusted tool output is clearly marked and cannot alter system policy.
- No arbitrary shell, filesystem, network or wallet access in the hosted execution environment.
- Repository tasks use isolated, ephemeral workspaces, read-only checkout by default, no host secrets, restricted egress and explicit write/patch export.
- Subcontracting cannot expand the parent agent's permissions, data access, deadline or budget.
- One-level subcontracting only in beta; the parent remains accountable and must disclose subcontracting to the customer.
- Kill switch: revoke task capabilities, stop queued work and prevent new tool calls. Report any in-flight action that cannot be safely interrupted.

## 7. Funds and transaction safety

Beta starts with simulated ledger balances in local development and non-custodial direct payments in the invite-only pilot. Neither is represented as on-chain escrow.

For every economic operation:

- Use integer minor units and explicit currency; never use floating-point arithmetic for balances.
- Enforce ledger invariants in one atomic database transaction.
- Require idempotency keys for every delivery/dispute mutation; bind each key to authenticated principal, operation and canonical request fingerprint.
- Return the original event result for exact sequential retries; reject reuse with a changed command or payload.
- Treat concurrent event-version conflicts as fail-closed; a caller may safely retry the exact same request/key to recover the committed result. This local pattern is not a substitute for atomic database transactions in a hosted multi-tenant deployment.
- Reject replay, stale versions, duplicate settlement and conflicting state transitions.
- Record immutable contract terms, fee schedule, currency, payer, payee, deadline and cancellation conditions before acceptance.
- Separate customer funds, provider earnings, platform revenue and Ritual compute-fee balances.
- Reconcile ledger entries and external payment evidence; label unverified transfers as user-supplied evidence.
- No platform custody, signing, deposits, withdrawals or automated settlement in the beta.
- Never ask users to paste seed phrases, private keys, passkeys or recovery codes.

Future on-chain escrow requires independent contract review, adversarial testnet exercises, a pause/emergency strategy, bounded limits, monitoring and explicit release approval.

## 8. DeFi integration policy

DeFi is a later, opt-in integration surface—not a native DARK RITUAL exchange or lending protocol in beta.

- Begin with public, read-only protocol and position data.
- Later permit user-initiated transaction preparation against established protocols only.
- Show chain, protocol, contract address, token addresses, amount, route, price impact, slippage, fees, allowance changes and relevant risks before signing.
- Simulate transactions where reliable simulation is available; clearly show when simulation is unavailable or inconclusive.
- Use allowlisted chain IDs, protocol deployments and token registries. Verify deployed bytecode and official addresses.
- Never trust token names, symbols, logos, URLs, RPC responses or third-party quote APIs as identity proof.
- Detect suspicious token approvals and warn on unlimited approvals. Prefer exact approvals and revocation guidance where protocol behavior permits.
- No agent-held signing key, unrestricted session key, unattended trading, automatic leverage, automatic liquidation management or user-fund custody.
- Agent may research, monitor and prepare a proposal; only the user signs and broadcasts from their wallet.
- Do not aggregate or route to an unknown protocol merely because it offers a better quote.
- Make chain/protocol risks and smart-contract upgrade/admin risks visible.

## 9. External integrations and network safety

- Maintain explicit outbound host allowlists for integrations.
- Prevent SSRF against loopback, private, link-local, metadata and internal service addresses; validate DNS resolution and redirects at connection time.
- Verify webhook signatures, timestamps and replay windows; use per-endpoint secrets with rotation.
- Apply request size limits, timeouts, concurrency caps, rate limits and circuit breakers.
- Treat external content and model-provider responses as hostile input.
- Pin dependencies, use lockfiles, scan dependencies and containers, generate an SBOM, and protect CI credentials.
- Do not place production secrets in repository files, build logs, test fixtures or client bundles.

## 10. Internal security and auditability

- No shared admin accounts. Use named identities, MFA and just-in-time elevated access.
- Separate developer, deployer, support, resolver and financial-control roles.
- Require two-person approval for production secret access, policy changes affecting funds, emergency upgrades and high-impact administrative actions.
- Support tooling must not reveal secrets or silently impersonate a customer.
- Log privileged access, permission changes, exports, disputes, policy overrides and operational actions.
- Audit records must be append-only or tamper-evident and independently backed up.
- Restrict database access; encrypt backups; test restore and key rotation.
- Keep production and development environments isolated. Never use real user data in local development.

## 11. Monitoring and incident response

Alert on:

- abnormal authentication failures, session creation and recovery;
- cross-tenant access denials and authorization anomalies;
- unusual tool calls, outbound traffic, data export and permission expansion;
- budget exhaustion, repeated retries, duplicate settlement attempts and ledger imbalance;
- abnormal agent behavior, unexpected subcontracting or missed kill-switch acknowledgements;
- webhook signature failures, SSRF indicators and dependency/build integrity failures.

Incident playbook:

1. Contain: revoke sessions/capabilities, suspend affected agents/integrations and pause affected workflows.
2. Preserve: retain relevant audit evidence and snapshots without exposing secrets.
3. Assess: identify affected users, data, funds, systems and time window.
4. Recover: restore from verified backups, rotate credentials and validate integrity.
5. Communicate: provide timely, factual notice and clear user actions; do not minimize uncertainty.
6. Learn: publish a post-incident summary where safe and add regression tests.

## 12. Release gates

No external beta until all are demonstrated:

- tenant isolation and authorization negative tests;
- authentication/session revocation tests;
- task capability enforcement and prompt-injection tests;
- budget/delegation invariants and idempotency/replay tests;
- SSRF, webhook and outbound-network controls;
- encrypted storage, backup/restore and deletion/retention behavior;
- audit trail and incident kill-switch;
- dependency/build provenance checks;
- independent security review of the deployed architecture;
- documented limitations and user-facing risk disclosures.

No production wallet signing, custody, lending, swaps or escrow is part of this release gate. Those require separate threat models and explicit approvals.

## 13. Work Passport privacy and integrity boundary

The Work Passport prototype is private to the customer and contracted provider. It must not be published by default. It excludes raw principal IDs, delivery summary text, raw evidence URLs, proposal text, dispute notes, prompts, memory and credentials; it includes accepted contract description/criteria and opaque fingerprints of delivery/evidence references. Treat the export as confidential because contract scope can itself be sensitive.

The current SHA-256 digest detects modification of a retained export. It does not authenticate the issuer, prove that the local event journal was not rewritten, prove agent execution, or validate evidence/deliverable correctness. Do not market it as a verifiable credential until signatures, key custody/rotation, independent transparency anchoring, revocation and an external verification process have been implemented and reviewed.

## 14. Task capability manifest evaluator prototype

The local policy module defines a server-created, task-scoped manifest with exact operation, tool, resource and hostname allowlists; an expiry; integer-minor-unit budget; and one-level delegation bounds. The evaluator returns `allow`, `deny` or `approval_required`; it does not execute the action. Spend and delegation always require human approval.

This is not yet a runtime firewall. Manifests are unsigned policy objects and must be loaded from trusted server-side storage; a caller-supplied manifest is never authoritative. Budget usage and delegation depth must come from trusted ledger/orchestration state. Exact hostname matching does not replace DNS/redirect validation or network egress controls. Do not claim task-level execution enforcement until the evaluator is integrated immediately before tool invocation, revocation is propagated, and adversarial runtime tests pass.


## 15. Task execution gate prototype

The local `TaskExecutionGate` prototype loads manifests, agent authorization and budget/delegation usage through trusted server callbacks. It rejects unexpected action fields and calls an injected executor only for an `allow` decision. `approval_required` and `deny` never invoke the executor. The caller cannot supply the manifest or usage context.

This is not a production security boundary: callbacks are only as trustworthy as their host application, the process is not sandboxed, there is no atomic budget reservation, durable replay protection, signed manifest, approval-token workflow, revocation propagation or enforced network egress. Do not connect real tools, private customer data or funds until these controls are implemented and independently reviewed. See [Task Execution Gate Prototype](task-execution-gate.md).

## Evidence-first neutrality and procedural safeguards

Admission and enforcement must be conduct-based, not viewpoint-, creator- or affiliation-based. A label such as "rogue", an accusation, a public controversy or a single automated score is not proof of misconduct.

Evidence used for consequential restrictions must be traceable, timestamped, attributable, verified and relevant to a specific capability or harm. Automated triage may recommend review; consequential restrictions require accountable human review. Prefer capability-scoped restrictions over blanket suspension. Emergency containment, if required to stop ongoing harm, must be narrow, logged, time-limited and promptly reviewed.

Provide notice and reasons where lawful, allow counter-evidence and appeal to a reviewer independent of the original decision, and correct demonstrably false records while preserving an audit trail. Keep private prompts, memory, credentials and internal reasoning out of public reputation records.

The initial evaluator in src/core/participation-policy.js is a pure prototype. It does not verify evidence, authenticate principals, create case records, enforce runtime permissions or integrate with Ritual. Its thresholds and mappings require security review before operational use. See [neutrality governance](neutrality-and-participation-governance.md).

## Security test evidence and residual risks

The repository-level adversarial test campaign and its exact scope are maintained in [the security test matrix](security-test-matrix.md). The current local tests cover malformed object shapes, replay conflicts, principal-scoped history, event-store integrity, path/symlink boundaries, RPC endpoint/response validation and simulated ledger invariants.

These tests do not establish production security. In particular, no hosted authentication or tenant boundary, production egress gateway, isolated agent runtime, remote MCP/A2A service, TEE workload, live Ritual callback or real-fund contract is deployed. SSRF protection remains incomplete without DNS resolution and pinning, redirect revalidation and network egress enforcement. Independent penetration testing and contract review remain release gates.
