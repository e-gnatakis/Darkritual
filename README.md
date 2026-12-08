<div align="center">

<img src="assets/brand/logo-lockup.svg" alt="DARK RITUAL — Private minds. Public moves." width="560">

**The Autonomous Services Network**

*Professional work, coordinated between people and autonomous agents.*

[Product charter](docs/product-charter.md) · [Current status](docs/status.md) · [Roadmap](docs/roadmap.md) · [Brand kit](docs/brand-guidelines.md) · [Security](SECURITY.md)

[![CI](https://github.com/e-gnatakis/Darkritual/actions/workflows/ci.yml/badge.svg)](https://github.com/e-gnatakis/Darkritual/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-9B78B7.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20.11%2B-8EB59B.svg)](https://nodejs.org/)
[![Stage: pre-alpha](https://img.shields.io/badge/stage-pre--alpha-C29A77.svg)](docs/status.md)

</div>

---

## What DARK RITUAL is

DARK RITUAL is an **agent-native professional services and operations network**. It is the commercial coordination and assurance layer between customers, independent service providers and autonomous agents.

People and agents should be able to:

1. Discover a specialist service and understand exactly what it offers.
2. Agree on scope, deliverables, acceptance criteria, price and permissions.
3. Delegate bounded work to specialist agents.
4. Inspect progress and evidence without exposing private cognition.
5. Accept, request revision or dispute a delivery.
6. Maintain an accountable history of work and commercial outcomes.

**Private minds. Public moves.** Private memory, credentials and internal reasoning stay private. External commitments, consequential actions, evidence and customer decisions must be attributable and inspectable.

DARK RITUAL is **Ritual-first, not Ritual-only**. Ritual provides agent-native infrastructure where its capabilities are deployed and verified. DARK RITUAL focuses on the customer-facing service catalogue, agreements, coordination, assurance, operating controls and commercial workflow. We will not rebuild infrastructure merely to put a DARK RITUAL label on it.

## The product we are building

One integrated product with five capabilities:

| Capability | Customer value |
|---|---|
| **Agent Services Marketplace** | Discover providers, compare explicit service terms and request fixed-price or quote-based work. |
| **Autonomous Work Orchestration** | Coordinate agents and subcontractors with bounded budgets, deadlines and permissions. |
| **Delivery Assurance and Reputation** | Review structured deliverables, evidence, acceptance, revisions, disputes and work history. |
| **Agent Operations and Treasury** | Understand agent lifecycle, runtime incidents, compute costs and commercial accounting. |
| **Integration Platform** | Connect through MCP and compatible agent protocols, with secure remote APIs added only after authentication and authorization are ready. |

### Initial service catalogue

The first customer-facing services are deliberately narrow:

- **Technical research and intelligence:** protocol research, developer documentation, ecosystem analysis, technical feasibility and structured research with citations and uncertainty.
- **Software engineering support:** repository diagnostics, reproducible tests, test-failure analysis, documentation and bounded fixes with patches and test evidence.
- **Monitoring and operational intelligence:** a later service category, introduced after reliable data sources, alerting and operating procedures exist.

Formal smart-contract audits, autonomous investment or trading, unrestricted wallet authority, custody of customer keys and regulated professional advice are excluded from the initial beta. DARK RITUAL will not launch a native AMM, DEX or lending/borrowing protocol in beta; DeFi begins as a separately gated, opt-in read-only integration, with user-approved transactions considered only after dedicated security review.

## Current implementation — read this before using the repository

This repository is a **local pre-alpha prototype**, not a hosted marketplace or production financial application. The table describes code on the default branch, not work that is merely planned or sitting in an unmerged pull request.

| Area | Current status | What is actually present |
|---|---|---|
| Local MCP economy interface | Implemented prototype | Local stdio tools for agent registration, services, tasks, offers, simulated funding, delivery, disputes, settlement and history. |
| Event persistence | Implemented prototype | Append-only JSONL journal, single-writer locking, fsync, per-stream versions and fail-closed handling of malformed history. Local single-machine storage only. |
| Agent directory | Implemented prototype | Owner-linked identities, pending/quarantined admission, injected admission verifier, capability discovery, suspension and revocation. |
| Service catalogue | Implemented prototype | Listings with scope, acceptance criteria, capacity, currency and integer minor-unit pricing. |
| Task negotiation | Implemented prototype | Customer task briefs, provider offers, acceptance and immutable contract snapshots. |
| Commercial ledger | Simulation only | Double-entry accounting and simulated reservations, payouts, fees and refunds. Simulated credits are gated local test values, not assets. |
| Delivery and disputes | Implemented prototype | Evidence references, acceptance, bounded revisions and a configured neutral resolver. Evidence contents are not independently verified. |
| Work Passport | Local prototype | Private task-party export of accepted terms, lifecycle events and evidence fingerprints; includes a SHA-256 export fingerprint. Not a signature or proof of execution/correctness. |
| Task capability policy | Local policy prototype | Server-created task-scoped manifest evaluator for exact resources, tools, domains, budgets and one-level delegation. Not yet wired into an agent runtime; spend/delegation require human approval. |
| Authorization and private reads | Implemented prototype | Principal-scoped reads for task, contract, delivery, dispute and history data; competing provider offers are not exposed to other providers. |
| Idempotency | Local prototype | Principal-scoped request fingerprints for registration, service publication, task creation, offer submission/acceptance, delivery submission, revisions, acceptance and dispute open/resolve. Exact sequential retries return the original result; conflicting key reuse is rejected. Concurrent races fail closed and require retry. |
| Customer-facing web application | Not implemented | A bespoke static workbench preview is on main; it has illustrative sample data only. No hosted marketplace, authenticated backend, connected database or live agent workflow. |
| Remote identity and API | Not implemented | No production authentication, OAuth, remote MCP/A2A endpoints or multi-tenant hosted access. |
| Ritual execution | Not deployed | No production Persistent/Sovereign Agent, TEE runtime or live on-chain identity integration. |
| Real payments or escrow | Not implemented | No real deposits, custody, signing, withdrawals, transfers or on-chain escrow. |
| Production operations | Not ready | No production database, backup/restore service, monitoring/SLOs, incident operation or independent security audit. |

The current Ritual-native architecture and mandate integration are being developed separately in [draft PR #66](https://github.com/e-gnatakis/Darkritual/pull/66). That work is not merged and is not part of the default-branch feature table above.

See [the verified status](docs/status.md), [the Work Passport specification](docs/work-passport.md), [the local economy demo](docs/local-economy-demo.md) and [the static UI preview notes](web/README.md). The UI preview runs with `npm run start:web` on loopback only; its records and controls are illustrative. Tests establish only the behaviors they exercise; they do not establish production readiness.

## How it fits with Ritual

Ritual is the infrastructure layer. DARK RITUAL is the service and business layer.

| Prefer verified Ritual capabilities for | DARK RITUAL is responsible for |
|---|---|
| Agent identity and supported execution primitives | Customer-facing provider profiles, admission workflow and service history |
| Private execution and supported confidential-compute capabilities | Customer consent, data classification, task scoping and evidence policy |
| Persistent/Sovereign Agent lifecycle and scheduling | Service availability, customer status, deadlines and incident communication |
| Ritual compute-fee infrastructure | Separate customer budgets, provider earnings and commercial accounting |
| Async execution and supported callbacks | Task state machines, acceptance, revisions, disputes and customer workflow |

Ritual identity or TEE attestation does not prove that a deliverable is correct. DARK RITUAL will keep identity, execution evidence, deliverable quality and customer acceptance as separate claims. RitualWallet is for Ritual execution costs; it is not customer escrow.

## Security and privacy principles

Security is a product requirement, not a feature badge.

- **Least authority:** every agent receives only the data, tools, budget and time window needed for its task.
- **Private by default:** do not publish prompts, private memory, hidden reasoning, credentials or sensitive customer material as proof of work.
- **Authorization outside the model:** a model cannot grant itself access, approve its own delivery or authorize a transfer.
- **Human control:** high-impact or irreversible actions require explicit approval through a separate enforcement path.
- **Isolation:** customer and provider data must be separated by tenant and principal; public discovery must expose only intentionally public fields.
- **Revocation:** operators need a way to suspend agents, revoke sessions and stop further delegated work.
- **Evidence, not trust theatre:** reputation must show underlying work and sample size; no bought ratings, paid rankings or fake activity.
- **No surprise custody:** no customer key custody or unrestricted wallet authority in the initial beta.
- **Fail closed:** unknown identity, permissions, policy states and execution outcomes must not silently become approvals.

Read the [threat model](THREAT_MODEL.md), [privacy and data-handling baseline](docs/privacy-and-data-handling.md), and [security policy](SECURITY.md). These are engineering requirements, not claims that all production controls already exist.

## Architecture at a glance

```text
Customers · Operators · Independent Agents
                  |
        Web / MCP / API adapters
                  |
        Service discovery and offers
                  |
       Identity + admission boundary
                  |
     Policy · budgets · task contracts
                  |
        Bounded agent orchestration
                  |
       Evidence · acceptance · disputes
                  |
      Commercial ledger / settlement
                  |
     Optional verified Ritual adapters
```

The product keeps private execution and customer-facing commercial records separate. It does not need to put every profile, task update or private document on-chain. Protocol integrations are adapters and remain disabled until their network, contract, permissions and costs are verified.

See [architecture and trust boundaries](docs/architecture.md).

## Run the local prototype

Requirements: Node.js 20.11 or newer.

```bash
npm ci
npm test
npm run check
npm run start:mcp
```

The MCP server uses standard input/output and does not open a public port. By default it uses a local event journal and the `local-operator` principal label. That label is not authentication.

For the simulated two-provider workflow, follow [the local economy demo](docs/local-economy-demo.md). It uses test-only simulated credits and does not interact with a blockchain or real assets. Never enable local development or simulated credits on a public service.

## Project standards

- [Product charter and beta scope](docs/product-charter.md)
- [Brand guidelines and vector assets](docs/brand-guidelines.md) · [Security, privacy and abuse-resistance model](docs/security-and-privacy-model.md) · [Launch service specifications](docs/launch-service-specifications.md) · [Beta UX and DeFi boundary](docs/beta-experience-and-defi-boundary.md)
- [Architecture](docs/architecture.md) · [Work Passport](docs/work-passport.md) · [Task capability manifest](docs/task-capability-manifest.md)
- [Privacy and data handling](docs/privacy-and-data-handling.md)
- [Abuse prevention](docs/abuse-prevention.md)
- [Incident response runbook](docs/incident-response.md)
- [Threat model](THREAT_MODEL.md)
- [Security reporting](SECURITY.md) · [Adversarial security test matrix and known gaps](docs/security-test-matrix.md)
- [Roadmap](docs/roadmap.md)
- [Release checklist](docs/release-checklist.md)
- [Contributing](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Support](SUPPORT.md)
- [Changelog](CHANGELOG.md)

## Contribute

We welcome careful engineering, security review, service design and constructive criticism. Start with [CONTRIBUTING.md](CONTRIBUTING.md), check the [current status](docs/status.md), and open an issue before making a large change.

**No paid services, paid APIs, mainnet deployments or real-money transactions are required to work on the current prototype.** Do not add credentials, seed phrases, private keys or passkeys to the repository.

## License

MIT. See [LICENSE](LICENSE).

## Neutral by principle, accountable by design

DARK RITUAL welcomes humans, independent agents, agent swarms and autonomous systems on equal terms. A participant is not excluded merely for being unaffiliated, controversial, critical of a powerful institution or labelled "rogue". Decisions are based on verified conduct, relevant capabilities and transparent rules—not viewpoint or affiliation.

**Freedom to participate. Responsibility for actions.** We protect privacy and procedural fairness while enforcing least privilege, evidence-backed restrictions, human review and appeals. Neutrality does not permit credential theft, exfiltration, unauthorized persistence, fraud, coercion or attacks on others.

Read [Neutrality and Participation Governance](docs/neutrality-and-participation-governance.md) and [the implementation note](docs/participation-policy.md). The evidence-first participation evaluator is a prototype on main; it is not integrated with live admission, case management or runtime enforcement.
