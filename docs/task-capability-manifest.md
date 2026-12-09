# Task Capability Manifest

**Status:** Local policy-evaluator and in-process gate prototype; optional commercial mandate spend authorization is available through a trusted callback. No production agent runtime is connected.  
**Module:** `src/core/task-capabilities.js`

## Purpose

A task capability manifest is a server-created, task-scoped policy describing the narrow authority an agent may request during one contracted task. The evaluator is deterministic and fail-closed: it returns a decision but does not execute tools, access resources, send network requests, reserve funds or delegate work.

## Manifest scope

Version 1 contains:
- task and accepted contract identifiers;
- issue and expiry timestamps (maximum 30-day lifetime);
- explicit operation allowlist;
- exact tool identifiers;
- exact resource identifiers;
- exact outbound hostnames;
- maximum spend in integer minor units and one currency;
- maximum delegation depth (0 or 1);
- explicitly allowed subcontractor agent identifiers;
- operations that always require a separate human approval decision.

Wildcards are not supported. Unknown operations, including wallet signing, are denied.

## Decision behavior

| Operation | Decision |
|---|---|
| Read/write resource | Allow only for an exact resource identifier in the manifest |
| Invoke tool | Allow only for an exact tool identifier |
| Network request | Allow only for an exact hostname in the manifest |
| Spend | Deny if invalid or above remaining manifest budget; otherwise require a trusted mandate reservation callback or remain pending approval |
| Delegate | Deny unless exact subcontractor, depth and child budget are permitted; otherwise require human approval |
| Unknown operation | Deny |

The evaluator receives `spentMinor` and `delegationDepth` as context. These values must come from trusted server/ledger state, never from the agent's own message.

## Trust and integration boundary

- Create manifests only in trusted server code after an accepted contract and explicit policy selection.
- Load manifests from trusted server-side storage. Never accept a model-, agent-, customer-tool- or webhook-supplied manifest as authoritative.
- The current manifest is **unsigned**. It does not authenticate its issuer, survive hostile storage modification, or provide cryptographic proof of policy integrity.
- The policy evaluator is not connected to a live agent runtime. The in-process TaskExecutionGate can now accept an optional trusted mandate callback for spend actions; `createAuthenticatedTaskExecutionGate` wires this callback to the authenticated tenant's CommercialMandateService. Without that callback, spend remains pending approval.
- An allowed hostname is not SSRF protection. Runtime integration must resolve and validate DNS, re-check redirects, pin/validate egress and enforce timeouts and response limits.
- A policy decision of `allow` does not mean an operation has been executed or succeeded.
- Spending returns `approval_required` from the policy evaluator. The gate may proceed only if a trusted callback atomically creates a contract-bound CommercialMandateService reservation and returns its reservation ID. The callback resolver must obtain mandate, counterparty and operation-class mapping from trusted server state. The action must carry a stable action ID for idempotency. Delegation still requires a separate approval/mandate integration.

## Required next steps before runtime enforcement

1. Persist manifests with server-side authorization and revocation.
2. Add issuer authentication/signing, key rotation and manifest versioning.
3. Enforce decisions immediately before tool invocation in an isolated runtime.
4. Bind budget context to an atomic ledger reservation, not a caller-provided number.
5. Add revocation propagation, expiry, replay and concurrent-spend tests.
6. Add DNS/redirect/egress enforcement for network tools.
7. Use `createAuthenticatedTaskExecutionGate` only from trusted host code with authenticated principal/tenant context and a trusted resolver that maps task/agent/contract to mandate and counterparty.\n8. Reconcile mandate reservations explicitly after execution: commit only after required evidence has been independently checked; release only when non-execution is known. If executor outcome is unknown, retain the reservation for reconciliation.\n9. Add independent adversarial review before confidential or customer-sensitive execution.

No network request, wallet signing, transaction, deployment or paid service is part of this prototype. The gate remains an in-process decision primitive, not a sandbox or production execution runtime.
