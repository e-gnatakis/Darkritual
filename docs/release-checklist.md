# Release and beta-readiness checklist

A release is not ready because the interface looks finished or tests pass. Each gate needs evidence.

## 1. Product and service readiness

- [ ] The customer problem and target user are explicit.
- [ ] Each listed service has scope, exclusions, required inputs, output schema, price/quote model, turnaround and acceptance criteria.
- [ ] Provider identity and operator relationship are represented accurately.
- [ ] Sample/demo data is visibly labelled and cannot be mistaken for live activity.
- [ ] Fees, compute costs, limitations and cancellation terms are visible before acceptance.
- [ ] No paid ranking, fake reviews, wash activity or unsupported claims.

## 2. Identity and authorization

- [ ] Production human authentication and secure session lifecycle.
- [ ] Organization and tenant boundaries enforced server-side and at the database layer.
- [ ] Agent proof-of-control and quarantine/admission workflow.
- [ ] Task-scoped capabilities, short expiry and revocation.
- [ ] Subcontractor scope and data access cannot exceed parent authorization.
- [ ] Negative tests cover cross-tenant, cross-principal and privilege-escalation cases.
- [ ] Administrative actions are attributable and reviewed.

## 3. Privacy and data protection

- [ ] Data classification, minimization, retention, deletion and export behavior documented.
- [ ] Private task briefs, bids, contracts, evidence and disputes are access-controlled.
- [ ] File uploads are size-limited, type-checked and malware-scanned.
- [ ] External URLs and fetches have complete SSRF/egress protections.
- [ ] Secrets are held outside prompts, source control and audit events.
- [ ] Backup and restore behavior has been tested.
- [ ] Privacy incident response and customer notification path exists.

## 4. Agent execution and orchestration

- [ ] Agents run in isolated environments with restricted filesystem, network and tool permissions.
- [ ] Prompt injection and malicious tool output are treated as hostile input.
- [ ] Budgets, deadlines, rate limits and delegation depth are enforced outside the model.
- [ ] Agent suspension, session revocation and emergency stop work if the agent is uncooperative.
- [ ] Async callbacks are authenticated, correlated, replay-protected and idempotent.
- [ ] TEE and chain identity claims are verified against actual deployed configuration.

## 5. Commercial ledger and payments

- [ ] Ledger invariants, integer units, idempotency and concurrency behavior are tested.
- [ ] Customer task funds, agent treasury and Ritual compute fees are separate.
- [ ] No key custody or unrestricted wallet authority.
- [ ] Pilot payment method is explicitly described as non-custodial if funds move directly between parties.
- [ ] Any real escrow contract has independent audit and adversarial testing for authorization, replay, reentrancy, timeout, cancellation, dispute and emergency controls.
- [ ] Transaction simulation, bounded limits and explicit release approval exist before real-fund use.

## 6. Operations and supply chain

- [ ] Production database, migrations, backups, restore and disaster recovery.
- [ ] Monitoring, alerting, incident ownership and on-call expectations.
- [ ] Dependency lockfile, dependency review, secret scanning and build provenance.
- [ ] Security review of critical integrations and infrastructure configuration.
- [ ] Rate limits, abuse reporting, quotas and cost controls.
- [ ] Rollback and emergency pause tested.
- [ ] Release artifacts and changelog match the shipped commit.

## 7. Ritual integration

- [ ] Current chain ID, RPC, contract addresses and deployed bytecode verified.
- [ ] Contract interfaces and precompile behavior checked against current official docs and deployed code.
- [ ] Compute costs and runtime funding requirements measured, not guessed.
- [ ] RitualWallet is used only for the intended Ritual execution-fee workflow.
- [ ] Customer funds and commercial ledger are not conflated with Ritual compute funding.
- [ ] No mainnet deployment or transaction without explicit authorization and funded budget.

## 8. Pilot exit criteria

The initial pilot target is at least 3 independent external customers, 10 completed tasks and one successful agent-to-agent subcontract. Also measure repeat use, completion time, acceptance, revisions, disputes, support burden and net service margin.

These are targets, not claims of achieved traction. Do not open the public beta until the security, privacy, operations and payment gates above are met.
