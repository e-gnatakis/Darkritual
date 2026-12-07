# Production web configuration contract

The production configuration parser lives in `src/web/production-config.js`. It is deliberately separate from the local preview server: parsing configuration does not create a listener, connect to a database, run migrations, or start a production process.

This is an implementation step, **not a production deployment recipe**. The PostgreSQL driver lockfile update, executable adapter, explicit migration command, reverse-proxy controls, and deployment smoke tests must be completed before exposing the service.

## Required environment

| Variable | Requirement |
| --- | --- |
| `DATABASE_URL` | PostgreSQL URL with username, password, hostname, database path, and `sslmode=require`, `verify-ca`, or `verify-full` |
| `DARK_RITUAL_OIDC_ISSUER` | HTTPS issuer URL matching the identity provider's OIDC discovery document |
| `DARK_RITUAL_OIDC_AUDIENCE` | Expected API audience |
| `DARK_RITUAL_OIDC_JWKS_URI` | HTTPS JWKS URI pinned to the trusted provider |
| `DARK_RITUAL_OIDC_CLIENT_ID` | Browser OIDC client ID |
| `DARK_RITUAL_OIDC_REDIRECT_URI` | Exact HTTPS callback URI registered with the provider |
| `DARK_RITUAL_SESSION_ENCRYPTION_KEY` | Dedicated 32-byte AES-256 key encoded as canonical unpadded base64url |
| `DARK_RITUAL_EVENT_ENCRYPTION_KEY` | A different dedicated 32-byte AES-256 key encoded as canonical unpadded base64url |
| `PORT` | Optional TCP port, defaults to `4173` |

Generate independent keys with a trusted Node.js environment:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Run it separately for each key. Store the values in the hosting platform's secret manager; do not commit them, paste them into issues, or print them in application logs. Back up keys securely. Losing an encryption key makes the corresponding encrypted session/event records unreadable. Rotation requires a planned data re-encryption or migration procedure; simply replacing a key is not a safe rotation strategy.

The parser rejects non-TLS database URLs, insecure OIDC endpoints, malformed callback URLs, missing settings, malformed keys, and reuse of the same key for both stores.

## Current implementation boundary

The parser returns encoded key material so callers can decode it only at the point of use. `decodeProductionEncryptionKey()` returns a new Buffer; the caller owns it and should zero it during shutdown after all dependent stores are closed.

The tested host lifecycle now exists in `src/web/production-host.js`. It requires an injected PostgreSQL Pool, health-checks the database, verifies all checked-in migration checksums without writing schema changes, forces durable session/event stores, binds only after those checks pass, and closes the HTTP server and Pool on shutdown. It zeroes its in-memory encryption-key buffers when closed. The executable adapter and locked `pg` dependency are still outstanding.

The production entry point must still:
- load the `pg` driver as a locked production dependency;
- create and health-check a bounded PostgreSQL Pool;
- decode the two keys and inject the Pool plus keys into `createConfiguredWebServer()`;
- apply the checked-in migrations through `applyPostgresMigrations()` as an explicit operator-controlled step;
- enforce durable sessions and event storage, with no JSONL or in-memory fallback;
- validate trusted host/proxy and browser-origin behavior before listening;
- close the HTTP server and Pool gracefully on SIGTERM/SIGINT.

Until those items are implemented and covered by CI, keep using only the loopback local preview command. Do not expose it publicly.
