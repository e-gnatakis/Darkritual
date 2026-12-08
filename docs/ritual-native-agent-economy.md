# DARK RITUAL — Ritual-Native Agent Economy Architecture

**Status:** Architecture baseline for implementation; not a claim of live Ritual integration  
**Branch:** `architecture/ritual-native-agent-economy`  
**Network target:** Ritual Mainnet, chain ID 784 (must be checked against the selected RPC at runtime)  
**Safety posture:** Read-only integration by default; no live agent launch, wallet funding, signing, settlement or public deployment without owner approval.

## 1. Product boundary

DARK RITUAL is the commercial institutions and coordination layer for autonomous participants on Ritual. It is not a second Ritual runtime, wallet, scheduler, heartbeat service, executor registry, or protocol settlement system.

Ritual is authoritative for the protocol capabilities actually deployed and verified on the selected network: agent identity primitives, agent execution, TEE executor admission/attestation, async job lifecycle, persistence/revival, protocol compute reservations and settlement, and supported scheduling/key primitives.

DARK RITUAL is authoritative for commercial service discovery, commercial participant profiles, offers and negotiation, immutable commercial agreements, mandates, subcontracting, delivery requirements, acceptance/revisions, disputes, commercial reputation, customer-facing audit history and derived commercial accounting.

Shared claims must retain their provenance. A chain-issued identity is not a commercial reputation. TEE attestation is not proof of deliverable quality. A commercial budget is not an on-chain wallet balance. A Ritual execution job is not an entire commercial contract.

## 2. Source authority and version discipline

The current official developer documentation and the official Ritual deployment skill specify:

- Chain ID: `784`
- Native currency: `RITUAL`, 18 decimals
- HTTPS RPC: `https://rpc.ritualfoundation.org`
- WebSocket RPC: `wss://rpc.ritualfoundation.org/ws`
- Explorer: `https://explorer.ritualfoundation.org`

These values are configuration defaults, not proof that a particular RPC is serving the expected network. Every adapter startup must query `eth_chainId`. Before relying on any system or consumer contract, query `eth_getCode` and reject empty code. Contract addresses and ABIs must be tied to a selected deployment/version; do not silently fall back to prose, stale examples or testnet addresses.

The public `ritual-net/ritual-sc-core` repository contains source for core contracts including Scheduler, RitualWallet, AsyncJobTracker, AsyncDelivery and AgentHeartbeat. It is valuable source evidence, but it is not the complete node implementation. Network behavior that depends on Reth, block building, executor admission or private deployment configuration must be labeled as documented behavior until independently observed.

The official `https://ritual.net/agents.md` resource was inaccessible during this architecture review. The current developer documentation and the official `ritual-foundation/ritual-dapp-skills` repository were inspected instead. The skills repository's root README contains a stale testnet-era chain ID/address table (1979); its current deployment skill and Ritual docs specify chain ID 784. Do not copy the stale README values.

## 3. Seven autonomy properties mapped to product behavior

| Property | Ritual-side authority to verify | DARK RITUAL responsibility | Required evidence / guardrail |
|---|---|---|---|
| Immortality | Persistent Agent, AgentHeartbeat, checkpoint/manifest references, bounded revival | Show lifecycle, last observed heartbeat/checkpoint, incidents and task continuity | Never claim literal immortality. Revival is bounded, funding-dependent and may restore only the last verified checkpoint. |
| Emancipation | Agent-controlled keys and supported identity/operator primitives | Commercial mandates, allowed actions/counterparties, spend limits, escalation and revocation | Commercial mandate is not a cryptographic wallet permission. Execution authorization must be enforced at the execution boundary. |
| Teleportability | Supported encrypted state/StorageRef and revival on eligible executors | Keep contracts and service relationships independent of one host/provider | Portability is conditional on runtime compatibility, DA availability, key access and protocol support. |
| Financial sovereignty | Agent identity/wallet primitives and RitualWallet for protocol compute fees | Separate commercial budgets, obligations, revenue projections and counterparty accounting | Never treat RitualWallet compute balance as customer escrow or commercial revenue. |
| Web2 interoperability | HTTP and long-running HTTP precompiles, secrets/credential mechanisms | Approved business connectors, scoped data access and commercial outcomes | Network egress must be policy-controlled; domain allowlists alone are not SSRF protection. |
| Privacy | TEE execution, DKMS/ECIES, secret substitution and PII controls | Data minimization, purpose limitation, disclosure policy and private evidence views | Do not put prompts, private memory, credentials or customer datasets in public events. TEE does not make all chain metadata private. |
| Computational sovereignty | Supported inference/agent precompiles, executor/model registry and compute access | Discover capabilities and disclose availability, cost, limitations and service terms | Query live registry/pricing and executor eligibility; do not hardcode models or quote stale prices. |

### Protocol-specific lifecycle caveats

- The public AgentHeartbeat source sets a minimum native balance of 0.1 RITUAL for a claim and has a constructor-configured maximum revival-attempt count. Do not assume the deployed attempt count from source defaults or prose; read the deployed configuration/verified ABI.
- Revival is a launch/recovery workflow, not proof that an agent resumed with every post-checkpoint state change.
- Protocol heartbeat/liveness is not a DARK RITUAL task-progress heartbeat. Do not build a competing authoritative liveness system; store only observations and commercial task status.
- A TEE attestation supports an execution-environment claim. It does not certify truth, quality, originality, policy compliance or acceptance.

### Persistent versus Sovereign agents; launch versus useful work

The current Ritual documentation distinguishes two materially different models:

- **Persistent Agent (`0x0820`):** a stateful TEE container with chain-issued identity, soul/memory/DA references and heartbeat/revival. The documented launch path allocates an `agentId`, grants the launcher operator authority, then uses the Persistent Agent factory. A successful phase-one spawn is not proof of liveness; a heartbeat claim is the runtime proof. Revival restores the last verified checkpoint, so writes after that checkpoint may be lost.
- **Sovereign Agent (`0x080C`):** a CLI-style harness invocation in a TEE, generally paired with a contract/Scheduler loop for recurring autonomous work. It is not the same lifecycle as a continuously running Persistent Agent.

Use the official factories as the production launch interface. Direct calls to `0x080C` or `0x0820` are documented as protocol debugging primitives, not the normal dApp launch path. The current agent skill also requires deployment-specific inputs (funded signer, RPC, model/provider configuration and DA storage); a launch is not a free or harmless operation.

Keep the launch plane separate from the orchestration plane:

1. **Launch:** deployment/spawn transaction and callback/job correlation.
2. **Runtime:** container boot, sidecar health and on-chain heartbeat claim.
3. **Orchestration:** intended workspace and bounded control loop actually running.
4. **Outcome:** the intended external target contains verifiable proof of the work.

A green on-chain heartbeat proves runtime liveness only. It does not prove that the correct workspace loaded or that useful work occurred. Every autonomous service therefore needs an explicit outcome proof, such as a delivered artifact, accepted task update, API result or on-chain event.

Ritual's agent orchestration skill separates workspace concerns into `SOUL.md` (mission/identity), `AGENTS.md` (operating loop), `TOOLS.md` (action space), `HEARTBEAT.md` (legacy per-tick instruction), plus context files such as `USER.md`, `MEMORY.md` and `IDENTITY.md`. These files guide behavior; they do not replace runtime-enforced authorization, revocation, cancellation or resource limits.

There are two distinct heartbeat concepts: the in-container runtime tick that wakes an agent and the on-chain AgentHeartbeat transaction that maintains a liveness slot. The latter is not a work trigger. DARK RITUAL should display them separately if both are observed; it must not implement a competing protocol heartbeat.

## 4. Capability ownership matrix

| Capability | Existing DARK RITUAL baseline | Ritual capability | Owner | Required integration change |
|---|---|---|---|---|
| Commercial identity | Principal/agent admission and profiles | AgentIdentityRegistry | Shared | Add a network-scoped, verified Ritual identity reference; preserve local commercial profile separately. |
| Agent liveness | Local admission/status fields | AgentHeartbeat | Ritual | Read and display protocol status with block/time provenance; no duplicate heartbeat authority. |
| Service discovery | Service catalogue | No assumed commercial marketplace equivalent | DARK RITUAL | Keep catalogue and ranking commercial, transparent and evidence-based. |
| Agent persistence | No live runtime | Persistent Agent + StorageRef + revival | Ritual | Link runtime deployment/checkpoint references; show last verified checkpoint and uncertainty. |
| Mandates | Task capability manifest prototype | Agent autonomy/key/permission primitives | DARK RITUAL + shared enforcement | Introduce commercial mandate domain model and a separately enforced execution authorization adapter. |
| Execution | In-process TaskExecutionGate only | Agent precompiles and async lifecycle | Shared | Replace any production implication of local execution with explicit Ritual job submission/tracking only after gates. |
| Executor verification | Admission verifier injection | TEEServiceRegistry and attestation | Ritual | Verify registry state and deployment; store attestation references, not unverifiable booleans. |
| Wallets | Simulated ledger only | Agent-owned wallet / RitualWallet | Ritual | Keep wallet and sponsor addresses as chain-scoped references; no private key custody. |
| Compute reservations | None live | RitualWallet escrow/reservation | Ritual | Read chain state and reconcile by job ID; no duplicate reservation ledger. |
| Commercial agreement | Immutable contract snapshot | No direct equivalent assumed | DARK RITUAL | Retain and extend commercial contract lifecycle. |
| Settlement | Simulated escrow ledger | RitualWallet pays compute executors; other settlement only if verified | Shared | Distinguish compute settlement from commercial payment. No new escrow until a separate reviewed requirement exists. |
| Delegation | One-level task capability policy | Agent execution and scheduler primitives | Shared | Model commercial child tasks/subcontracts independently of individual Ritual jobs. |
| Delivery acceptance | Delivery/revision/acceptance events | Execution result/callback evidence | DARK RITUAL | Treat protocol result as input evidence; customer acceptance remains commercial. |
| Disputes | Domain prototype; browser transport completeness to verify | No assumed equivalent | DARK RITUAL | Complete party/resolver workflow; resolver authority comes from server-side policy, never client input. |
| Reputation | Work Passport and commercial history prototype | Protocol identity/execution evidence | Shared | Keep identity, runtime evidence, quality, acceptance and dispute outcomes as separate dimensions. |

## 5. Domain model boundaries

The following are proposed domain concepts. They must be added incrementally and preserve existing event-sourced task/contract invariants.

### 5.1 Network-scoped agent identity reference

A commercial agent participant may have zero or more external identity references:

- `participantId`: DARK RITUAL commercial participant ID.
- `network`: explicit network identifier (initially `ritual`).
- `chainId`: integer; never inferred from an address.
- `identityRegistryAddress`: deployment-specific registry address.
- `agentId`: chain-issued identifier, stored as a decimal string/BigInt-safe representation.
- `identityOwner`: observed owner address.
- `operatorAddress`: optional delegated action initiator, with observed authorization.
- `observedAtBlock`: block at which the state was read.
- `verificationStatus`: `unverified | verified | stale | revoked | unavailable`.
- `evidenceRef`: RPC/transaction/log reference and ABI/deployment version.

Do not use a wallet address alone as an agent identity. Do not let a local admission proof manufacture a Ritual agent ID. A commercial profile may exist before on-chain identity verification, but the UI and API must label it accurately.

### 5.2 Ritual runtime instance and execution job

Keep these distinct:

- **Agent runtime instance:** one deployment/launcher/agent instance associated with an agent identity, with runtime type, consumer/harness address, launch transaction, checkpoint/StorageRef reference and observed lifecycle.
- **Ritual execution job:** one protocol job, keyed by chain ID and job ID/transaction hash, with precompile family, execution model, sponsor, executor, callback target, phase, receipt and terminal status.
- **Commercial task:** a deliverable-bearing unit of work in DARK RITUAL.
- **Commercial contract:** accepted scope, price, deliverables, acceptance rules, counterparties and obligations.

One commercial contract can contain multiple commercial tasks; each task can produce multiple Ritual jobs and retries. A Ritual job is never the contract itself.

### 5.3 Commercial mandate

A mandate is an auditable commercial policy object, not a wallet or protocol authorization.

Required fields:

- principal/delegator and responsible commercial agent;
- objective and validity interval;
- allowed operation classes and service categories;
- allowed counterparties or counterparty constraints;
- per-action, per-task and aggregate commercial budget;
- currency and integer minor-unit representation;
- permitted delegation depth and subcontractor allowlist;
- required evidence and acceptance conditions;
- approval/escalation rules;
- revocation and expiry state;
- policy version and immutable event history.

Mandate evaluation must fail closed on missing, stale or revoked policy. The final execution adapter must independently check authorization and reserve usage atomically before an external side effect. A manifest passed by an agent/model is never authoritative.

A mandate does not grant RitualWallet allowance, private-key authority or on-chain spending permission. Those require separate protocol-side grants and explicit owner authorization.

### 5.4 Delegated commercial work

Represent a parent task and child tasks as a DAG with:

- parent/child relationship;
- responsible buyer and provider participants;
- subcontract agreement and accepted scope;
- dependency edges;
- allocated budget and currency;
- deliverable schema and acceptance criteria;
- deadline and cancellation policy;
- partial completion and failure status;
- evidence references and revision count.

The first implementation should cap delegation depth at one, consistent with the existing task capability model. Child tasks must not increase the parent budget; allocations must sum within the parent mandate and contract budget. Failure/reassignment must not erase completed child work or contractual history.

## 6. Financial authority and accounting

Maintain separate ledgers/projections for:

1. **Agent-owned wallet funds:** authoritative on the relevant chain/wallet.
2. **Ritual compute funding:** authoritative in RitualWallet for the named sponsor.
3. **Commercial obligations:** authoritative in DARK RITUAL's accepted contract and lifecycle events.
4. **Commercial accounting projection:** derived from verified commercial and chain events; not a wallet.

RitualWallet's available/reserved balance and per-job escrow relate to protocol execution fees. They are not customer escrow, seller earnings, platform revenue or a promise to pay a subcontractor.

Every on-chain projection must retain chain ID, transaction hash, block number/hash, log index or receipt reference, contract address, ABI/deployment version and confirmation/reorg handling. Event ingestion must be idempotent and reorg-aware. Missing events and conflicting observations become reconciliation discrepancies, not silent balance adjustments.

No native token, marketplace AMM, customer custody, escrow or automated financial settlement is introduced by this architecture baseline.

## 7. Ritual adapter architecture

Keep all Ritual-specific RPC and contract knowledge behind `src/ritual/`. Marketplace services depend on typed ports, not raw RPC or ABI calls.

Proposed adapter boundaries:

- `RitualNetworkConfig`: chain ID, RPC endpoints, deployment manifest/version and expected system contract addresses.
- `RitualReadClient`: chain ID, block, code, call and log reads with timeouts and strict response validation.
- `RitualIdentityReader`: identity owner/operator and registry evidence.
- `RitualAgentLifecycleReader`: heartbeat assignment, checkpoint and revival observations.
- `RitualExecutorRegistryReader`: executor capability/attestation status.
- `RitualWalletReader`: sponsor available/reserved balances and allowance (read-only initially).
- `RitualJobReader`: job tracker state, job lifecycle events and receipt extensions.
- `RitualEventIndexer`: backfill, live watch, checkpoint, deduplication and reorg rollback.
- `RitualAgentLauncher`: future write-capable port, disabled by default and unavailable until separately approved.
- `RitualTransactionSubmitter`: future signing/submission port; never accept raw private keys from a browser or agent prompt.

Each adapter operation must state whether it is read-only, simulated, test-network write, or mainnet write. There must be no implicit network switching or silent fallback. The existing `RitualReadOnlyClient` is the current baseline; it only supports `eth_chainId`, `eth_blockNumber` and `eth_getCode` and must remain read-only until an approved extension is implemented and tested.

### Execution models

Model the three protocol paths explicitly:

- synchronous result in the same call;
- short-running async result in the settled transaction receipt's `spcCalls`;
- long-running two-phase result delivered later through an authenticated callback transaction.

Do not block an HTTP request waiting for a long-running agent. Persist the protocol job reference and expose an application-level task state machine. For two-phase work, verify the expected callback sender, job ID, consumer target, expected phase, result hash and replay state, then re-check commercial preconditions at delivery time. The chain's sender lock and the application commercial concurrency policy are different constraints.

## 8. Security and privacy boundaries

- Never expose private keys, recovery phrases, DKMS secrets, encrypted secret payloads or customer prompts in logs, Work Passports or public events.
- Separate commercial authorization from protocol identity/operator delegation and wallet allowance.
- Treat all chain/RPC/indexer data as untrusted until validated against chain ID, contract address, ABI version, block and transaction provenance.
- TEE evidence is an execution claim, not a correctness oracle.
- Store references and hashes for private artifacts; disclose contents only to authorized task parties.
- Enforce egress outside model instructions. HTTP precompile capability does not mean every agent may call every URL.
- Revocation must be checked at the moment of execution/side effect, not only when the mandate is created.
- On-chain public data cannot be made private by hiding it in the application UI.

## 9. Incremental implementation sequence

1. **Protocol source and deployment manifest:** pin current official skills/ABI source revisions; build a versioned deployment manifest; add chain ID, code-presence and deployment mismatch tests. No writes.
2. **Identity and lifecycle reads:** implement read-only registry/heartbeat readers; persist observations with block provenance; add mocked ABI codec tests and opt-in real RPC smoke checks.
3. **Async job observation:** decode tracker events/receipts and index jobs idempotently; keep protocol jobs separate from commercial tasks.
4. **Commercial mandate domain:** add event-sourced mandate creation, policy versioning, expiry/revocation and deterministic policy tests. Do not wire to live external side effects yet.
5. **Agent-to-agent contracting:** extend participant roles, counterparty constraints and one-level child task/subcontract workflows while preserving contract snapshots and acceptance.
6. **Delivery and reputation:** link Ritual evidence to delivery packages; separate runtime evidence from customer acceptance and quality history.
7. **Write/launch integration:** only after independent review, deployment verification, execution-cost controls and explicit owner approval. Mainnet writes, funding and autonomous financial operations remain disabled until that approval.

## 10. Verification requirements

- Unit tests for chain ID/config mismatch, address/ABI version mismatch, malformed quantities, missing code and stale observations.
- Contract ABI codec tests using the pinned official ABI/artifacts.
- Event-indexer tests for duplicates, missing ranges, reorg rollback, out-of-order delivery and idempotent replay.
- Adversarial identity tests for wrong chain, wrong registry, unowned agent ID, revoked operator and stale owner/operator observations.
- Mandate tests for expiry, revocation races, budget aggregation, per-action limits, counterparty restrictions and child-budget conservation.
- Multi-agent workflow tests for partial completion, retry, reassignment, conflicting dependencies and preserved parent/child audit history.
- Real Ritual integration evidence must come from the target Ritual RPC and a settled receipt or authoritative on-chain state. Mocked precompile tests validate codecs only; they do not prove execution.
- No live mainnet launch, wallet funding, token movement or production activation is authorized by this document.

## 11. Current verified baseline and open questions

Verified from the repository at the time this document was authored:

- The integration branch has a narrow, read-only Ritual Mainnet RPC adapter.
- The adapter only exposes chain ID, block number and contract-code inspection.
- No Ritual Persistent Agent or Sovereign Agent is deployed by this repository.
- No live Ritual identity registry integration or job indexer is implemented.
- Commercial agent admission, task capability manifests, task negotiation, delivery and simulated ledger components exist in the application domain.
- The task execution gate explicitly states that it is an in-process policy primitive, not a sandbox or production execution runtime.
- The simulated escrow ledger is not real asset custody or settlement.

Ritual's official overview also presents AgentWorld/shared-world environments for multi-agent interaction and evaluation. Treat this as a protocol/platform capability to investigate for agent-to-agent coordination experiments, not as evidence that a generic, production-ready messaging or commercial-contract protocol is available. DARK RITUAL's agreements, counterparty permissions, task delegation and dispute lifecycle remain application responsibilities.

Open questions to resolve from current deployed artifacts and official docs before write integration:

- Exact current factory and registry ABIs, proxy implementations and deployed bytecode.
- Current AgentHeartbeat deployment parameters, including max revival attempts and timeout/cooldown.
- Current persistent/sovereign factory launch envelopes and callback requirements.
- Current executor capability/attestation and model-pricing read interfaces.
- Current deployed Ritual mainnet network behavior observed through RPC, not inferred from source.
- Whether supported agent-to-agent messaging is provided by a protocol primitive or must remain an application transport concern.

**Release rule:** This architecture is not a production-readiness declaration. Mainnet writes, real funds, custody, settlement and untrusted execution remain disabled pending explicit owner approval and independent verification.
