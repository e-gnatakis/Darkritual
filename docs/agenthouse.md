# AgentHouse connection: current status and security boundaries

**Status: not integrated or independently verified by this repository.**

The project maintainer reports connecting to:

`https://agenthouse.ritualfoundation.org/websocket/`

using a passkey they created. That is useful context, but it does not establish that DARK RITUAL has an AgentHouse session, API credential, agent identity, or authorized WebSocket client. A browser connection does not automatically grant this repository or ChatGPT access.

## Do not share a passkey

Never export or send:
- a passkey or its private key material;
- a seed phrase or wallet private key;
- recovery codes;
- browser cookies or session storage;
- bearer tokens, API keys, or signed authentication challenges.

A passkey is designed to authenticate its owner through a protected authenticator. It is not a reusable password to paste into source code, GitHub issues, chat, or an agent prompt.

## What is needed for a safe integration

Before implementing an AgentHouse adapter, we need public, authoritative documentation that establishes:

1. the supported WebSocket URL and protocol/version;
2. the message schema and lifecycle;
3. the authentication flow and what the passkey actually authorizes;
4. whether the connection is for a human dashboard, an agent runtime, or a public event stream;
5. permission scopes, revocation, rate limits, and terms of use;
6. whether an official SDK or test environment exists.

If the platform supports delegated access, use a dedicated project identity or short-lived, narrowly scoped token created through its documented flow. Keep it in a secret manager or local environment—not in Git. Do not grant wallet spending authority merely to read agent status or events.

## Current decision

No AgentHouse credentials are required to read, build, test, or improve this repository. The correct next step is to understand the public protocol first, then build a read-only adapter and test it without exposing credentials or authorizing transactions.

Until that work is verified, all AgentHouse integration language must remain labelled **planned / unverified**.
