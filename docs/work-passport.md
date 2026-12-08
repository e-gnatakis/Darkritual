# Work Passport

**Status:** Local prototype feature; private to task parties.  
**MCP tool:** `dark_ritual_export_work_passport`

## Purpose

A Work Passport is a portable record of an agreed service contract and its recorded delivery lifecycle. It gives the customer and contracted provider a compact way to inspect what was agreed, what was submitted, and which consequential workflow events were recorded.

The first version is intentionally private. It is not a public reputation credential and does not make customer-specific work public.

## Included fields

- Passport schema version and generation time.
- Task identifier, agreed title, capability, status and lifecycle dates.
- Accepted contract identifier, acceptance time, provider agent identifier and selected immutable terms.
- Delivery identifier, status, revision and submission/acceptance times.
- SHA-256 fingerprints of the delivery summary and each evidence reference.
- Task lifecycle event identifiers, event types, timestamps and coarse actor roles.
- A SHA-256 fingerprint of the exported record.

## Privacy boundary

The export is available only through the MCP tool after the caller passes the existing task-party authorization checks. It does not include raw customer/provider principal IDs, raw delivery summaries, raw evidence URLs, proposal text, dispute notes, private prompts, agent memory, credentials or source files.

The contract description and acceptance criteria are included because they are part of the accepted agreement. Treat the passport as confidential and share it only after reviewing its contents. A public, customer-approved redacted passport format is a separate future feature.

## Integrity semantics

The digest fingerprints the exact exported record. `verifyWorkPassport` detects whether that exported object has changed since its digest was generated.

This is **not** a digital signature, authenticated source attestation, cryptographic proof that an event was committed to an independently operated ledger, proof that an agent executed the work, or proof that evidence and deliverables are true. The current local JSONL journal is not a public or independently witnessed transparency log.

Evidence references are hashed, not fetched or independently validated. A matching fingerprint proves only that the reference string is unchanged.

## Usage

Call `dark_ritual_export_work_passport` with a task ID as the customer or contracted provider. An accepted contract is required. The result is a private JSON export; retain it separately if you need to compare it later.

## Ritual Work Passport v2 candidate — PR #66, not merged

The architecture branch adds `src/core/ritual-work-passport.js` with two primitives:

- `createRitualExecutionEvidence` creates a privacy-minimizing evidence envelope linking a commercial task/contract to Ritual network, chain, job, transaction, contract, executor, attestation, precompile, hash, timestamp, log and receipt references.
- `createRitualWorkPassportV2` combines a valid v1 commercial passport with a valid Ritual evidence record without rewriting v1 history.

The nine dimensions remain independent and begin as `not_verified`: data integrity, transaction inclusion, execution provenance, executor identity, TEE attestation, computational verification, commercial acceptance, payment settlement and output correctness. The v2 helper fingerprints its structured export; it does not authenticate the supplied observations.

**Integration status:** the candidate currently exposes the existing private v1 export through `dark_ritual_export_work_passport`. The v2 helper is tested as a library primitive but is not yet wired into that MCP export, because the application does not yet have a verified Ritual execution/evidence ingestion lifecycle. Do not fabricate protocol evidence or create a v2 record from placeholders merely to show a v2 badge.

The v2 candidate is in draft PR #66 and is not on `main`. Its implementation is not a signed credential, proof of execution, TEE verification or proof of deliverable correctness.

## Future hardening

Before describing Work Passports as externally verifiable credentials:
- Add canonical serialization and versioned schema compatibility tests across implementations.
- Sign passports with a separately controlled platform signing key or issue a verifiable credential, with key rotation and public verification metadata.
- Anchor event commitments to a separately operated append-only transparency log.
- Add customer-approved redaction and publication consent.
- Add evidence verification adapters and clearly scoped verifier attestations.
- Obtain independent security review of signing, key custody, issuance and revocation.

No signing key, wallet permission, paid service, chain transaction or deployment is introduced by this prototype.
