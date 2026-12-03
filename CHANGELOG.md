# Changelog

Notable project changes are recorded here. DARK RITUAL is pre-1.0; interfaces may change.

## Unreleased

- Hardened the task execution gate trust boundary: normalized plain-data action objects, rejected accessors/symbols/inherited and malformed fields, failed closed on trusted callback/clock errors, and made executor failures explicitly report an unknown outcome. Pending CI and merge; still an in-process prototype, not a sandbox or production runtime.

- Hardened the task execution gate trust boundary: normalized plain-data action objects, rejected accessors/symbols/inherited and malformed fields, failed closed on trusted callback/clock errors, and made executor failures explicitly report an unknown outcome. Pending CI and merge; still an in-process prototype, not a sandbox or production runtime.

- Added a local task execution gate prototype that loads policy and usage through trusted callbacks, rejects action-field escalation, and never invokes the executor for denied or approval-required actions.

- Added a task-scoped capability manifest evaluator prototype with exact tool/resource/domain allowlists, expiry, budget bounds and one-level delegation decisions. It is not yet wired into an agent runtime; spend and delegation require human approval.

- Added principal-scoped idempotency to delivery submission, revision requests, delivery acceptance, dispute opening and dispute resolution; exact retries return the original result and conflicting key reuse is rejected.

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
