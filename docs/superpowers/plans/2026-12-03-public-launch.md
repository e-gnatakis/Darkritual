# DARK RITUAL Public Repository Refresh Implementation Plan

> **For agentic workers:** Follow the repository's `AGENTS.md`. This plan is a reviewable checklist for the public-foundation refresh.

**Goal:** Make the public repository clear, trustworthy, approachable, and discoverable without exaggerating the prototype's capabilities.

**Architecture:** Keep the existing Node.js/MCP prototype and improve the surrounding public documentation, contributor workflow, security guidance, and provider schemas. Use a branch and one reviewable Git tree commit.

**Tech Stack:** Markdown, SVG, JSON, YAML, Node.js 20+, npm, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-03-public-launch-design.md`

## Global constraints

- No paid services, paid API calls, deployments, or Ritual transactions.
- Never store passkeys, private keys, seed phrases, tokens, cookies, or recovery material.
- Ritual Mainnet reference is chain ID 784; verify live RPC chain ID before any transaction.
- The support address is public maintainer-supplied data, not the RitualWallet system contract.
- Mark MCP as local stdio and A2A/AgentHouse as not deployed or unverified.
- Run `npm test` and `npm run check`; verify GitHub Actions before claiming CI success.

## Review focus

- Wallet address accidentally described as protocol fee escrow — test copy and link target in README/funding docs.
- AgentHouse session mistaken for repository authorization — review explicit no-credential policy.
- Planned features described as live — compare README, status, roadmap, and integrations.
- Tool schema drift across providers — validate JSON and compare tool names/contracts.
- CI fails because setup-node cache expects an absent lockfile — run workflow without npm cache configuration.

## Tasks

### Task 1: Public project narrative and status
- [x] Rewrite README and add project banner.
- [x] Add status, roadmap, and agent onboarding docs.
- [x] Clearly separate current code from design-only work.

### Task 2: Trust, security, and funding
- [x] Add maintainer support-address policy and GitHub funding link.
- [x] Add AgentHouse credential boundaries.
- [x] Strengthen threat model, security policy, and AI-agent instructions.

### Task 3: Contributor and integration experience
- [x] Add contributing guide, code of conduct, changelog, and GitHub templates.
- [x] Align provider tool schemas with actual MCP tools.
- [x] Update Ritual documentation and architecture references.

### Task 4: CI and verification
- [x] Remove npm cache configuration while no lockfile exists.
- [x] Pin GitHub Actions to reviewed commit SHAs.
- [ ] Validate JSON/YAML/SVG and run local tests/syntax checks.
- [ ] Verify the branch's GitHub Actions run.
- [ ] Review final diff and merge only after successful checks.

## Release evidence

Record the branch, commit SHA, CI run, and any remaining known limitations in the final report. Do not claim the repository is a deployed product.
