# DARK RITUAL security test matrix

**Last reviewed:** 2026-12-04 (main commit ead0c9a)  
**Scope:** local repository prototype and GitHub Actions CI.  
**Assessment type:** source review plus automated adversarial regression tests.  
**Not performed:** external penetration test, smart-contract audit, live-agent runtime test or production infrastructure assessment.

## How to read this matrix

- **Tested locally in CI:** a deterministic test exercises the behavior against disposable local fixtures.
- **Partially covered:** a subset of the attack surface is tested, but the complete production control does not exist.
- **Not testable here:** the feature or target is not implemented/deployed. This is an explicit release blocker, not a pass.

## Attack and abuse coverage

| Threat class | Attack scenario | Current control / test | Assessment |
|---|---|---|---|
| Object/accessor abuse | Getter, proxy, symbol, inherited property, custom prototype | Execution gate and canonical idempotency parser reject hostile shapes | Tested |
| Prototype pollution | Dangerous property names in canonical request objects | Canonical serializer rejects prototype-sensitive keys and non-plain objects | Tested |
| Cyclic / malformed serialization | Cycles, sparse arrays, functions, BigInt, undefined, NaN, Infinity | Strict canonical JSON serialization rejects unsupported values without invoking getters | Tested |
| Replay / duplicate command | Reuse an idempotency key with changed payload or command | SHA-256 canonical request hash and conflict detection | Tested |
| Cross-principal access / IDOR | Read another customer's task, provider offer or private history | Principal-scoped reads and history filter regression tests | Tested for local model |
| Race / TOCTOU | Two providers accept competing offers; duplicate reservations or settlement | Exclusive event-store transaction and ledger state-transition tests | Tested for local single-host model |
| Event journal tampering | Corrupt JSON, stream-version gaps, symlink redirection | Fail-closed journal parser, no-follow file opens, symlink and stale-lock tests | Tested on CI Linux |
| Stale lock denial of service | Crash leaves exclusive lock file | Store fails closed; explicit test verifies no silent recovery | Tested; manual operator recovery remains |
| Path traversal | Encoded traversal and symlink escape from static root | Decode once, resolve and realpath confinement, symlink test | Tested |
| Hidden-file disclosure | Request dotfiles placed in web root | Dotfile path segments are denied | Tested |
| Static-file memory exhaustion | Request oversized local asset | 5 MiB static asset cap and regression test | Tested |
| HTTP method abuse | POST/HEAD to unsupported endpoints | Method allowlist and method tests | Tested |
| Malformed URL encoding | Invalid percent-encoding in path | Controlled 400 response test | Tested |
| RPC endpoint substitution | Custom host, HTTP, credentials, query, redirect | Exact Ritual HTTPS endpoint allowlist and redirect:error | Tested |
| RPC response spoofing | Mismatched JSON-RPC ID, wrong chain ID, malformed quantity/bytecode | Response envelope validation and chain ID checks | Tested |
| RPC response exhaustion | Oversized content-length or streaming response | 1 MiB response cap with stream cancellation | Tested |
| RPC write abuse | Attempt transaction submission or signing | Only three read methods are allowlisted; no signing API exists | Tested at API surface |
| Economic arithmetic | Negative, unsafe integer, excessive spend, duplicate settlement | Integer minor units, balanced entries, budget and state checks | Tested for simulation |
| Prompt injection | Hostile text in briefs, repositories, pages or agent output | External content is documented as untrusted; no production LLM execution runtime exists | Partially covered / runtime absent |
| SSRF / DNS rebinding | Public hostname resolves to private IP or redirects to metadata endpoint | URL helper is syntax-only; no DNS pinning or egress gateway exists | Not secured; production blocker |
| Secret leakage | Secret accidentally appears in source, logs or exports | Repository policy forbids it; no automated secret scanner result yet | Partially covered |
| Dependency compromise | Vulnerable package or malicious install script | CI uses committed package-lock.json with npm ci, .npmrc disables install scripts by default, and npm audit --omit=dev --audit-level=high passed with 0 reported production vulnerabilities on the PR #35 merge commit | Production dependency audit verified; development dependencies are not covered by this specific audit command |
| Static code vulnerabilities | Injection, unsafe flows, insecure API patterns | Pinned CodeQL v4 security-extended workflow completed successfully on the PR #35 merge commit and uploaded SARIF for JavaScript/TypeScript and GitHub Actions; individual alert count and findings have not yet been reviewed | Scan execution and SARIF upload verified; finding triage pending |
| Remote authentication / tenant isolation | Spoofed principal, stolen session, cross-tenant API access | No hosted HTTP API or production authentication exists | Not testable; production blocker |
| Runtime escape / tool abuse | Agent escapes filesystem, shell, browser or network limits | No isolated agent execution runtime exists | Not testable; production blocker |
| Ritual contract exploit | Forged identity, replayed callback, incorrect attestation, contract bug | Current adapter is read-only; no live Ritual execution/settlement integration | Not testable; integration blocker |
| TEE compromise / side channel | Host, firmware, side-channel or attestation verification failure | No production TEE workload is deployed | Not testable |
| Swarm collusion / Sybil attack | Coordinated fake agents, wash work, reputation manipulation | Admission is local verifier-injected and no public remote identity registry exists | Partially covered / production blocker |
| Long-horizon autonomous misuse | Agent gradually expands scope, persists or delegates beyond authority | Capability manifest and execution gate are prototypes, not connected to a runtime | Partially covered / production blocker |
| Quantum cryptanalysis | Future compromise of classical signatures/key exchange | No quantum-resistant protocol is implemented or claimed | Not testable; crypto-agility research required |

## Reproducible verification

Run in CI on the feature branch:
- npm test
- npm run check
- npm audit --omit=dev --audit-level=high
- CodeQL security-extended analysis for JavaScript/TypeScript and GitHub Actions

Tests use synthetic data, temporary directories and injected RPC responses. No third-party system, Ritual endpoint, wallet, user account or real asset is attacked.

## Required professional assessment before public production

1. Independent penetration test of authenticated APIs, tenant isolation, session handling, runtime sandbox and network egress.
2. Independent review of all capability enforcement and revocation paths against the actual agent runtime.
3. Smart-contract audit before any real escrow, wallet or settlement feature.
4. Ritual integration review covering chain ID, deployed contract addresses, callback authenticity, replay protection, attestation verification and key management.
5. Privacy review and threat-led testing of storage, memory, deletion, backups and TEE boundaries.
6. Load/chaos testing of the production database, queues, rate limits, recovery and incident controls.

No checklist can guarantee discovery of unknown or future vulnerabilities. This matrix records tested behavior and known gaps; it is not a security certification.


## Review note: open dashboard PR #13 (2026-12-04)

PR #13 is not merged and GitHub reports the branch as not mergeable against current `main`. Its head is based on pre-hardening commit `f6f4038`, before PRs #32–#35. The current branch must not be merged as-is.

The dashboard server serializes the result of `listOpenTasks()`, agent records, service listings and recent event actors directly into `/api/state`. In the PR's base revision, `listOpenTasks()` returns full task objects, including customer principal IDs, private descriptions and full acceptance criteria. Agent and listing records also contain operator/provider principal IDs, and recent events expose actor IDs. The local bearer token is a local access boundary; it does not make disclosure of unnecessary private fields safe.

Before integration, rebase or port the dashboard onto current `main`, use the current public task projection, explicitly whitelist response fields, omit principal identifiers and raw private task terms, avoid returning internal error messages, and add regression tests proving private fields are absent. The existing dashboard test verifies token gating and a basic state response but does not test data minimization or private-field leakage.

This is a blocking privacy review finding, not evidence of a remote exploit. The dashboard remains local-only and must not be exposed through a tunnel, reverse proxy or public network.
