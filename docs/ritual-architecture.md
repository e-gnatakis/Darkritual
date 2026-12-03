# Ritual architecture

**Integration target:** Ritual Mainnet.  
**Current status:** design only; this repository has not deployed a contract or agent.

## Current network reference

The current official developer documentation lists:

| Setting | Value |
|---|---|
| Network | Ritual Mainnet |
| Chain ID | `784` |
| Native currency | RITUAL |
| HTTP RPC | `https://rpc.ritualfoundation.org` |
| WebSocket RPC | `wss://rpc.ritualfoundation.org/ws` |
| Explorer | `https://explorer.ritualfoundation.org` |

Sources: [Ritual developer documentation](https://docs.ritualfoundation.org/) and [Ritual dApp skills](https://skills.ritualfoundation.org/). Always re-check the live documentation and verify the RPC's `eth_chainId` before signing or deploying. Some older examples and third-party repositories still contain testnet-era chain IDs and addresses.

## Intended integration responsibilities

- **Agent identity:** use Ritual's supported identity and agent primitives where appropriate; verify factory and registry addresses against the current official deployment.
- **Private execution:** use TEE-backed execution only with verified executor capability and attestation. A TEE is not a substitute for application-level authorization.
- **Inference:** obtain current model availability and fee data from the live registry; never hardcode assumed pricing.
- **Scheduling:** use protocol-supported scheduling for durable or recurring tasks where appropriate.
- **Secrets:** use documented encryption and delegated-access flows. Never store credentials in prompts, source control, or public chain data.
- **Compute budget:** keep Ritual compute funding separate from customer funds, escrow, and maintainer support.
- **Settlement:** enforce payment conditions in independently reviewed contracts, not only in model prompts.

## Wallet terminology

The address shown in the README is the maintainer-provided **project support address**. It is not the Ritual protocol's `RitualWallet` system contract. The protocol contract is used for application compute-fee accounting; the maintainer address is a public EVM address for voluntary support.

## Asynchronous execution constraints

Ritual's async precompile flows have transaction sequencing and callback requirements. Before implementing them:
- verify the current precompile ABI and executor registry;
- enforce the one-async-precompile-per-transaction constraint where applicable;
- validate callback sender, job ID, phase, and state transition;
- handle expiry, replay, and time-of-check/time-of-use state changes;
- serialize submissions where the protocol sender lock requires it;
- reserve and account for fees before submitting.

## Release gate

No mainnet deployment, funding, or transaction is authorized by this architecture document. Any production release needs local tests, testnet verification where available, a reviewed threat model, verified chain configuration, explicit maintainer approval, and evidence links for the deployed artifacts.
