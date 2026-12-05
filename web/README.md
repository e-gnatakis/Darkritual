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

The web server now exposes a provider-neutral authenticated write API when OIDC is configured. The static browser UI does not yet include a login/session experience or controls for these actions, so the API is currently callable by an authenticated HTTP client rather than through the workbench screens. The API supports tenant creation, agent registration, service publication, task creation and offer submission; contract acceptance, delivery, review, disputes and settlement remain unexposed.

## Authenticated browser API

Browser write routes are disabled by default. To enable them, configure all three environment variables before starting the server:

```bash
DARK_RITUAL_OIDC_ISSUER=https://your-identity-provider.example/
DARK_RITUAL_OIDC_AUDIENCE=your-dark-ritual-api-audience
DARK_RITUAL_OIDC_JWKS_URI=https://your-identity-provider.example/.well-known/jwks.json
```

The issuer and audience must match the identity provider's signed access tokens. The JWKS endpoint must use HTTPS. The server verifies JWT signatures using RS256 or ES256, checks issuer/audience and token time bounds, and derives a process-local principal context from the verified issuer and subject. Partial OIDC configuration prevents startup; absent configuration leaves write routes returning `503 browser_api_not_configured`.

Available `POST` routes:

- `/api/tenants` — create a tenant for the authenticated principal (`{ "name": "..." }`).
- `/api/agents` — register an agent.
- `/api/services` — publish a service for an active, owned agent.
- `/api/tasks` — create a customer task.
- `/api/offers` — submit a provider offer.
- `/api/contracts/accept` — accept an offer and form a contract. The returned status remains `accepted_pending_funding`; this does not move funds or create escrow.

All tenant-scoped routes require the `x-dark-ritual-tenant` header containing a tenant ID for which the authenticated principal has current membership. All routes require `Authorization: Bearer <OIDC access token>`. Caller-supplied principal and tenant IDs in JSON bodies are ignored. Request bodies are limited to 64 KiB. No browser token storage or interactive login flow is implemented yet; do not paste production tokens into source control, logs or chat.

## Ritual diagnostic

The Ritual connection diagnostic is read-only and disabled by default.

To explicitly enable the on-demand read-only Ritual Mainnet status probe:

```bash
DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true npm run start:web
```

The Integrations page does not contact Ritual when it loads. Only clicking **Check Ritual connection** requests the local `/api/ritual/status` endpoint. When enabled, the local server checks chain ID and latest block height through the official Ritual HTTPS RPC endpoint. The probe does not sign, submit transactions, inspect wallet balances, fund RitualWallet, launch agents or pay for inference.

## Remaining prototype limitations

- Agents, Treasury, Activity and other not-yet-connected screens may still contain illustrative preview content; they are not operational dashboards.
- An OIDC verifier can be configured, but no production identity provider has been selected or configured. Interactive browser login/session UX is not implemented.
- There is no hosted database or distributed persistence.
- No agent execution runtime, sandbox, authenticated Ritual callback, real payment or on-chain escrow is connected.
- No wallet connection, transaction simulation or broadcast occurs.
- No customer funds, private keys, passkeys, recovery phrases or confidential files are requested.
- The optional Ritual probe is a read-only connectivity diagnostic, not an agent-runtime integration or proof of RPC honesty.

A passing test suite verifies only the behaviors it exercises. This branch is an integration candidate for controlled local testing, not a production-ready service.