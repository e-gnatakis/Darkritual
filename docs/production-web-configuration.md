# Production web configuration contract

The production configuration parser lives in `src/web/production-config.js`. It is deliberately separate from the local preview server: parsing configuration does not create a listener, connect to a database, run migrations, or start a production process.

This is an implementation step, **not a production deployment recipe**. The reverse-proxy controls, database-level tenant isolation, operational controls and deployment smoke tests must be completed before exposing the service.

## Required environment

| Variable | Requirement |
| --- | --- |
| `DATABASE_URL` | PostgreSQL URL with username, password, hostname, database path, and `sslmode=verify-full` |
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

The parser requires PostgreSQL TLS with certificate-chain and hostname verification (`sslmode=verify-full`). It rejects weaker `require` and `verify-ca` modes, insecure OIDC endpoints, malformed callback URLs, missing settings, malformed keys, and reuse of the same key for both stores.

## Current implementation boundary

The parser returns encoded key material so callers can decode it only at the point of use. `decodeProductionEncryptionKey()` returns a new Buffer; the caller owns it and should zero it during shutdown after all dependent stores are closed.

The tested host lifecycle now exists in `src/web/production-host.js`. It requires an injected PostgreSQL Pool, health-checks the database, verifies all checked-in migration checksums without writing schema changes, forces durable session/event stores, binds only after those checks pass, and closes the HTTP server and Pool on shutdown. It zeroes its in-memory encryption-key buffers when closed. The executable adapter and locked `pg` dependency are now present on the Phase One integration branch.

The executable adapter imports the locked `pg` driver, creates a bounded Pool, injects durable PostgreSQL stores, and handles SIGTERM/SIGINT. The operator migration command is `npm run migrate:production`; it uses a separate migration URL and requires `sslmode=verify-full`. The host defaults to loopback. Trusted ingress/proxy behavior, database-level tenant isolation, rate limits, controlled egress, monitoring, recovery drills and deployment smoke tests remain outstanding.

The runtime and migration commands are now executable in a controlled environment, but that is not a production-readiness verdict. Do not expose the service publicly.
