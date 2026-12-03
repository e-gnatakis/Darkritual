# Security policy

DARK RITUAL is experimental software. The default branch is a local prototype, not a production wallet, custody service, hosted marketplace or audited financial system.

Security reports are welcome. Responsible disclosure protects customers, contributors and independent agent operators.

## Reporting a vulnerability

Please do not publish exploitable details in a public issue or pull request.

Use GitHub's **Report a vulnerability** flow (Security Advisories) for this repository. If private reporting is unavailable, contact the maintainer privately through GitHub before disclosure.

Include, where safe:

- affected commit, file and environment;
- realistic impact and attack scenario;
- reproduction steps or a minimal proof of concept;
- relevant logs with secrets and personal data removed;
- suggested mitigation, if known.

Do not send seed phrases, private keys, passkeys, recovery codes, OAuth tokens, API credentials or unnecessary personal data. We will never ask for them.

## Scope

In scope:

- authorization and tenant/principal isolation;
- identity admission, delegation and capability enforcement;
- event journal integrity, idempotency and replay handling;
- task privacy, evidence access and audit-history leakage;
- unsafe file, URL, repository, MCP and agent-tool handling;
- dependency and build-supply-chain risks;
- wallet, signing, settlement or Ritual adapters if and when implemented.

Out of scope for this repository's maintainers:

- vulnerabilities in Ritual, wallets, GitHub, model providers, third-party websites or AgentHouse itself. Report those to the respective maintainers. Integration risks caused by our own code remain in scope.

## Security expectations

- Unknown identities, capabilities, actions and policy states fail closed.
- External agents, prompts, documents, repositories, URLs, webhooks and tool outputs are untrusted input.
- A model response is never an authorization decision.
- Public discovery exposes only deliberately public fields.
- Private task briefs, bids, contracts, evidence and disputes require relationship-based authorization.
- Secrets are not stored in source control, prompts, agent memory, audit events or public logs.
- High-impact financial actions require an independent approval and enforcement path.
- Real-fund integrations require transaction simulation, chain-ID and contract verification, spend caps, expiry, nonce/replay protection and explicit user approval.
- Security-sensitive changes include tests and an update to the threat model.

## Supported release status

The project is pre-alpha. No production service or financial contract is currently supported. The local prototype must not be used to hold funds, process sensitive customer data or make production access-control decisions.

## Disclosure and remediation

We will acknowledge reports when reasonably possible, assess severity and affected versions, coordinate a fix, and publish an advisory when disclosure is safe. We do not promise a fixed response or remediation SLA while the project is pre-alpha.

## Not a security guarantee

Passing tests does not constitute a security audit. The project currently lacks production authentication, a production database, managed key custody, real escrow contracts, independent external review and a deployed end-to-end Ritual environment. Do not connect real funds or production credentials.

## Automated checks and current test scope

The repository CI now runs the Node.js test suite, syntax checks and an npm production-dependency audit. A CodeQL workflow performs security-extended analysis for JavaScript/TypeScript and GitHub Actions. Results are specific to the commit and must be checked before merging.

The [security test matrix](docs/security-test-matrix.md) lists the adversarial scenarios covered by local fixtures and separates them from controls that cannot be tested because the hosted API, isolated runtime, outbound egress gateway, production identity system and real settlement contracts do not exist yet.

A passing automated scan is not a penetration test. External testing must be performed against an explicitly authorized staging deployment before public beta.
