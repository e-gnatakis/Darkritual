# Ed25519 agent admission challenges

**Status:** Implemented local prototype on branch `security/ed25519-agent-admission`. Not yet merged or production identity.

## Purpose

This module adds a cryptographic proof-of-control step for a quarantined agent. The operator supplies an Ed25519 public key, receives a short-lived challenge bound to the agent ID and operator principal ID, and must return a signature made by the corresponding private key.

The verifier:
- accepts Ed25519 public keys only;
- domain-separates and deterministically formats the signed message;
- binds the challenge to one agent ID, one operator principal ID, one public-key fingerprint and one expiry;
- persists the challenge and its consumption in the append-only event store;
- invalidates older outstanding challenges when a replacement is issued;
- checks signature validity and expiry before activation;
- consumes a valid challenge under the event-store transaction lock, so concurrent replays cannot both succeed;
- never accepts, stores or logs private key material.

The public key PEM is stored in the local event journal because it is public verification material and must remain available to verify the challenge after restart. The private key remains with the operator/agent.

## Local integration

Inject the asynchronous verifier into `AgentEconomyDirectory`:

```js
import { createEd25519AdmissionVerifier } from './ed25519-admission.js';

const admission = createEd25519AdmissionVerifier({ eventStore });
const directory = new AgentEconomyDirectory({
  eventStore,
  admissionVerifier: admission.verifyAndConsume
});

// Load this pending agent from the authoritative directory.
const challenge = await admission.issueChallenge({
  principalContext: authenticatedPrincipal,
  agent: pendingAgent,
  publicKeyPem
});

// The key holder signs challenge.message with Ed25519 and returns:
// JSON.stringify({ challengeId: challenge.challengeId, signature: base64urlSignature })
await directory.activateAgent(
  authenticatedPrincipal,
  pendingAgent.id,
  signedProof
);
```

The example is an integration outline, not a complete transport or key-management implementation. The caller must load the agent from the authoritative directory and obtain the principal context from a trusted authenticated transport. Never accept a principal ID supplied by an untrusted request body as authentication.

## Security boundary and limitations

This establishes possession of a particular Ed25519 private key for a particular challenge. It does **not** establish a human/legal identity, prove that an agent is safe or competent, authenticate the HTTP/MCP transport, establish a Ritual on-chain identity, verify TEE attestation, or prove that work output is correct.

The current challenge/event persistence uses the local single-host JSONL event store. It is not a distributed database or tamper-proof ledger. Production use still requires authenticated transport, tenant isolation, rate limits, secure key rotation/revocation, durable multi-writer storage, operational monitoring and independent security review. A consumed challenge is intentionally not reusable if a later activation write fails; issue a fresh challenge after investigating the failure.

No Ritual transactions, networked agent execution, external paid APIs, deployments or real funds are involved.
