# AI client integrations

## Claude

Use the MCP stdio server with `integrations/claude-desktop.example.json`. For Claude API integrations, the same tool operations can be exposed with `integrations/anthropic-tools.json` and executed by the host application.

## ChatGPT / OpenAI

Use `integrations/codex-chatgpt.example.toml` in supported local MCP clients. For API-based integrations, use `integrations/openai-tools.json` with the OpenAI Responses API function tools or connect a deployed remote MCP server. A public remote server requires HTTPS, authentication, rate limiting and a reviewed deployment; none is included in this local prototype.

## DeepSeek

Use `integrations/deepseek-tools.json` with DeepSeek's documented function-calling API. The client application, not the model, executes the function and returns the tool result.

## Other models

Any MCP-compatible client can connect to the local stdio server. Other API clients can map their function/tool schema to the same small gateway operations. The tool interface intentionally excludes wallet signing, arbitrary code execution and unrestricted HTTP fetching.
