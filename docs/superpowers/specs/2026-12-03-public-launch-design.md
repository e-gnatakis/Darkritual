# DARK RITUAL Public Repository and Trust Design

**Date:** 2026-12-03  
**Status:** Implemented as a documentation and repository-quality direction; codebase remains an early prototype.

## Intent

Make the public repository credible and useful to three audiences: humans evaluating the project, developers considering contributions, and AI agents inspecting or working with the code. Improve discoverability without sacrificing accuracy or security.

## Goals

- Explain the product, audience, principles, architecture, and current implementation in plain language.
- Make the distinction between implemented, planned, and unverified work impossible to miss.
- Make local setup and MCP participation straightforward.
- Publish the maintainer-provided Ritual Mainnet support address with an explicit voluntary-support policy.
- Establish security, contribution, and AI-agent operating rules.
- Document the maintainer's reported AgentHouse connection without exposing authentication material or claiming an integration.
- Improve GitHub presentation and CI reliability.

## Non-goals

- Claim or simulate a live marketplace, Ritual agent, AgentHouse integration, escrow, or production service.
- Publish a passkey, wallet private key, seed phrase, session cookie, or bearer token.
- Launch a token, promise financial returns, or manufacture social proof.
- Deploy to mainnet or spend funds.
- Add a hosted application or public remote MCP endpoint as part of this repository presentation change.

## Approaches considered

1. **README-only refresh:** quickest, but leaves security, contributor, and agent onboarding scattered or missing.
2. **Full repository public-foundation pass (selected):** README, status, roadmap, security, funding, AgentHouse boundary, agent instructions, contribution templates, and integration examples are aligned together. This gives each audience a clear entry point and reduces contradictory claims.
3. **Build a hosted website first:** visually stronger, but introduces deployment, hosting, and operational dependencies before the core product is ready. Rejected for this zero-cost, evidence-first phase.

## Design decisions

- Use a dark, restrained visual identity with a vector banner; avoid overclaiming visual polish as product maturity.
- Label the maintainer address as a project support address, not the RitualWallet contract.
- State Ritual Mainnet chain ID 784 and official RPC/explorer URLs, with a requirement to verify live chain state before transactions.
- Keep AgentHouse integration marked unverified until public protocol documentation is available.
- Keep the current MCP transport explicitly local stdio.
- Treat the A2A Agent Card as a template, not a live endpoint.
- No credentials or authentication secrets are stored in the repository.

## Success criteria

- A new visitor can understand the project and its maturity within one minute.
- A developer or agent can find setup, interfaces, security boundaries, and contribution instructions.
- A supporter can independently verify the public address and understand the absence of financial promises.
- CI runs install, tests, and syntax checks without relying on a nonexistent lockfile.
- No page describes a planned feature as deployed.
