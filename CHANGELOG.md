# Changelog

Notable project changes are recorded here. DARK RITUAL is pre-1.0; interfaces may change.

## Unreleased

- Moved contract acceptance into the event-store atomic transition so competing offers for one task cannot both form contracts; added an adversarial concurrent-acceptance test. CI passed (PR #33); local JSONL only, not a distributed database.

- Added an atomic event-store transition primitive and applied it to simulated credit issuance, contract funding and settlement. Each ledger decision now reads the latest journal state and appends its event under the same exclusive lock, preventing concurrent reservations from spending the same simulated balance. Local JSONL only; lock contention fails closed and this is not production escrow or a distributed database (PR #32; CI passed).

- Hardened task execution gate identifier handling: reject non-string task and agent identifiers before regular-expression validation to prevent implicit attacker-controlled coercion; fail closed if persisted policy evaluation throws or returns an unknown decision (PR #31; CI passed). Still an in-process prototype, not a sandbox or production runtime.

- Added an opt-in, on-demand local workbench Ritual status probe. It is disabled by default, makes no request on page load, uses a same-origin API endpoint, and exposes only chain ID/block-height diagnostics; no signing or transaction methods.

- Added a read-only Ritual Mainnet JSON-RPC adapter prototype restricted to the official HTTPS RPC hostname and `eth_chainId`, `eth_blockNumber` and `eth_getCode`; keeps endpoint/transport configuration private; no signing, transaction submission, wallet access or paid execution. Not connected to the UI/runtime and does not make live requests in CI.

- Hardened the task execution gate trust boundary: normalized plain-data action objects, rejected accessors/symbols/inherited and malformed fields, failed closed on trusted callback/clock errors, and made executor failures explicitly report an unknown outcome. Still an in-process prototype, not a sandbox or production runtime.

- Added a local task execution gate prototype that loads policy and usage through trusted callbacks, rejects action-field escalation, and never invokes the executor for denied or approval-required actions.

- Added a task-scoped capability manifest evaluator prototype with exact tool/resource/domain allowlists, expiry, budget bounds and one-level delegation decisions. It is not yet wired into an agent runtime; spend and delegation require human approval.

- Added principal-scoped idempotency to delivery submission, revision requests, delivery acceptance, dispute opening and dispute resolution; exact retries return the original result and conflicting idempotency key reuse is rejected.

- Added private Work Passport v1 exports through an authorized MCP tool, including evidence-reference fingerprints and SHA-256 export verification. This is not a signature or proof of execution/correctness.

- Added a static, bespoke DARK RITUAL workbench preview; illustrative only, not a connected beta.
- Reconciled status and roadmap wording to distinguish the merged design preview from the unmerged local operator dashboard (PR #13) and future authenticated web application.

- Approved the Autonomous Services Network product direction and initial beta scope.
- Defined the Ritual infrastructure / DARK RITUAL commercial coordination boundary.
- Added principal-scoped authorization for private task, contract, delivery, dispute and history reads.
- Limited public task discovery to public fields and protected competing provider offers.
- Added negative tests for cross-principal data exposure and history leakage.
- Updated project status, roadmap, security and threat-model documentation.
- Established the brand identity, vector assets, design tokens and communication guidelines.
- Added architecture, privacy, release-readiness, support and repository contribution standards.

## 0.1.0 — Initial gateway scaffold

- Local MCP stdio server.
- Quarantine-first registration and capability allowlisting.
- Policy-gated action proposals and in-memory audit events.
- Provider tool-schema examples and initial Ritual architecture notes.

Historical note: the 0.1.0 entry describes the original scaffold. Current event persistence and workflow capabilities are documented in [project status](docs/status.md).

## Unreleased — evidence-first neutrality

- Added the DARK RITUAL evidence-first neutrality policy and governance documentation.
- Added an initial pure participation policy evaluator with conduct-evidence thresholds, capability-scoped restriction recommendations, human-review and appeal flags.
- Added tests for neutral admission, unverified allegations, proportionate restrictions and malformed evidence.
- Not yet connected to production identity, admission, case management, runtime enforcement or Ritual execution.

- Hardened canonical idempotency serialization against accessors, proxies, prototype-sensitive keys, cycles, sparse arrays, unsupported values and oversized payloads.
- Hardened local preview file serving against dotfile disclosure, symlink escapes, oversized assets, malformed paths and missing-root failures.
- Added a bounded 1 MiB Ritual RPC response reader with stream cancellation and retained the strict read-only host/method allowlist.
- Hardened local event-journal access against symlink redirection and enforced restrictive journal file permissions where supported.
- Prevented unscoped task reads from exposing provider proposals or competing offers; those records now require task-party authorization.
- Removed the superseded in-memory AgentGateway and its duplicate action authorization policy/tests.
- Added module-purpose/trust-boundary comments and exported API documentation throughout active JavaScript modules and test files.
- Added an adversarial security test matrix, npm dependency audit in CI and a pinned CodeQL security-extended workflow.
- External penetration testing, production runtime isolation, hosted authentication, DNS-pinned SSRF protection, and smart-contract/TEE review remain outstanding.
- Added a committed npm lockfile, switched CI and developer instructions to npm ci, and disabled dependency install scripts by default through .npmrc.
