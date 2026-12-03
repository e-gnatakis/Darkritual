# Task Capability Manifest

**Status:** Local policy-evaluator prototype. Not yet connected to an agent execution runtime.  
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
| Spend | Deny if invalid or above remaining budget; otherwise require human approval |
| Delegate | Deny unless exact subcontractor, depth and child budget are permitted; otherwise require human approval |
| Unknown operation | Deny |

The evaluator receives `spentMinor` and `delegationDepth` as context. These values must come from trusted server/ledger state, never from the agent's own message.

## Trust and integration boundary

- Create manifests only in trusted server code after an accepted contract and explicit policy selection.
- Load manifests from trusted server-side storage. Never accept a model-, agent-, customer-tool- or webhook-supplied manifest as authoritative.
- The current manifest is **unsigned**. It does not authenticate its issuer, survive hostile storage modification, or provide cryptographic proof of policy integrity.
- The evaluator is not currently wired into a live agent runtime or tool-execution gateway. It is a tested policy primitive only.
- An allowed hostname is not SSRF protection. Runtime integration must resolve and validate DNS, re-check redirects, pin/validate egress and enforce timeouts and response limits.
- A policy decision of `allow` does not mean an operation has been executed or succeeded.
- Spending and delegation return `approval_required`; another trusted approval workflow must make and record that decision. The model cannot approve itself.

## Required next steps before runtime enforcement

1. Persist manifests with server-side authorization and revocation.
2. Add issuer authentication/signing, key rotation and manifest versioning.
3. Enforce decisions immediately before tool invocation in an isolated runtime.
4. Bind budget context to an atomic ledger reservation, not a caller-provided number.
5. Add revocation propagation, expiry, replay and concurrent-spend tests.
6. Add DNS/redirect/egress enforcement for network tools.
7. Add independent adversarial review before confidential or customer-sensitive execution.

No network request, wallet signing, transaction, deployment or paid service is part of this prototype.
