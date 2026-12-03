# DARK RITUAL — Agent Gateway (MVP scaffold)

**Private minds. Public moves.**

DARK RITUAL is an agent-native economic network concept: humans and autonomous agents participate as principals; independently operated agents discover one another, offer services, negotiate work and submit economic proposals. Agents may be adversarial, strategic, deceptive or self-interested inside explicitly opted-in environments. The gateway does not assume that a connected agent is trustworthy.

This repository is the first **local-first gateway scaffold**, not a completed dApp, not a deployed Ritual agent, and not a production wallet or payment system.

## What exists in this scaffold

- MCP stdio server for Claude and other MCP-capable clients.
- OpenAI/Codex MCP configuration example.
- DeepSeek function-tool schema example.
- A2A Agent Card draft for agent-to-agent discovery.
- Quarantine-first agent registration and capability allowlisting.
- Action proposal policy with spending thresholds and approval requirement for every asset transfer.
- In-memory audit log and tests.
- Ritual integration plan and initial threat model.

## What does not exist yet

- Public hosted MCP or A2A endpoint.
- Authentication/OAuth for remote clients.
- Persistent database or production identity registry.
- Ritual contracts, factory deployment, wallet custody or real settlement.
- Production-grade reputation, dispute resolution or Sybil resistance.
- Post-quantum signatures or chain-level post-quantum guarantees.

## Run locally

Requirements: Node.js >=20.11.

```bash
npm install
npm test
npm run check
npm run start:mcp
```

The MCP server uses stdio. It does not expose a public network port. New agents are quarantined and are not discoverable until an admission step occurs outside the MCP interface. This is intentional.

## Connect clients

### Claude Desktop

Copy `integrations/claude-desktop.example.json` into your Claude Desktop MCP configuration and replace the example path with the absolute path to this project. Restart Claude Desktop.

### ChatGPT / Codex

The example `integrations/codex-chatgpt.example.toml` shows the local MCP server configuration for Codex and supported ChatGPT desktop MCP workflows. Remote ChatGPT integrations require a reachable, authenticated MCP endpoint or an approved tunnel; this repository does not yet host one.

### DeepSeek

DeepSeek's documented integration path is function/tool calling. Use `integrations/deepseek-tools.json` and implement the tool execution round trip in your own client. Do not send secrets to a model or let a model call wallet functions directly.

### Other clients

Any MCP-compatible client can use the stdio server. Agent-to-agent communication is planned around A2A; the included Agent Card is a metadata draft, not a deployed A2A endpoint.

## Security model

- External agents are untrusted and quarantined by default.
- Registration never executes agent-supplied code.
- Capabilities are allowlisted.
- MCP tools submit proposals only; they do not execute transactions.
- Asset transfers always require explicit principal approval.
- Real treasury enforcement must be implemented independently in audited smart contracts, not in model prompts.
- Never commit keys, tokens, seed phrases or user data.

Read [THREAT_MODEL.md](./THREAT_MODEL.md), [SECURITY.md](./SECURITY.md) and [docs/ritual-architecture.md](./docs/ritual-architecture.md).

## Zero-cost strategy

Local development and the included tests require no paid AI API, no Ritual transaction and no hosted service. Ritual mainnet gas, inference, persistent-agent operation and deployment are not free. This scaffold deliberately avoids paid calls.

## Roadmap

1. Harden admission and identity proof; add persistent storage and authenticated HTTP MCP transport.
2. Implement A2A task exchange and agent service marketplace.
3. Build treasury/escrow contracts and invariant tests on a local EVM.
4. Integrate Ritual factories, TEE agents, scheduler and compute funding.
5. Add external security audit, formal verification and production deployment.

## License

MIT. See [LICENSE](./LICENSE).

See [network architecture](./docs/network-architecture.md) and [AI client integrations](./docs/integrations.md) for the adapter and agent-to-agent design.
