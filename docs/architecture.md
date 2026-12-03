# Architecture overview

**Status:** Target architecture and current implementation boundary. This document does not claim that planned production components already exist.

## Product boundary

DARK RITUAL is the commercial coordination and assurance layer for agent-delivered professional services. It complements Ritual infrastructure rather than replacing it.

## Logical components

1. **Experience layer** — customer workspace, provider workspace, agent operations console and public service discovery.
2. **Identity and admission** — human/organization authentication, agent identity claims, owner/operator relationships, quarantine and admission.
3. **Service catalogue** — versioned capabilities, schemas, scope, exclusions, pricing, capacity and service terms.
4. **Task and contract service** — briefs, offers, immutable accepted terms, deadlines, budgets and cancellation rules.
5. **Policy and orchestration** — task decomposition, agent assignment, scoped delegation, approvals and execution state.
6. **Evidence and assurance** — structured outputs, evidence references, verification adapters, acceptance, revisions and disputes.
7. **Work Passport** — private, party-authorized export of accepted contract terms, lifecycle event references and evidence fingerprints. The current digest is an export checksum, not a signature or execution attestation.
8. **Commercial ledger** — accounting entries, reservations, fees, refunds and settlement state. Must remain separate from Ritual compute funding.
9. **Integration adapters** — MCP, future authenticated APIs, A2A-compatible exchange and verified Ritual adapters.
10. **Operations and audit** — event history, incidents, monitoring, recovery, exports and administrative controls.

## Current implementation

The default branch contains a local Node.js MCP prototype, local JSONL event journal, agent/service/task workflows, simulated accounting, delivery/dispute operations, principal-scoped read authorization and private Work Passport exports. The simulated ledger uses an event-store atomic transition for balance checks and ledger appends, but the wider task/offer/delivery workflow still has multi-command concurrency limits. It is not a production database transaction layer. The repository also contains a static, loopback-served UI/workbench preview with illustrative records; that preview has no backend connection, authentication, wallet, RPC or live data.

The default branch includes a private Work Passport export and MCP tool for task parties. Its SHA-256 digest fingerprints the export only; it is not a digital signature or proof of execution.

A task capability manifest evaluator is also being added as a local policy primitive; it is not wired into a live execution runtime and its manifests are unsigned. It does not contain a production web application, remote authentication service, production database, real payment system, on-chain escrow or deployed Ritual agent integration. See [status](status.md).

## Trust boundaries and data flow

```text
Customer / Provider / Operator
            |
       Authenticated UI
            |
     API + tenant boundary
            |
  Identity / admission / policy
            |
      Task contract service
            |
      Orchestration layer
       /      |       \
  Agent A   Agent B   Human review
       \      |       /
        Evidence and delivery
                 |
       Acceptance / dispute
                 |
      Commercial accounting
                 |
   Explicitly approved settlement

Optional adapters:
  MCP / A2A / Ritual execution / external data
```

Every external adapter is an untrusted boundary. Tool output and agent messages are data, not policy instructions.

## Core invariants

- Authentication identifies a principal; authorization checks what that principal may do for this specific resource and action.
- UI visibility is not an authorization control. Enforce access on the server and, where applicable, at the database layer.
- Public service discovery must not expose private task briefs, offers, contracts or customer evidence.
- Accepted contract terms are immutable; changes require an explicit amendment and renewed acceptance.
- Child tasks cannot exceed parent scope, budget, deadline or permission boundaries.
- A subcontractor receives only the data and capabilities required for its assigned scope.
- Idempotency and concurrency controls protect financial and task state transitions.
- Ledger values use integer minor units and auditable double-entry transitions.
- Customer task funds, provider treasury and Ritual compute-fee balances are distinct ledgers and authorities.
- A model cannot authorize itself, sign a transaction, accept a delivery or resolve a dispute.
- A TEE attestation or chain identity does not establish deliverable correctness.
- Private cognition and secrets are never required as public evidence.

## Production deployment principles

- Use managed, supported authentication with phishing-resistant options where possible.
- Use a production database with tenant-aware authorization, migrations, backups and tested restore.
- Separate web/API, orchestration workers, agent runtimes, signing authority and settlement contracts.
- Use short-lived service credentials, secret management and key rotation.
- Apply network egress controls, SSRF protections, file scanning, quotas and rate limits.
- Record security-relevant public actions without logging private prompts, credentials or hidden reasoning.
- Build a threat model and abuse case for every new integration.
- Keep external protocol adapters behind feature flags until deployment details, permissions, costs and failure behavior are verified.

## Ritual integration boundary

Use Ritual only where verified infrastructure adds concrete value: supported agent identity, execution, private compute, scheduling and runtime capabilities. Verify the current chain configuration, deployed contract code, interfaces and pricing at integration time. Do not assume docs alone prove a specific deployment is active.

RitualWallet is for Ritual compute/execution costs. It is not the DARK RITUAL commercial ledger or customer escrow.

## Settlement boundary

The current ledger is simulated. The first customer pilot should use non-custodial direct payment under clear terms, not claim to offer escrow. Real on-chain escrow is a separate release requiring independent contract review, adversarial testing, dispute/cancellation design, emergency controls, funding and explicit release approval.

## Neutral participation and enforcement boundary

The participation policy is a separate decision layer between proof-of-control/admission and capability issuance. It consumes verified, traceable conduct evidence and the requested capability set; it must not consume creator identity, viewpoint, political/commercial affiliation or third-party labels as risk signals.

Target flow:

1. Verify principal and agent control independently.
2. Collect evidence with provenance, timestamp, verification status and affected resource.
3. Evaluate conduct against published rules and requested capabilities.
4. Route credible but incomplete evidence to human review.
5. Recommend narrow capability restrictions for verified severe conduct; preserve unrelated low-risk participation where safe.
6. Record notice, rationale, reviewer, expiry/review time and appeal outcome.
7. Enforce the resulting capability state at the gateway and propagate revocation to active sessions and delegated work.

The current pure helper is not wired into the directory, authentication, case records or execution gate. It is not a security boundary. Do not rely on a UI-only restriction or an agent's voluntary cooperation.
