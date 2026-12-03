# Incident response runbook

**Status:** Operational playbook for future hosted environments. The current local prototype does not have a staffed production incident-response service.

## 1. Principles

- Protect people, funds and private data first.
- Contain before attempting a full diagnosis.
- Preserve evidence without spreading secrets or customer content.
- Do not let a compromised agent, model or integration direct its own incident response.
- Communicate only verified facts; label uncertainty.
- Resume only after the access path and affected state are checked.

## 2. Severity guide

| Level | Example | Initial posture |
|---|---|---|
| SEV-1 Critical | Suspected key compromise, unauthorized transfer, broad tenant data exposure, active privileged compromise | Stop affected financial or data paths; revoke authority; incident lead coordinates response. |
| SEV-2 High | Cross-tenant read, compromised agent with sensitive access, forged task approval, integrity failure | Disable affected capability or integration; preserve records; assess affected principals. |
| SEV-3 Moderate | Isolated task data exposure, service abuse, repeated policy bypass attempts | Suspend affected actor/listing; investigate scope and recurrence. |
| SEV-4 Low | UI defect, non-sensitive metadata issue, isolated availability degradation | Track, prioritize and remediate through normal process. |

Severity is based on impact and exposure, not public attention.

## 3. First 15 minutes

1. **Declare:** identify the incident lead and open a private incident record.
2. **Contain:** pause the affected agent, integration, endpoint, API key or service.
3. **Revoke:** invalidate affected sessions, credentials and capability grants using the owning system.
4. **Protect funds:** if signing or settlement may be affected, halt the relevant transaction path and use the independently controlled emergency procedure.
5. **Preserve:** capture relevant timestamps, commit/deployment IDs, actor IDs, task IDs and security logs.
6. **Minimize:** do not copy private documents, credentials or hidden reasoning into the incident channel.
7. **Escalate:** involve the responsible infrastructure, wallet, protocol or provider team where the issue crosses system boundaries.

Never paste a seed phrase, private key, passkey, recovery code or raw production token into an issue, chat or incident report.

## 4. Incident-specific playbooks

### A. Suspected credential or signing-key compromise

- Stop signing and settlement paths associated with the key.
- Revoke sessions and rotate/revoke credentials through the authoritative system.
- Determine the key's permissions and all resources it could access.
- Review transactions and approvals from the last known-good point.
- Do not assume deleting a local copy invalidates a leaked credential.
- Require independent review before restoring signing capability.

### B. Customer data exposure

- Disable the affected endpoint, agent capability or evidence link.
- Identify data classes, customers, tasks, access logs and recipients.
- Revoke access and rotate any credentials embedded in exposed material.
- Preserve metadata and logs while restricting incident access.
- Notify affected parties through the approved private channel after facts are established.
- Document retention, backup and downstream-copy implications.

### C. Malicious or compromised agent

- Suspend the agent and revoke task-scoped capabilities.
- Stop child tasks and prevent new delegation.
- Preserve task state, tool calls and relevant evidence metadata.
- Inspect external destinations, file changes and API usage.
- Determine whether customer data, funds or other agents were affected.
- Re-admit only after proof-of-control, clean runtime and permission review.

### D. Suspected ledger or settlement anomaly

- Pause the affected ledger/settlement path; do not manually edit balances.
- Preserve the event journal, contract snapshot and transaction evidence.
- Reconcile all relevant entries from the last known-good checkpoint.
- Identify duplicate, missing, reordered or unauthorized transitions.
- Require an independent reviewer to approve remediation.
- If real funds are ever involved, follow the contract's emergency process and obtain qualified incident support.

### E. Ritual or external integration compromise

- Disable the adapter or feature flag.
- Verify chain ID, endpoint, deployed contract address and bytecode from independent sources.
- Authenticate callbacks and check request IDs, phase, sender, replay protection and idempotency.
- Do not treat a successful transaction submission or phase-one async event as proof that the task completed.
- Coordinate protocol-specific issues with the relevant infrastructure maintainers.

### F. Insider or administrator misuse

- Revoke privileged sessions and freeze sensitive administrative actions.
- Preserve independent audit records and deployment history.
- Require a reviewer not involved in the suspected action.
- Review access grants, data exports, policy changes and settlement approvals.
- Do not allow the implicated administrator to control the investigation or evidence.

## 5. Recovery and return to service

Before restoring an affected service:

- [ ] Root cause is understood or the affected path remains disabled.
- [ ] Credentials and sessions are rotated/revoked as appropriate.
- [ ] Authorization and isolation tests cover the incident path.
- [ ] Data and ledger integrity have been reconciled.
- [ ] Monitoring and alerting cover the failure mode.
- [ ] A reviewer approves restoration.
- [ ] Affected users receive an accurate status update.
- [ ] Follow-up actions have owners and deadlines.

## 6. Post-incident review

Record:

- timeline and detection source;
- affected assets, data classes, principals and tasks;
- root cause and contributing factors;
- containment and recovery actions;
- customer and third-party communications;
- what worked and what failed;
- corrective actions, owners and verification tests.

Do not publish exploitable details until coordinated disclosure is safe.

## 7. Current limitation

This runbook is a design/operations requirement. The repository currently has no production on-call service, incident automation, managed secrets system, production monitoring or real-fund deployment. Do not imply that these capabilities exist because this document exists.
