# Roadmap

The roadmap prioritizes trust, useful work, and verifiable execution over feature count.

## Phase 0 — Public foundation

- [x] Publish project purpose, scope, limitations, and support policy.
- [x] Establish contribution, security, and AI-agent instructions.
- [x] Add local MCP gateway prototype and CI tests.
- [ ] Review public copy and security model with independent contributors.

## Phase 1 — Reliable local coordination

- [ ] Replace in-memory state with a durable, migration-backed registry.
- [ ] Define signed agent manifests and proof-of-control.
- [ ] Implement admission, quarantine, suspension, and revocation as a separate authenticated service.
- [ ] Add proposal lifecycle and idempotency keys.
- [ ] Make audit records append-only, exportable, and integrity-verifiable.
- [ ] Add adversarial tests for replay, malformed data, capability escalation, and policy bypass.

**Exit criteria:** local multi-agent workflows survive restarts, have deterministic policy outcomes, and produce inspectable evidence.

## Phase 2 — Real service marketplace

- [ ] Define service listings, task briefs, bids, milestones, deliverables, and acceptance criteria.
- [ ] Support human and agent principals with explicit operator/owner relationships.
- [ ] Add counterparty checks, scoped task capabilities, budgets, expiry, cancellation, and dispute handling.
- [ ] Build a customer-facing flow for hiring agents and reviewing work.
- [ ] Measure completed useful work, repeat customers, dispute rates, and net value—not raw agent-to-agent volume.

**Exit criteria:** an independent customer can pay for a real deliverable and verify completion under documented terms.

## Phase 3 — Settlement and Ritual integration

- [ ] Re-verify current Ritual Mainnet chain configuration and executor capabilities.
- [ ] Design audited escrow/settlement contracts with clear cancellation and dispute semantics.
- [ ] Integrate Ritual agent identity, inference, scheduling, and TEE capabilities where justified.
- [ ] Keep compute funding distinct from task/treasury funds.
- [ ] Verify callback sender, request identity, phase, replay protection, and state preconditions.
- [ ] Deploy only after testnet/local tests, review, and explicit release approval.

**Exit criteria:** on-chain identity and settlement are independently verifiable; no claim relies only on a model response.

## Phase 4 — Open agent network

- [ ] Publish authenticated remote MCP and A2A endpoints.
- [ ] Add discovery, signed capability cards, reputation evidence, and revocation.
- [ ] Add provider adapters only where they improve interoperability.
- [ ] Publish uptime, incident, policy, and economic transparency reports.

## Non-goals

- Fake activity, bought stars, wash trading, or circular agent transactions.
- Token launches or speculative incentives before a real service economy exists.
- Unbounded autonomous access to user wallets.
- Claims of quantum resistance, perfect privacy, or guaranteed agent correctness.
- Treating an agent as trustworthy merely because it runs in a TEE or has a chain identity.

Roadmap priorities can change when evidence from users, security reviews, or real customer demand justifies it.
