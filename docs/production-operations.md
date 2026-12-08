# Production runtime operations

**Status:** Executable bootstrap and operator migration command are implemented on the Phase One integration branch. This document does not declare the system production-ready.

## Runtime and migration identities

Use two distinct PostgreSQL roles and credentials:

- **Migration role:** set `DARK_RITUAL_MIGRATION_DATABASE_URL` only for the operator migration command. It must use `sslmode=verify-full` and have the schema privileges required by the checked-in migrations.
- **Application role:** set `DATABASE_URL` for the web process. It must be a separate least-privilege role and must not own the schema or have migration/DDL privileges.

When both URLs are present, the migration command rejects identical database usernames. Keep both secrets out of source control, logs, command history and support bundles.

## Operator-controlled schema migration

1. Review the exact release commit and the SQL files under `migrations/`.
2. Provision/verify the dedicated migration role and the restricted application role out of band.
3. Set `DARK_RITUAL_MIGRATION_DATABASE_URL` to the migration role's TLS-verified connection URL.
4. Run `npm ci`.
5. Run `npm run migrate:production`.
6. Record the emitted applied/skipped migration list and the release commit.

The web process never applies migrations implicitly. Its startup preflight verifies the checked-in migration checksums against the database and fails closed if they differ or are missing.

## Starting the web host

Set the required production environment documented in `docs/production-web-configuration.md`, including `DATABASE_URL`, OIDC settings and two distinct 32-byte base64url encryption keys. Then run:

```sh
npm ci
npm run start:production
```

The listener defaults to `127.0.0.1`. Set `HOST` explicitly only after a trusted ingress/reverse proxy, network policy, request limits and monitoring are configured. The process handles SIGINT/SIGTERM by stopping the HTTP server, disposing the PostgreSQL stores, closing the pool and zeroing the host-owned key buffers.

## Current limitations

- The application role does not yet have database-enforced tenant RLS policies; tenant boundaries remain application-enforced.
- The production host is not deployed or externally exposed by this work.
- Rate limiting, tenant quotas, controlled egress/SSRF protection, production observability, backup/restore drills and incident procedures remain incomplete.
- The task executor is still an in-process policy prototype, not an isolated sandbox. Real agent execution and real financial operations remain disabled.
- JavaScript buffer zeroization is best-effort: copies may exist in runtime/crypto internals, garbage-collected memory, native allocations or crash dumps. It is not a hardware-backed secure-erasure guarantee.

**Production readiness remains NO-GO** until the remaining security boundaries are implemented and independently verified.
