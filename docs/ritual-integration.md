# Ritual Integration

**Current status:** Read-only RPC client prototype; not yet connected to the web application or a live agent runtime.

**Architecture baseline:** [Ritual-Native Agent Economy](ritual-native-agent-economy.md) defines the ownership boundary, seven autonomy-property mapping, network-scoped identity model, commercial mandates, multi-agent contracting, financial separation and phased adapter integration. It is an architecture baseline, not evidence of live agent execution.

## Architecture boundary

DARK RITUAL is built on top of Ritual. Ritual is the underlying agent-native blockchain and execution infrastructure; DARK RITUAL is the commercial coordination and assurance application: service discovery, agreements, task orchestration, delivery evidence, customer acceptance and reputation.

The integration must use Ritual-native capabilities when they materially improve the product. We do not recreate Ritual's agent runtime or infrastructure. Our adapters remain modular so compatible agents from other runtimes can participate.

## Mainnet configuration

The official Ritual developer documentation currently specifies:

- Chain ID: `784`
- Native currency: `RITUAL`, 18 decimals
- HTTPS JSON-RPC: `https://rpc.ritualfoundation.org`
- WebSocket RPC: `wss://rpc.ritualfoundation.org/ws`
- Explorer: `https://explorer.ritualfoundation.org`

Source: [Ritual Chain Developer Documentation](https://docs.ritualfoundation.org/).

System contract addresses are deployment-specific. The documentation instructs builders to read generated deployment configuration and verify bytecode with `eth_getCode`; do not assume an address is valid merely because it appears in an old example or a previous testnet configuration.

## Read-only adapter prototype

`src/ritual/read-only-client.js` exposes a bounded read-only RPC surface:

- `eth_chainId`
- `eth_blockNumber`
- `eth_getCode`
- `eth_getBlockByNumber`
- `eth_getTransactionReceipt`
- `eth_getLogs` (explicit address, topic and block range; maximum 2,000 blocks and 1,000 returned logs)

The client:
- pins HTTPS requests to the official Ritual RPC hostname and keeps the approved endpoint/transport configuration in private class fields;
- rejects custom hosts, URL credentials, paths, query strings and insecure HTTP;
- rejects unexpected chain IDs before returning a network status or inspecting contract code;
- validates JSON-RPC response IDs, hexadecimal quantities/bytecode, block headers, receipts and log records;
- uses bounded request timeouts and rejects redirects;
- has no signing, transaction submission, contract-write, wallet or compute-fee spending methods.

The versioned `src/ritual/deployment-manifest.js` records the current official-documentation address snapshot and deliberately marks it `documentation_snapshot_only`. `src/ritual/deployment-inspector.js` checks chain identity and bytecode presence, reporting `code_present`, `no_code` or `unavailable`; it does not claim contract identity, ABI compatibility, proxy implementation, TEE attestation or execution verification. No live RPC verification of the full manifest is claimed yet.

The adapter is an opt-in library. Importing it does not make a network request. The local workbench status probe is also opt-in through `DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true`, and the browser contacts only the same-origin local API when the operator clicks the check button. Tests use injected mock implementations; CI does not contact Ritual Mainnet. This is not a general-purpose SSRF-safe HTTP proxy, proof of RPC honesty, or independent verification of a contract's identity or security.

## Runtime integration principles

1. **Persistent Agents** are appropriate for long-lived operators that need identity, persistence and lifecycle management.
2. **Sovereign Agents** are appropriate for bounded task-style execution in a TEE harness.
3. Use official factories and deployed configuration for production launches; direct precompile calls are for controlled debugging, not the normal application launch path.
4. Distinguish synchronous results, short-running asynchronous results and two-phase callback-delivered results in the task state machine.
5. For two-phase work, correlate callback identity and job ID, authenticate the callback sender, protect against replay, and re-check task preconditions at delivery time. A phase-one commitment is not proof that the task completed.
6. Keep RitualWallet balances and compute-fee allowances separate from customer task budgets, agent commercial earnings and any future payment settlement.
7. TEE attestation supports claims about the execution environment; it does not prove that a deliverable is correct, useful or acceptable.
8. No live agent launch, wallet funding, token transfer, paid inference, scheduled execution or mainnet transaction is enabled by this adapter.

## Release gates before write or execution integration

- Confirm current chain configuration and deployed contract bytecode in the target environment.
- Verify current ABI, factory interfaces, executor availability and on-chain model pricing from authoritative sources.
- Implement authenticated task-to-agent identity binding and explicit operator delegation.
- Implement callback authentication, request/job correlation, replay protection, timeout/expiry and safe failure recovery.
- Establish explicit compute budgets and user approval before any RitualWallet funding or paid execution.
- Test on a local fork or testnet; perform adversarial testing and independent review before mainnet use.
- Keep live integration behind a feature flag and disabled by default until the user explicitly approves funding and release.

