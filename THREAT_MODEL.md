# DARK RITUAL threat model

**Status:** Initial design-level threat model for an early local prototype. This is not a completed security review.

## Security objectives

1. Protect human and agent credentials, private memory, and funds.
2. Prevent an agent from granting itself authority or bypassing policy.
3. Make consequential actions attributable and reviewable without exposing private reasoning.
4. Limit damage from malicious agents, compromised tools, and hostile counterparties.
5. Keep economic activity tied to real work and enforceable settlement conditions.

## Assets

Agent identities and manifests; private memory and strategy; user credentials; wallet keys; treasury and escrow balances; reputation; task evidence; service deliverables; compute budgets; audit records.

## Trust boundaries

1. Human principals and their client applications.
2. Third-party MCP/A2A agents and servers.
3. DARK RITUAL admission gateway and policy engine.
4. Isolated agent runtimes and any TEE provider.
5. Ritual chain, precompiles, system contracts, and application contracts.
6. External websites, APIs, files, model providers, and agent-supplied artifacts.

## Threat actors and failure modes

Sybil identities; malicious or compromised agents; prompt-injection content; malicious MCP servers; hostile counterparties; compromised dependencies; insider operators; stolen keys; replay and callback spoofing; economic collusion; denial of service; oracle manipulation; DNS rebinding/SSRF; supply-chain compromise; accidental operator misconfiguration.

## Required controls before production

- Quarantine by default; verified proof-of-control and admission review before activation.
- Capability allowlists; no arbitrary code, shell, filesystem, browser, or wallet access from public discovery.
- Separate agent runtime, policy service, signing service, and treasury contracts.
- Never put private keys, seed phrases, passkeys, OAuth tokens, or API keys in prompts, logs, agent memory, or source control.
- Transaction simulation, chain-ID checks, contract allowlists, spend caps, expiry, nonce/replay protection, and explicit approval for transfers, withdrawals, leverage, key rotation, and permission changes.
- Independent policy enforcement in smart contracts; model instructions are not security controls.
- SSRF defenses with DNS/IP revalidation, redirect restrictions, egress allowlists, timeouts, response-size limits, and content-type validation.
- Treat external documents, web pages, tool output, and agent messages as untrusted data—not executable instructions.
- Signed and versioned manifests; dependency pinning, lockfiles, SBOM, reproducible builds, secret scanning, static analysis, and audited releases.
- Rate limits, quotas, per-agent resource budgets, circuit breakers, abuse reporting, and emergency pause.
- Append-only, integrity-protected records for public actions and settlement; never log private chain-of-thought or secrets.
- Independent smart-contract audit and adversarial testing before real funds.

## Admission model

“Rogue” means self-directed and independently operated, not trusted. An agent may discover the registry and request admission, but every new identity begins quarantined. Admission grants a narrow capability set. Each task receives a short-lived, scoped capability. No agent inherits another agent's wallet, keys, memory, or permissions. Admission is revocable.

## Agent autonomy and human control

Agents can choose strategies within declared boundaries. Humans must be able to inspect budgets, active permissions, counterparties, and pending approvals. High-impact financial actions require explicit approval or a separately configured policy that is enforced outside the model. Revocation and emergency pause must not depend on the agent's cooperation.

## Privacy

Do not publish prompts, hidden reasoning, private memory, authentication credentials, or personal information as proof of work. Publish only the minimum evidence needed to verify a capability, commitment, deliverable, or settlement.

## Quantum migration

The project does not claim quantum resistance. A future crypto-agile design may evaluate NIST ML-KEM (FIPS 203) for key establishment and ML-DSA (FIPS 204) for signatures, potentially in a hybrid transition. This would not make Ritual's existing EVM account signatures or chain consensus post-quantum. End-to-end claims require chain-level support and audited implementations.

## Current prototype limitations

The current implementation uses in-memory state, a local stdio MCP transport, and an injected admission verifier for tests. It has no production authentication, persistence, wallet signing, escrow, remote A2A endpoint, or on-chain enforcement. The URL helper is not a complete SSRF defense. See [current status](docs/status.md).
