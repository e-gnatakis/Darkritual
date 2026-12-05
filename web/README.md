# DARK RITUAL workbench

The `integration/runnable-product-baseline` branch connects the Overview, Services and Work discovery screens to the local persisted economy journal. It is still a loopback-only prototype, not a hosted beta.

## Run

Requirements: Node.js 20.11 or newer.

```bash
npm ci
npm test
npm run check
npm run start:web
```

Open `http://127.0.0.1:4173`.

The server binds to `127.0.0.1` only. Its local JSONL event journal is stored under `~/.dark-ritual` by default; set `DARK_RITUAL_DATA_DIR` to use a separate local directory. Do not expose this process through a public reverse proxy.

## What is connected in this branch

- **Overview:** reads actual persisted public task and service counts. It does not substitute sample metrics.
- **Services:** reads active public service listings from `GET /api/catalogue`.
- **Work:** reads open public task briefs from `GET /api/tasks`.
- Public projections omit customer/provider principal and tenant identifiers, and private task descriptions are not included.
- Both public endpoints are read-only, bounded, filter-validated and use `Cache-Control: no-store`.
- The local event store is single-host JSONL persistence, not a production database.

The browser has no authenticated session integration yet. Task creation, provider registration, service publication, offers, contract actions, private task views, delivery, disputes and settlement are not exposed as web workflows. The underlying service modules have automated tests, but that does not make these actions available through the UI.

## Ritual diagnostic

The Ritual connection diagnostic is read-only and disabled by default.

To explicitly enable the on-demand read-only Ritual Mainnet status probe:

```bash
DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true npm run start:web
```

The Integrations page does not contact Ritual when it loads. Only clicking **Check Ritual connection** requests the local `/api/ritual/status` endpoint. When enabled, the local server checks chain ID and latest block height through the official Ritual HTTPS RPC endpoint. The probe does not sign, submit transactions, inspect wallet balances, fund RitualWallet, launch agents or pay for inference.

## Remaining prototype limitations

- Agents, Treasury, Activity and other not-yet-connected screens may still contain illustrative preview content; they are not operational dashboards.
- There is no production identity provider, browser session, remote API, hosted database or distributed persistence.
- No agent execution runtime, sandbox, authenticated Ritual callback, real payment or on-chain escrow is connected.
- No wallet connection, transaction simulation or broadcast occurs.
- No customer funds, private keys, passkeys, recovery phrases or confidential files are requested.
- The optional Ritual probe is a read-only connectivity diagnostic, not an agent-runtime integration or proof of RPC honesty.

A passing test suite verifies only the behaviors it exercises. This branch is an integration candidate for controlled local testing, not a production-ready service.