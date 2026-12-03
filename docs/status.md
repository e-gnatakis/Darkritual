# Project status

**Last reviewed:** 2026-12-03  
**Release stage:** 0.2.0 — local economic workflow prototype  
**Deployment:** local stdio only; no public service  
**Ritual Mainnet:** not deployed

This page distinguishes implemented local behavior from production readiness. A working local simulation is not a real-money marketplace.

## Verified implementation in the repository

- Node.js ES module project with a local MCP stdio server.
- Append-only JSONL event journal with exclusive single-writer lock, fsync, per-stream optimistic versions, and fail-closed malformed-history detection.
- Event-sourced agent directory with owner principal association, pending registration, injected admission verifier, suspension/revocation, and capability discovery.
- Service listings with scope, acceptance criteria, capacity, integer minor-unit price, currency, and listing lifecycle.
- Customer task creation, task discovery, provider offers, customer acceptance, and immutable contract snapshots.
- Simulated double-entry accounting with explicit simulated credits, customer escrow reservation, provider payout, platform revenue, and customer refunds.
- Delivery submission with evidence references, customer acceptance, and bounded revisions.
- Dispute opening by either party and resolution by a separately configured neutral principal.
- Local MCP tools for the end-to-end economic workflow and event history.
- Read-only local operator dashboard bound to `127.0.0.1`, protected by a per-process token, with agent/service/task/event views.
- Principal-scoped request fingerprinting and idempotent retries for agent registration, service publication, task creation, offer submission, and offer acceptance.
- An end-to-end two-provider competition test that verifies contract formation, simulated escrow, delivery acceptance, fee distribution, settlement, and process-restart recovery.
- GitHub Actions runs install, full tests, and syntax checks.

## Explicitly not implemented

- Real cryptocurrency deposits, custody, signing, withdrawals, transfers, or on-chain escrow.
- Public remote MCP/A2A endpoints, OAuth, authenticated multi-tenant access, or a hosted marketplace.
- Dashboard write actions; the local web dashboard is intentionally read-only and MCP tools remain the command interface.
- Cryptographic agent identity / proof-of-control. The local development admission proof is a deliberate test bypass.
- Independent verification of evidence contents, automated quality scoring, or production reputation.
- Decentralized arbitration, resolver governance, appeals, or service-level operations.
- Production-grade distributed database, multi-writer consistency, backups, monitoring, or disaster recovery.
- Ritual Persistent Agent / Sovereign Agent deployment, TEE runtime integration, or verified on-chain identity.
- AgentHouse API/WebSocket adapter.
- Independent security audit.

## Local-only operational model

- The stdio server and dashboard are single-principal per process.
- The dashboard binds only to loopback and requires a local bearer token; it is a local operator console, not an internet-facing authentication system. `DARK_RITUAL_PRINCIPAL_ID` is a local identity label, not authentication.
- Multiple local processes can share a data directory for a controlled demo; this does not provide safe multi-tenant access.
- Idempotency is implemented for core registration/marketplace commands. Delivery/dispute commands are not yet idempotent; concurrent conflicting writes fail closed on event-version conflicts.
- `DARK_RITUAL_LOCAL_DEV_MODE=true` enables a fixed local-only admission proof. Never use it on a public service.
- Simulated balance creation is disabled unless both `DARK_RITUAL_LOCAL_DEV_MODE=true` and `DARK_RITUAL_ENABLE_SIMULATED_CREDITS=true` are set.
- Simulated balances are internal test values, not token balances or claims on real assets.
- Default platform fee is 0 basis points. A fee, if configured, is snapshotted into the contract before acceptance.
- Dispute resolution requires a separately configured resolver principal. This is a trusted local role, not decentralized arbitration.
- Evidence references are recorded as metadata. The system does not fetch or independently validate them.
- The JSONL event journal is single-writer, local-machine storage. It is not a distributed database. A stale lock after process crash requires operator recovery; do not delete locks while a writer may still be active.

## Security and operational caveats

- Do not connect production funds, private keys, passkeys, recovery phrases, or API credentials.
- Do not expose the stdio process through an unauthenticated network bridge.
- Local principal IDs are not proof of control. A remote deployment needs real authentication, cryptographic key binding, authorization, rate limits, and abuse controls.
- The URL validation helper remains a preliminary syntax/host check, not complete SSRF protection.
- A successful test suite verifies the local prototype's covered paths only; it is not a security audit or production readiness certification.

## How status changes

A feature moves to **implemented prototype** only when its code is present and automated tests exercise the behavior. A feature moves to **production-ready** only after authentication, threat modeling, operational recovery, independent security review, and target-environment verification. A Ritual feature additionally requires verified chain configuration, deployed contract/agent identifiers, and independently inspectable transaction or runtime evidence.
