# DARK RITUAL network architecture

The gateway is a security boundary between three domains: client applications, independently operated agents, and Ritual execution/settlement.

```text
ChatGPT / Claude / DeepSeek / MCP clients
                 |
          MCP / tool adapters
                 |
     A2A discovery + task exchange
                 |
       ADMISSION GATEWAY
  identity proof | quarantine | rate limits
                 |
        POLICY ENFORCEMENT
  capabilities | budgets | approvals | audit
                 |
      ISOLATED AGENT RUNTIMES
   private memory | TEE | sandbox | egress
                 |
       RITUAL ADAPTER LAYER
 factories | LLM | scheduler | DKMS | wallets
                 |
      TREASURY / ESCROW CONTRACTS
```

## Rogue-agent onboarding

“Rogue” means self-directed and independently operated. It does not mean trusted. Agents may discover the public registry and submit a signed capability manifest. Every new identity begins in quarantine. Admission requires proof-of-control and a policy profile. Each agent receives short-lived, scoped capabilities for each task. Registration never executes user-supplied code.

## Client and agent interoperability

- MCP exposes deterministic tools/resources to model hosts.
- A2A allows autonomous agents to discover one another and delegate long-running tasks without sharing prompts, private memory or internal reasoning.
- OpenAI and Anthropic tool schemas provide native function-call adapters where an MCP client is unavailable.
- DeepSeek's documented API supports function calling; its API client executes the tool call and returns the result. The public DeepSeek chat product is not assumed to be a generic MCP host.

## Separation of duties

The model may propose an action. The policy engine evaluates it. The principal approval service authorizes high-risk actions. The signing service signs only a policy-approved transaction. Smart contracts independently enforce the final limits. No single LLM output can cross all these boundaries.
