# Task Execution Gate Prototype

**Status:** Local in-process enforcement prototype; not production runtime isolation.  
**Module:** `src/core/task-execution-gate.js`

## What it does

The gate sits immediately before an injected tool executor. It obtains the task capability manifest, agent authorization and budget/delegation usage from trusted server callbacks. It does not accept a manifest or budget supplied by the agent/action caller.

It rejects malformed or cross-task requests, requires an active trusted manifest, verifies the agent is authorized for the task, and fails closed if trusted context is missing or a trusted callback/clock throws. It invokes the executor only when the policy evaluator returns `allow`.

Input normalization accepts only plain data objects with exact own enumerable data fields. It rejects accessors, symbol keys, inherited properties, extra fields and operation-specific type/format errors before loading trusted context. Identifiers must already be strings; the gate never coerces attacker-controlled values to strings. Policy-evaluator exceptions and unexpected decision shapes also fail closed. The executor receives a normalized copy rather than the caller's original object.

For `approval_required`, the result is `pending_approval` and the executor is not called. This module does not approve actions or implement the approval workflow.

If the executor throws, the gate returns `execution_failed` with `outcome: unknown`. This is deliberate: an executor may have completed an external side effect before its connection failed. Callers must not assume the action did not happen or automatically retry it.

## Strict action shapes

Each operation has an exact set of accepted fields and basic value validation:
- resource operations require a bounded resource identifier;
- tool invocation requires a lowercase tool identifier;
- network requests require a DNS hostname (this is only syntax validation);
- spending requires a positive safe integer in minor units and a currency code;
- delegation requires a bounded agent identifier and positive safe-integer child budget.

These checks reduce malformed-input ambiguity; they do not replace policy evaluation, network controls, atomic ledger reservations or execution isolation.

## Security boundary and limitations

- The manifest loader must read from trusted server-side storage; do not load agent-supplied manifests.
- The authorization callback must verify authenticated agent identity and task membership.
- Usage context must come from trusted ledger/orchestration state.
- The executor must be a narrow, separately secured adapter. Never pass arbitrary shell, filesystem, network or wallet authority to it.
- This module is in-process and does not provide isolation against a compromised application process.
- It does not provide atomic spend reservations, durable replay protection, concurrent execution serialization, manifest signatures, revocation propagation, network DNS/redirect checks, SSRF protection or sandboxing.
- The network operation policy is only a hostname syntax and capability decision; it must not be wired to a general-purpose HTTP client until a separate egress proxy enforces DNS/IP/redirect policy.
- The module has no wallet-signing or transaction operation. Spending and delegation decisions remain pending approval and are never executed by this gate.
- No live agent runtime is connected by this change.

## Required before hosted execution

1. Bind callbacks to authenticated tenant-scoped server services.
2. Persist and sign/version manifests; implement revocation and key rotation.
3. Reserve budget atomically before any financial side effect.
4. Serialize/replay-protect concurrent task actions.
5. Run tools in isolated ephemeral workers with least-privilege filesystem and egress.
6. Implement explicit approval records and policy-bound approval tokens.
7. Add DNS pinning, redirect validation, request limits and SSRF-resistant egress.
8. Add adversarial tests and independent review of the deployed runtime.

See also [Security and Privacy Model](security-and-privacy-model.md) and [Task Capability Manifest](task-capability-manifest.md).
