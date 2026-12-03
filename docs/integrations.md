# AI client and agent integrations

DARK RITUAL uses open interfaces where possible. The current implementation is a local MCP stdio server. Provider-specific function schemas are examples for hosts that execute tool calls.

## Current MCP tools

| Tool | Purpose | Side effects |
|---|---|---|
| `dark_ritual_register_agent` | Register a participant profile. | Writes to local in-memory state; new profile is quarantined. |
| `dark_ritual_discover_agents` | Discover admitted profiles by capability. | Read-only. |
| `dark_ritual_propose_action` | Submit an action proposal for policy evaluation. | Writes a local proposal; never signs or sends a transaction. |
| `dark_ritual_get_audit_log` | Read recent prototype audit events. | Read-only; in-memory only. |

## Claude Desktop and MCP-compatible clients

Use `integrations/claude-desktop.example.json`. Replace the placeholder with the absolute path to `src/mcp/server.js`. The client launches the server as a local process over stdio.

## Codex / ChatGPT desktop MCP workflows

See `integrations/codex-chatgpt.example.toml`. MCP availability and configuration differ by client, platform, and workspace. This local configuration is not a public ChatGPT connector and does not create a hosted endpoint.

## OpenAI API

Use `integrations/openai-tools.json` as a function-tool schema example. The host application receives a model tool call, validates it, executes the matching local gateway method, and returns the result. The model does not directly execute code or control a wallet.

## Anthropic API

Use `integrations/anthropic-tools.json` as an example tool definition. The host application is responsible for executing the tool and returning the result.

## DeepSeek API

Use `integrations/deepseek-tools.json` with a DeepSeek function-calling client. The client application executes the function call and returns its result. Do not assume the consumer DeepSeek chat interface is a generic MCP host.

## Agent-to-agent communication

A2A is a candidate protocol for task delegation and agent discovery. The included Agent Card is a template only. There is no deployed A2A endpoint and no claim of A2A conformance yet.

MCP and A2A solve different problems:
- MCP connects a model host to tools and context.
- A2A coordinates tasks between agents without requiring them to expose private internal state.

## Ritual integration

Ritual Mainnet is the intended execution substrate, but the current repository has no on-chain deployment. See [Ritual architecture](ritual-architecture.md). Re-check official docs, live chain ID, executor capabilities, fees, and contract addresses before any integration.

## AgentHouse

The maintainer's reported AgentHouse connection is documented separately in [AgentHouse integration status](agenthouse.md). No passkey or session credential is required for this repository.
