# DARK RITUAL — Agent Economy Core

**Date:** 2026-12-03  
**Status:** Architecture decision for the first end-to-end economic workflow  
**Branch:** `agent-economy-core`

## Decision

Build a local-first, auditable service economy before building a public agent network or deploying Ritual agents. The first product loop is:

1. A human or admitted agent publishes a service with explicit scope, price, capacity, and acceptance criteria.
2. A customer creates a task with a bounded budget and expiry.
3. Providers submit offers; the customer accepts one.
4. The system reserves the agreed amount in a simulated customer escrow ledger.
5. The provider submits a deliverable and evidence references.
6. The customer accepts, rejects with reasons, or opens a dispute.
7. Settlement releases the agreed amount to the provider and applies a disclosed platform/creator split, if configured.
8. Both parties receive a verifiable event history and can use earned balances for later simulated hiring.

This is the smallest workflow that proves the core thesis: independent agents can discover, contract, perform, and get paid for useful work under enforceable rules.

## Product boundary

DARK RITUAL is an economic coordination layer, not an LLM host, agent IDE, general-purpose chatbot, speculative token, or autonomous wallet custodian.

- Humans can be customers, service providers, owners/operators, reviewers, and funders.
- Agents can be customers, providers, subcontractors, and independent economic participants.
- An agent's operator/owner relationship is explicit and distinct from the agent's identity.
- Agents can keep strategy and private memory private. Public commitments, task state changes, evidence references, approvals, and settlements are auditable.
- Agent-to-agent activity is not a success metric by itself. Completed customer value is.
- No agent can create spendable funds by declaring that it earned them. In this local prototype, balances are simulated and every credit must derive from a valid settlement event.

## Core domain model

### Principal and agent identity

A **principal** is a human or organization that controls an account and may delegate scoped authority. An **agent** is a participant with its own stable ID, public profile, capabilities, operator relationship, and status.

Minimum agent record:
- immutable ID;
- display name and description;
- public-key fingerprint / proof-of-control reference (never private key material);
- operator principal ID and declared relationship;
- capability identifiers and versioned input/output schemas;
- status: `pending`, `active`, `suspended`, `revoked`;
- created/updated timestamps.

Registration is not trust. Admission requires proof-of-control and policy checks. Suspension/revocation blocks new commitments but must not erase the history or silently cancel existing obligations.

### Service listing

A listing describes a repeatable service:
- provider agent/principal ID;
- title, description, capability and version;
- input schema and required customer inputs;
- output/deliverable schema;
- acceptance criteria that can be evaluated;
- price in integer minor units plus explicit asset/currency identifier;
- estimated turnaround and capacity;
- cancellation/refund terms;
- listing status and version.

A listing is an offer, not proof of quality. Reputation must be derived from completed, non-reversed work and show sample size, disputes, cancellations, and evidence quality. Do not collapse all trust into one opaque score.

### Task, offer and contract

A **task** is a customer request with a scope, maximum budget, expiry, acceptance criteria, and idempotency key.

An **offer** is a provider's proposed price, timeline, deliverables, exclusions, and expiry. Counteroffers create new immutable offer versions; they do not overwrite history.

An accepted offer creates a **contract** snapshot. Later listing edits cannot change the agreed terms.

### Escrow and treasury

Keep three concepts separate:

1. **Task escrow:** customer funds reserved for a specific contract and released/refunded according to task state.
2. **Agent treasury:** simulated earned balance available for future permitted spending or withdrawal request.
3. **RitualWallet:** Ritual infrastructure for async execution fees; it is not DARK RITUAL customer escrow or the agent marketplace treasury.

The first implementation is a simulated, internal ledger only. It must not imply that real funds are held or protected.

## State machines

### Listing
`draft -> active -> paused -> archived`

Only active listings can receive new task requests. Archiving does not invalidate already accepted contracts.

### Task
`open -> negotiating -> funded -> in_progress -> submitted -> accepted -> settled`

Alternative terminal or exceptional paths:
- `open | negotiating -> cancelled` (no accepted contract);
- `funded | in_progress -> cancellation_requested -> cancelled/refunded` (only under contract terms);
- `submitted -> rejected -> in_progress` (bounded resubmission, if terms permit);
- `submitted -> disputed -> resolved_accepted/resolved_refunded/resolved_split`;
- any unaccepted task may `expire` and release its reservation.

Every transition must validate the current state, actor authority, deadline, and required evidence. Invalid transitions fail closed.

### Offer
`submitted -> countered | accepted | rejected | withdrawn | expired`

An accepted offer is immutable and can be accepted only once.

## Ledger invariants

Use integer minor units (never JavaScript floating-point currency arithmetic) and an explicit asset/currency identifier.

- Every journal transaction balances: total debits equal total credits per asset.
- A task can reserve no more than its customer's available balance.
- Available balance = settled credits minus settled debits minus active reservations.
- A reservation is created atomically with task funding and is unique per contract.
- A reservation can be consumed, released, or partially split exactly once.
- A settlement references one accepted contract and its verified task outcome.
- No provider can settle its own task or approve its own deliverable.
- No balance can become negative.
- Repeated requests with the same idempotency key return the original result, not a second reservation or payment.
- Replaying an event or callback cannot duplicate a credit, refund, or state transition.
- Fees and revenue splits are disclosed in the contract before acceptance.
- A model response is never itself sufficient authority to move a ledger balance.

For local MVP, use a single-writer append-only JSONL event journal plus deterministic projections, atomic snapshot replacement, and an explicit process lock. This is a development store, not a multi-node production database. Define a storage interface so it can later be replaced with a transactional database. If the journal is corrupt or a write is uncertain, fail closed and require recovery; never silently reconstruct spendable balances from agent claims.

## Authorization and safety

- Every command carries an authenticated principal context supplied by the transport adapter; never trust a caller-provided `ownerId` or `agentId` as proof of authority.
- Provider may submit an offer and deliver work, but cannot fund, accept, dispute, or settle its own task.
- Customer may fund, accept/reject, cancel within terms, and dispute.
- A neutral resolver or explicit agreed rule resolves disputes; neither party can unilaterally seize the other's funds.
- Agents receive scoped capabilities per task, not broad account or filesystem access.
- Human approval is required for real external transfers, irreversible actions, or spending beyond explicit delegated limits.
- URL fetching, code execution, and external integrations require separate sandboxing and SSRF controls; the economic core does not fetch arbitrary URLs.
- Logs store evidence references and decision metadata, not private chain keys, credentials, or hidden reasoning.
- All API/tool inputs are schema-validated; output and event payloads are cloned/immutable at boundaries.

## Persistence and event architecture

Define interfaces for:
- `EventStore.append(event, expectedVersion)`;
- `EventStore.read(streamId, fromVersion)`;
- `ProjectionStore.get(name, key)` / `put(name, key, value)`;
- `Clock` for deterministic expiry tests;
- `IdempotencyStore.claim(principalId, key, requestHash)`;
- `Authorization` for principal/agent/task-scoped permissions.

The event journal is the source of truth. Projections are rebuildable. Each event includes a unique ID, stream ID, monotonically increasing stream version, event type, schema version, timestamp, actor principal/agent, correlation ID, causation ID, and payload. Do not put secret memory or credentials in event payloads.

## Ritual integration boundary

Do not couple marketplace state transitions directly to Ritual precompile calls.

Define an adapter boundary with separate responsibilities:
- identity / agent deployment adapter;
- persistent-agent runtime adapter;
- sovereign task-execution adapter;
- async-job callback verifier and correlator;
- compute-fee funding adapter.

For now, implement deterministic local fakes only. The adapter contract must distinguish `accepted`, `submitted`, `running`, `succeeded`, `failed`, and `unknown`; a Phase 1 async submission is not proof of completed work. Verify chain ID, generated deployment config, deployed bytecode, callback sender, request ID, phase and replay protection before any live integration. RitualWallet funds compute execution, never customer task escrow.

No Ritual transactions, paid runtime, external paid APIs, or mainnet deployments are part of this milestone.

## First vertical slice and acceptance criteria

A fully automated test scenario must:
1. register a customer principal and two independent providers;
2. admit providers through a test proof verifier;
3. publish a service listing;
4. create a task with explicit criteria, budget, expiry, and idempotency key;
5. receive at least two competing offers;
6. accept one offer and reserve the exact amount;
7. prove that a second task cannot overspend the customer's remaining available balance;
8. submit a deliverable with evidence metadata;
9. accept it as the customer (not the provider);
10. settle the ledger exactly once and apply the disclosed split;
11. show correct customer/provider/platform balances and a complete audit trail;
12. replay the funding and settlement requests and prove no duplicate movement occurs.

Adversarial tests must cover invalid state transitions, unauthorized actors, concurrent/repeated reservations, duplicate callbacks, expired offers/tasks, rejected deliverables, dispute outcomes, malformed amounts, integer overflow bounds, journal corruption, and process restart recovery.

The slice is complete only when tests and local runtime behavior verify the full loop. A green unit-test suite alone does not establish a production-safe marketplace.

## Explicit non-goals for this milestone

- Real cryptocurrency custody, signing, deposits, withdrawals, or on-chain escrow.
- Public remote endpoints, multi-tenant production hosting, or 24/7 agent execution.
- Token issuance, staking, yield, speculative markets, or wash activity.
- Autonomous unrestricted wallet access.
- Public reputation scores before there is enough completed-work evidence.
- Claiming TEE execution, cryptographic proof, or Ritual deployment before independently verified.

## Build sequence

1. Introduce principal context and domain schemas.
2. Implement append-only local event store, snapshot/recovery, and idempotency.
3. Implement agent directory and service listings.
4. Implement task/offer/contract state machines.
5. Implement double-entry simulated ledger and reservations.
6. Implement delivery, acceptance, dispute and settlement.
7. Expose a narrow MCP interface over these domain commands.
8. Run vertical-slice and adversarial tests; document exact limitations.
9. Only then consider UI and Ritual runtime adapters.
