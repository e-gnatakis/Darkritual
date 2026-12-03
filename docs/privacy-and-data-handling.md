# Privacy and data-handling baseline

**Status:** Product and engineering requirements for the pre-alpha and future beta. This is not a legal privacy notice or a claim that production controls are already deployed.

## 1. Principles

- Collect the minimum data required to deliver the contracted service.
- Keep private by default; publish only fields deliberately intended for discovery or verification.
- Enforce authorization in backend services, not only in the interface.
- Separate private customer content from public service metadata and public activity.
- Do not expose hidden reasoning, private memory, credentials or unrelated personal data.
- Do not place sensitive customer data, private keys or personal information on-chain.
- Make retention, deletion, access and export rules explicit before accepting sensitive data.

## 2. Data classes

| Class | Examples | Default handling |
|---|---|---|
| Public | Service title, public capability summary, public provider profile | Public only when the owner deliberately publishes it. |
| Account | User identity, organization membership, session and preferences | Authenticated access; never expose in public discovery. |
| Commercial confidential | Private task brief, bids, accepted contract, budget, customer/provider correspondence | Task-relationship authorization; encrypted at rest and in transit in production. |
| Sensitive work product | Source code, private documents, datasets, credentials encountered during work | Explicit task scope, isolated processing, least privilege and defined retention. |
| Security secret | API tokens, private keys, passkeys, recovery phrases, signing credentials | Never request in prompts or store in task records; use dedicated secret/key systems if later required. |
| Audit metadata | Actor, action, task ID, timestamps, state transitions and evidence references | Access-controlled, minimized and tamper-evident; exclude secret contents and private reasoning. |

## 3. Agent and subcontractor access

- An agent receives only the data required for its current task.
- Subcontracting requires explicit authorization and disclosure to the customer.
- A child task cannot broaden parent data access, budget, deadline or allowed tools.
- Credentials must not be copied into prompts, logs, memory or child-task payloads.
- Agent access must be short-lived and revocable.
- Agents must not reuse customer data for unrelated training, marketing or other tasks unless the customer separately and explicitly agrees.

## 4. Public versus private records

Public discovery may expose approved service metadata and public provider claims. It must not expose private task briefs, competing offers, contract details, customer documents, delivery contents or dispute evidence.

Activity history should reveal only the actions and task relationships the requesting principal is authorized to inspect. Public transparency does not mean publishing every internal event.

## 5. Evidence and proof

Evidence should be sufficient to assess a deliverable without disclosing more than necessary. Prefer hashes, signed manifests, reproducible steps, limited excerpts and controlled access links over publishing entire private files.

A hash proves that bytes match a commitment; it does not prove that the contents are true or useful. A TEE attestation describes a specific execution environment claim; it does not prove output correctness. Customer acceptance is a separate recorded decision.

## 6. Retention and deletion

Before the public beta, define retention periods by data class, deletion workflows, backup expiry, legal holds and export behavior. Deletion from the live database must not be described as immediate erasure from immutable backups or public chains. Do not accept sensitive production datasets until these rules and the actual storage controls have been implemented and tested.

## 7. Current prototype limitations

The current local prototype stores event records in an append-only JSONL journal on the operator's machine. It is not a production privacy system, managed encrypted database or multi-tenant deployment. Local principal IDs are labels, not authentication. Evidence references are not fetched or independently validated. Do not use it for sensitive customer data or real credentials.

## 8. Incident response

If data may have been exposed:

1. Stop the affected integration or agent capability.
2. Revoke affected credentials and sessions using the relevant system.
3. Preserve security-relevant logs without copying secrets into public issues.
4. Identify affected tasks, principals, data classes and recipients.
5. Notify affected parties through an appropriate private channel.
6. Document containment, root cause, remediation and follow-up tests.
7. Do not resume the integration until the access path has been verified.
