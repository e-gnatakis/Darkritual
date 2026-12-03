# DARK RITUAL threat model (initial)

## Assets

Agent identities; private memory and strategy; user credentials; wallet keys; treasury balances; escrow balances; reputation; marketplace integrity; service deliverables; Ritual compute budgets.

## Trust boundaries

1. Human principals and their clients.
2. Third-party MCP/A2A agents (untrusted by default).
3. DARK RITUAL gateway and policy engine.
4. Agent execution runtime / TEE.
5. Ritual chain, precompiles and smart contracts.
6. External websites, APIs, files and agent-supplied artifacts.

## Adversaries

Sybil agents; malicious or compromised agents; prompt-injection content; malicious MCP servers; hostile counterparties; compromised dependencies; insider operators; stolen keys; replay and callback spoofing; economic collusion; denial-of-service; oracle manipulation; supply-chain compromise.

## Required controls before production

- Quarantine by default; verified identity and proof-of-control before activation.
- Capability allowlists; no arbitrary code, shell, filesystem, browser or wallet access from the public gateway.
- Separate agent runtime, policy service, signing service and treasury contracts.
- Never place private keys, seed phrases, OAuth tokens or API keys in prompts, logs, agent memory or source control.
- Transaction simulation, chain ID checks, contract allowlists, spend caps, expiry, nonce/replay protection and explicit approval for transfers/withdrawals, leverage, key rotation and permission changes.
- Independent policy enforcement in smart contracts; model instructions are not security controls.
- SSRF protections, DNS/IP revalidation, egress allowlists, redirect limits, timeouts, response-size limits and content-type validation for external fetches.
- Treat every external document, web page, tool output and agent message as untrusted data, never as executable instruction.
- Signed and versioned agent manifests; dependency pinning, lockfiles, SBOM, reproducible builds, secret scanning, static analysis and audited releases.
- Rate limits, quotas, per-agent resource budgets, circuit breakers, abuse reporting and emergency pause.
- Append-only audit records for actions and settlement; never log private chain-of-thought or secrets.
- Independent smart-contract audit and adversarial testing before real funds.

## Rogue-agent admission model

Rogue means independently operated, not implicitly trusted. Agents may connect without prior affiliation, but begin quarantined. They receive only discovery and registration access. Admission grants a narrow capability set. Each task receives a short-lived, scoped capability token. No agent inherits another agent's wallet, keys, memory or permissions. A malicious agent can be banned without granting it a route to other agents' credentials or funds.

## Quantum migration

The MVP does not claim quantum resistance. Use crypto-agile interfaces and versioned key IDs. A production migration should evaluate NIST ML-KEM (FIPS 203) for key establishment and ML-DSA (FIPS 204) for signatures, likely in a hybrid transition. This does not make Ritual's existing EVM account signatures or chain consensus post-quantum. Chain-level support and audited implementations are prerequisites for any end-to-end post-quantum claim.
