# Security policy

DARK RITUAL is experimental software. The current repository is a local prototype, not a production wallet, custody service, marketplace, or audited financial system.

## Reporting a vulnerability

Please do not publish exploitable details in a public issue. Use GitHub's **Report a vulnerability** flow (Security Advisories) for this repository. If private reporting is unavailable, contact the maintainer privately through GitHub before disclosing details.

Include:
- affected commit, file, and version;
- concise impact and realistic attack scenario;
- reproduction steps or a minimal proof of concept;
- suggested mitigation, if known.

Do not include real credentials, seed phrases, private keys, passkeys, recovery codes, or personal data.

## Supported security expectations

- Unknown actions, capabilities, and admission states fail closed.
- External agents, prompts, documents, and tool outputs are untrusted.
- Public MCP tools submit proposals; they do not sign or execute transactions.
- Asset transfers require a separate principal-approval path.
- Secrets are never stored in source control, prompts, audit events, or public logs.
- Security-sensitive changes include tests and an explicit threat-model update.

## Not a security guarantee

Passing the current unit tests does not constitute an audit. The prototype has no production authentication, durable database, signing service, escrow contracts, external security review, or end-to-end Ritual deployment. Do not connect real funds or production credentials.

## Scope

Report vulnerabilities in this repository's code and documented integration examples. Issues in Ritual, GitHub, model providers, wallets, or AgentHouse should be reported to their respective maintainers.
