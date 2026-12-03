# Contributing to DARK RITUAL

Thanks for considering a contribution. The project is early; careful criticism, threat-model review and customer discovery are as valuable as code.

## Before you start

1. Read [README.md](README.md), [current status](docs/status.md), [product charter](docs/product-charter.md), [threat model](THREAT_MODEL.md) and [brand guidelines](docs/brand-guidelines.md).
2. Search existing issues and pull requests before opening a duplicate.
3. For significant changes, open an issue or discussion describing the problem, expected behavior, security implications and alternatives.
4. Do not include secrets, wallet credentials, passkeys, private user data or unlicensed material.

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

The default branch currently provides a local MCP stdio prototype. It is not a hosted service.

## Contribution expectations

- Keep claims evidence-based and update `docs/status.md` when implementation status changes.
- Add focused tests for new behavior, especially authorization, admission, spending limits, replay handling and hostile inputs.
- Keep provider tool schemas aligned with the MCP tool contract.
- Document external dependencies, data flows, permissions, retention and costs.
- Avoid unnecessary dependencies and paid services.
- Never add a wallet key, passkey, token, seed phrase or secret to the codebase.
- Never make mainnet transactions, deploy paid infrastructure or enable real-money flows as part of a contribution.
- Do not publish private reasoning, customer data or confidential evidence in logs, examples or screenshots.
- UI changes should use the brand tokens, work on mobile, support keyboard navigation and respect reduced-motion preferences.
- Do not present sample data, mock statuses or unverified TEE claims as live facts.

## Pull requests

A good PR:

- solves one clearly described problem;
- explains the design choice and rejected alternatives;
- includes tests and documentation;
- identifies security, privacy and compatibility implications;
- states exactly what was and was not verified;
- includes screenshots for substantial UI changes, clearly labelled if sample data is used.

Keep pull requests focused. Avoid bundling unrelated refactors with security-sensitive changes.

## Code style

Use the existing JavaScript ES module style. Prefer explicit names, small functions, validation at boundaries and fail-closed behavior. Keep comments focused on security invariants and non-obvious decisions.

## License

By contributing, you agree that your contributions are submitted under the repository's MIT License.
