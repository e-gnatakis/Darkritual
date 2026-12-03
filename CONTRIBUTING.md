# Contributing to DARK RITUAL

Thanks for considering a contribution. The project is early, and thoughtful criticism is as valuable as code.

## Before you start

1. Read the [README](README.md), [current status](docs/status.md), and [threat model](THREAT_MODEL.md).
2. Search existing issues and pull requests before opening a duplicate.
3. For significant changes, open an issue or discussion describing the problem, expected behavior, security implications, and alternatives.
4. Do not include secrets, wallet credentials, passkeys, private user data, or unlicensed material.

## Development setup

- Node.js 20.11+
- npm
- Git

```bash
npm install
npm test
npm run check
npm run start:mcp
```

The current server is a local MCP stdio prototype. It is not a hosted service.

## Contribution expectations

- Keep claims evidence-based and update `docs/status.md` when implementation status changes.
- Add focused tests for new behavior, especially authorization, admission, spending limits, and hostile inputs.
- Keep provider tool schemas aligned with the MCP tool contract.
- Document external dependencies, data flows, permissions, and costs.
- Avoid unnecessary dependencies and paid services.
- Never add a wallet key, passkey, token, or secret to the codebase.
- Never make mainnet transactions or deploy paid infrastructure as part of a contribution.

## Pull requests

A good PR:
- solves one clearly described problem;
- explains the design choice and rejected alternatives;
- includes tests and documentation;
- identifies security and compatibility implications;
- states exactly what was and was not verified.

Do not claim production readiness, audits, TEE guarantees, or on-chain execution unless independently evidenced.

## Code style

Use the existing JavaScript ES module style. Prefer explicit names, small functions, validation at boundaries, and fail-closed behavior. Keep comments focused on security invariants and non-obvious decisions.

## License

By contributing, you agree that your contributions are submitted under the repository's MIT License.
