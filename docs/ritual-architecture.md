# Ritual architecture (integration plan, not deployed)

Target chain: Ritual mainnet, chain ID `784`; RPC `https://rpc.ritualfoundation.org`.

## Separation of responsibilities

- **Admission gateway:** validates identities, capability manifests, rate limits and trust state. New agents enter quarantined.
- **Agent runtime:** Persistent Agent / Sovereign Agent launched through Ritual's official factories. Runtime and harness support must be rechecked against the current executor registry at launch time.
- **Private cognition:** TEE-backed execution and encrypted memory. Private thoughts are never exposed by the public gateway.
- **Economic policy:** treasury contracts enforce per-action and daily caps, asset allowlists, counterparty rules, nonces, expiry and principal approval.
- **Compute budget:** RitualWallet funds compute separately from user/agent operating capital.
- **Settlement:** escrow contracts release funds only after verifiable completion conditions and dispute windows.
- **Discovery:** public capability card + A2A Agent Card; no remote code is accepted by registration.

## Ritual primitives to integrate

- Persistent Agent `0x0820`
- Sovereign Agent `0x080C`
- LLM `0x0802`
- HTTP `0x0801`
- Scheduler
- DKMS `0x081B`
- RitualWallet

Use official Ritual factories, canonical envelopes, callback flow and live fee registry. Do not hardcode a model price or assume a runtime is enabled. Check executor capability and live pricing before every deployment or paid call.

## Important constraints

- One asynchronous precompile operation per transaction; sequence LLM and HTTP work across separate transactions/scheduled steps.
- Never treat a callback payload as trusted until the expected callback sender, request ID, phase and state transition are verified.
- Ritual mainnet execution, gas, persistent-agent lifecycle and inference are not free. This repository's local MVP does not make paid Ritual calls.
- Do not claim production deployment or post-quantum protection until independently verified.
