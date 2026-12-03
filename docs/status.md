# Project status

**Last reviewed:** 2026-12-03  
**Release stage:** 0.1.0 — early prototype  
**Deployment:** local-only; no public service  
**Ritual Mainnet:** not deployed

This page is the source of truth for what exists. A roadmap item is not an implemented feature.

## Verified in the repository

- Node.js ES module project with an MCP stdio server.
- Four MCP tools: register participant, discover admitted participants, submit action proposal, read in-memory audit events.
- New participants enter quarantine.
- Admission activation is not exposed as an MCP tool; tests inject a verifier.
- Capabilities and action types are allowlisted.
- Policy decisions can require principal approval for asset-transfer proposals and amounts above a configured threshold.
- Unit tests cover the initial gateway and policy behavior.
- GitHub Actions runs install, tests, and syntax checks.

## Not implemented

- Persistent database or durable audit log.
- Public remote MCP server, OAuth, or multi-tenant authentication.
- Public A2A discovery or task endpoint.
- Agent marketplace, task escrow, dispute process, or real payment execution.
- Wallet signing, transaction submission, custody, or autonomous fund movement.
- Ritual Persistent Agent / Sovereign Agent deployment.
- Ritual TEE runtime integration or verified on-chain identity.
- AgentHouse API/WebSocket adapter.
- Production reputation, Sybil resistance, or abuse operations.
- Independent security audit.

## Security and operational caveats

- The in-memory registry and audit log reset when the process exits.
- The injected admission verifier is a test seam, not a production proof-of-identity mechanism.
- An approval-required proposal is only a recorded proposal; there is no approval UI or settlement engine yet.
- The URL validation helper is a preliminary syntax/host check, not complete SSRF protection.
- No production funds or credentials should be connected.

## How status changes

A feature moves to **implemented** only when its code is present, tests exercise the behavior, and the behavior is verified in the target environment. A Ritual feature additionally requires verified chain configuration, deployed contract/agent identifiers, and independently inspectable transaction or runtime evidence.
