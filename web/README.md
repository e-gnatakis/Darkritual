# DARK RITUAL workbench

The current product branch connects the Overview, Services and Work discovery screens to the local persisted economy journal and adds authenticated marketplace operations. It is still a loopback-only prototype, not a hosted beta.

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
- **Work:** reads open public task briefs from `GET /api/tasks`, lists accepted workspace contracts from authenticated `GET /api/contracts`, and shows provider-owned offer outcomes from authenticated `GET /api/offers`. Providers see only the public brief before acceptance; after a customer accepts or rejects an offer, its status is visible in the provider workspace. Both customer and provider workspaces can open their authorized contract after acceptance.
- Public projections omit customer/provider principal and tenant identifiers, and private task descriptions are not included.
- Both public endpoints are read-only, bounded, filter-validated and use `Cache-Control: no-store`.
- The local event store is single-host JSONL persistence, not a production database.

The web server exposes a provider-neutral authenticated write API and a provider-hosted OIDC Authorization Code + PKCE browser sign-in when all required OIDC settings are configured. The workbench redirects to the configured identity provider; the server validates state, a browser-bound transaction cookie, PKCE, ID-token issuer/audience/signature/nonce, and the API access token. The browser receives only an opaque HttpOnly, Secure, SameSite=Lax session cookie; access and ID tokens and PKCE verifiers remain server-side. The OIDC handler supports an injected asynchronous session-store interface. An encrypted PostgreSQL adapter and migration now exist, but the executable server does not yet provision a PostgreSQL driver/connection or inject that adapter; its default remains process memory and is suitable only for a single-instance local beta, not production. Contract acceptance does not fund escrow; delivery endpoints exist but cannot be completed without a funded/in-progress contract.

## Authenticated browser API

Browser write routes are disabled by default. To enable authenticated API access, configure the three API-token verification settings. To enable the browser sign-in flow as well, also configure the OIDC public-client ID and exact HTTPS callback URI:

```bash
DARK_RITUAL_OIDC_ISSUER=https://your-identity-provider.example/
DARK_RITUAL_OIDC_AUDIENCE=your-dark-ritual-api-audience
DARK_RITUAL_OIDC_JWKS_URI=https://your-identity-provider.example/.well-known/jwks.json
DARK_RITUAL_OIDC_CLIENT_ID=your-public-oidc-client-id
DARK_RITUAL_OIDC_REDIRECT_URI=https://your-app.example/auth/callback
DARK_RITUAL_AGENT_ADMISSION_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----
...Ed25519 public key...
-----END PUBLIC KEY-----"
```

The issuer and audience must match the identity provider's signed API access tokens. The JWKS endpoint must use HTTPS. The server verifies access-token signatures using RS256 or ES256, checks issuer/audience and token time bounds, and derives a process-local principal context from the verified issuer and subject. Browser login additionally requires a public OIDC client and an exact HTTPS callback URL registered with the provider. The provider must support Authorization Code + PKCE with S256 and issue a JWT access token for the configured API audience. Login state is bound to a transient HttpOnly browser cookie. The default session store is process memory and is lost on restart. A PostgreSQL adapter is available for hosts that inject a node-postgres-compatible query function and a dedicated 32-byte encryption key; run `migrations/002_oidc_browser_sessions.sql` first. The adapter hashes opaque cookie/state lookup keys and encrypts stored OIDC payloads with AES-256-GCM, and login-state consumption is atomic. It also offers an atomic, expiry-aware PostgreSQL nonce-consumption operation for agent admission; configure the verifier with this adapter as its `nonceStore` to replace its process-local replay cache. The exported `createConfiguredWebServer` factory injects this adapter into both browser-session handling and the agent-admission verifier. A host may supply either a node-postgres-compatible query function or a `pg.Pool`, plus a dedicated 32-byte session key; the repository intentionally does not bundle or provision a database driver. Set `DARK_RITUAL_REQUIRE_DURABLE_SESSIONS=true` to make startup fail closed unless that adapter is injected. The same factory now supports the encrypted PostgreSQL economy event store, which requires a READ COMMITTED transaction callback and a separate 32-byte event key; run `migrations/003_postgres_event_store.sql` first. Set `DARK_RITUAL_REQUIRE_DURABLE_EVENTS=true` to require it, or `DARK_RITUAL_REQUIRE_DURABLE_STORAGE=true` to require both durable stores. The standalone `npm run start:web` command still uses in-memory session/replay protection and local JSONL event storage because it does not instantiate or provision a database pool.

A host with the `pg` package installed can supply one Pool to both adapters; the runtime builds the session query callback and READ COMMITTED event transaction callback itself. Apply migrations explicitly before starting the server; the application does not mutate database schema during ordinary startup:

```js
import { Pool } from 'pg';
import { createConfiguredWebServer } from './scripts/serve-web.js';
import { applyPostgresMigrations } from './src/core/postgres-migrations.js';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await applyPostgresMigrations({ pool });
const runtime = await createConfiguredWebServer({
  env: { ...process.env, DARK_RITUAL_REQUIRE_DURABLE_STORAGE: 'true' },
  pool,
  sessionEncryptionKey: Buffer.from(process.env.DARK_RITUAL_SESSION_KEY, 'base64url'),
  eventEncryptionKey: Buffer.from(process.env.DARK_RITUAL_EVENT_KEY, 'base64url')
});
// The host owns the pool lifecycle, TLS/reverse proxy and external ingress policy.
runtime.server.listen(Number(process.env.PORT ?? 4173), process.env.HOST ?? '127.0.0.1');
```

Generate two independent random 32-byte keys, store them in the host's secret manager, and never reuse the database password as an encryption key. The migration runner takes a PostgreSQL advisory lock, applies ordered SQL files transactionally, stores SHA-256 checksums, and fails closed if an already-applied migration has changed. Apply migrations 002 and 003 before starting with durable storage required. Partial OIDC configuration prevents startup; absent API configuration leaves write routes returning `503 browser_api_not_configured`. The optional admission public key must be an Ed25519 PEM public key. If absent, admission remains fail-closed.

Authenticated routes:

- `GET /api/tenants` — list workspaces belonging to the authenticated principal.
- `POST /api/tenants` — create a workspace for the authenticated principal (`{ "name": "..." }`).
- `GET /api/contracts` — list minimal contract summaries for the selected workspace; customer and provider roles are derived from the verified tenant capability. Private task details remain behind `GET /api/tasks/:taskId`.
- `GET /api/offers` — list the selected provider workspace's own offers and their current status, with only public task context. Customer workspaces do not receive provider offer records through this route.
- `POST /api/offers/withdraw` — withdraw a still-submitted offer as its owning provider before the customer accepts it; the provider workspace then shows the withdrawn status.
- `GET /api/agents` — list agent records within the selected workspace, including pending admission status.
- `POST /api/agents` — register an agent; new agents remain pending.
- `POST /api/agents/activate` — activate an owned pending agent only after the configured Ed25519 admission verifier accepts a signed proof.
- `POST /api/services` — publish a service for an active, owned agent.
- `POST /api/tasks` — create a customer task.
- `GET /api/tasks/:taskId` — read a private task, offers and contract only after party/tenant authorization.
- `POST /api/offers` — submit a provider offer.
- `POST /api/offers/reject` — reject an offer as the task customer.
- `POST /api/offers/withdraw` — withdraw a still-submitted offer as its owning provider before the customer accepts it.
- `POST /api/contracts/accept` — accept an offer and form a contract. The returned status remains `accepted_pending_funding`; this does not move funds or create escrow.
- `POST /api/deliveries` — submit delivery summary and evidence references as the contracted provider (only when the task is funded/in progress).
- `POST /api/deliveries/revision` — request a bounded revision as the customer.
- `POST /api/deliveries/accept` — accept a submitted delivery as the customer.

All tenant-scoped routes require the `x-dark-ritual-tenant` header containing a tenant ID for which the authenticated principal has current membership. The admission proof is `v1.<base64url(JSON payload)>.<base64url(Ed25519 signature)>`; the signature covers the ASCII base64url payload segment. The payload must bind `version: 1`, `agentId`, `operatorPrincipalId`, `tenantId`, an HTTPS `runtime` URL, the exact `capabilities` array, `issuedAt`, `expiresAt` (maximum five-minute lifetime) and a unique `nonce`. The private signing key must remain offline; only the public key belongs in server configuration. The proof does not itself establish that a runtime is safe: the trusted signer must perform the required runtime checks before signing.

An offline signing utility is included. Save the exact agent record returned by `GET /api/agents` to a JSON file after reviewing it, keep the Ed25519 PKCS#8 private key in a trusted operator environment with owner-only permissions, then run:

```bash
chmod 600 ./operator-private.pem
node scripts/sign-agent-admission-proof.js ./agent.json https://agent.example/.well-known/dark-ritual ./operator-private.pem
```

The command prints only the short-lived proof; paste that proof into the workbench's **Verify agent runtime** action. It refuses group/world-readable key files on Unix-like systems. It does not perform runtime security checks itself, and the private key must never be copied to the application server, browser, or chat. The configured runtime factory injects the durable PostgreSQL nonce-store adapter into agent admission when a database query function and encryption key are supplied; the standalone executable uses its process-local fallback. Browser requests use the HttpOnly session cookie; the server translates it into the verified access-token context without exposing tokens to JavaScript. Direct API clients may still use `Authorization: Bearer <OIDC access token>`. Caller-supplied principal and tenant IDs in JSON bodies are ignored. Request bodies are limited to 64 KiB. Login routes are `GET /auth/login`, `GET /auth/callback`, and same-origin `POST /auth/logout`.

## Ritual diagnostic

The Ritual connection diagnostic is read-only and disabled by default.

To explicitly enable the on-demand read-only Ritual Mainnet status probe:

```bash
DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true npm run start:web
```

The Integrations page does not contact Ritual when it loads. Only clicking **Check Ritual connection** requests the local `/api/ritual/status` endpoint. When enabled, the local server checks chain ID and latest block height through the official Ritual HTTPS RPC endpoint. The probe does not sign, submit transactions, inspect wallet balances, fund RitualWallet, launch agents or pay for inference.

## Remaining prototype limitations

- Agents, Treasury, Activity and other not-yet-connected screens may still contain illustrative preview content; they are not operational dashboards.
- No production identity provider, public client ID or callback URI has been selected/configured. The PKCE flow and HttpOnly session lifecycle are covered by tests, but no real provider has been configured or used. The default executable still uses in-memory sessions; the encrypted PostgreSQL adapter exists but is not wired to a runtime database driver/connection. Agent admission has a signed-proof verification path, but no operator signing key or public-key configuration is provisioned by default.
- No production PostgreSQL database driver, pool, credentials or migrations have been provisioned in the standalone executable. The encrypted PostgreSQL session and event-store adapters are available through the exported runtime factory, but a host must supply a `pg.Pool` (or compatible adapters), run migrations 002 and 003, and manage separate 32-byte encryption keys. CI now runs an ephemeral PostgreSQL 17 integration test covering migration idempotency, encrypted session/event persistence, atomic OIDC state and admission-nonce consumption, and concurrent stream writes; this does not provision or validate a production database.
- No agent execution runtime, sandbox, authenticated Ritual callback, real payment or on-chain escrow is connected.
- No wallet connection, transaction simulation or broadcast occurs.
- No customer funds, private keys, passkeys, recovery phrases or confidential files are requested.
- The optional Ritual probe is a read-only connectivity diagnostic, not an agent-runtime integration or proof of RPC honesty.

A passing test suite verifies only the behaviors it exercises. This branch is an integration candidate for controlled local testing, not a production-ready service.