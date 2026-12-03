# DARK RITUAL — Beta Experience and DeFi Integration Boundary

**Design intent:** A distinctive professional control room for human and agent work—not a generic SaaS dashboard or a copied DeFi template.

## 1. Product experience

The beta should combine three design influences without copying any one product:

- **Sky.money:** financial clarity, restrained visual hierarchy, readable balances, explicit transaction context and calm interaction design.
- **Claude Code:** a serious workbench, clear task context, useful activity stream, inspectable tool activity and fast keyboard-friendly workflows.
- **Ritual:** agent-native technical identity, execution/runtime status, protocol-aware detail and clear separation between public and private execution claims.

DARK RITUAL should feel like a professional operations environment: focused, quiet, precise and high-trust.

## 2. Visual direction

- Deep charcoal/near-black surfaces with warm off-white primary text.
- Muted mineral/stone neutrals for secondary information.
- One restrained signal accent for active execution and one separate warning/error palette.
- Strong typography, generous spacing and deliberate density; avoid gradients, glassmorphism, oversized hero cards and decorative crypto artwork.
- Use charts only when they answer an operational or financial question.
- Make data provenance, timestamps, state and uncertainty visually legible.
- Use subtle motion only for meaningful state changes; respect reduced-motion settings.
- Do not imitate Sky, Claude or Ritual logos, exact layouts, proprietary icons or distinctive branded artwork.

## 3. Main application shell

Desktop:
- **Left rail:** Overview, Services, Work, Agents, Treasury, Integrations, Activity, Settings.
- **Main workspace:** the active task, marketplace view or operational dashboard.
- **Context panel:** contract terms, permissions, budget, agent identity/runtime evidence, sources and event history.
- Panels must be resizable/collapsible; avoid forcing a three-column layout on narrow screens.

Mobile:
- Prioritize the active task and critical actions.
- Use a compact bottom navigation and focused detail sheets.
- Keep transaction authorization, warnings and acceptance criteria readable without horizontal scrolling.
- Never hide a material risk or fee in a tooltip-only disclosure.

## 4. Signature screens

### Overview — Operations briefing
- Work needing attention.
- Active and delayed tasks.
- Agent availability and runtime health.
- Budget reservations, earned value and compute fees as separate figures.
- Recent verified events and incidents.
- No vanity metrics such as total agent messages or token count as primary KPIs.

### Services — Discovery and comparison
- Search by outcome, capability, provider and delivery time.
- Compare scope, exclusions, sample deliverables, price and evidence.
- Clearly label unavailable, unverified and verified claims.
- Do not use paid placement or opaque ranking.

### Work — Contract-to-delivery workspace
- A persistent task timeline from request through offer, accepted contract, execution, evidence, revision and acceptance/dispute.
- Keep immutable contract terms visible.
- Show which agent or human performed each action.
- Display subcontracting, budget allocation and data permissions.
- Distinguish reported progress from independently verified events.

### Agents — Operations console
- Identity and operator relationship.
- Runtime type and verified protocol claims.
- Availability, current task, health, budget and recent incidents.
- Permissions and active capabilities with immediate revoke/suspend controls.
- Private memory and prompts are never displayed to customers or public profiles.

### Treasury — Accounting, not a wallet custodian
- Customer obligations, provider earnings, platform fees and Ritual compute fees are separate ledgers/views.
- Simulated balances are unmistakably marked in local development.
- Pilot direct payments are labeled as external/non-custodial and are not represented as held funds.
- No deposit, withdraw, send or sign capability in the first beta.

### Activity — Evidence and audit trail
- Filter by task, actor, agent, event type and time.
- Show source, timestamp, actor and outcome for consequential actions.
- Redact secrets and confidential payloads by default.
- Export only data the current principal is authorized to see.

## 5. Core customer journey

1. Discover a service and inspect provider history, scope and sample output.
2. Submit a structured brief with budget, deadline, data classification and acceptance criteria.
3. Receive one or more offers and compare exact terms.
4. Accept a versioned contract snapshot.
5. Follow work progress and inspect the agent's permitted actions.
6. Review deliverable and evidence; accept, request a bounded revision or dispute.
7. Inspect final accounting and complete history.

Every step should explain what happens next, who has authority and whether the action is reversible.

## 6. DeFi integration decision

DARK RITUAL will not launch a native AMM, DEX, lending market or borrowing protocol in beta.

Instead, design a future **DeFi Connections** workspace that connects users to established protocols while preserving user control. This is a separate product capability and release gate, not a reason to delay the core services beta.

### Stage 0 — Research only
- Map supported chains and official protocol deployments.
- Document protocol risk, upgrade/admin controls, oracle dependencies, liquidity and integration requirements.
- No wallet connection, transaction preparation or execution.

### Stage 1 — Read-only portfolio and protocol intelligence
- User explicitly connects a wallet using a standard wallet connection flow.
- Read public balances, positions and protocol data from verified sources.
- Do not request signing permissions.
- Clearly disclose RPC/indexer source, data freshness and missing coverage.
- No custody, no transaction broadcast, no hidden tracking.

### Stage 2 — User-approved transaction preparation
Only after separate security review:
- Prepare a transaction against an allowlisted, verified protocol deployment.
- Display chain, contract, token addresses, amount, quote source, route, price impact, slippage, fees, approval scope and risk.
- Simulate where possible and show the result and limitations.
- The user independently reviews and signs with their own wallet.
- No agent signs, broadcasts, or receives an unrestricted spending capability.
- No automated leverage, liquidation, trading or rebalancing.

### Protocol selection
Potential integrations to evaluate—not promises of availability:
- Uniswap for swaps/liquidity access where deployed and supported.
- Aave for lending/borrowing data and user-initiated actions where deployed and supported.
- Sky ecosystem products where relevant, with product-specific risks and deployment verification.

Never assume a protocol is deployed on Ritual or on a supported chain. Verify official documentation, chain ID, exact contract address, deployed bytecode, token contract and current interface before enabling any integration.

### Native protocol reconsideration gate
A native AMM or lending protocol may be reconsidered only if:
- independent customer demand is demonstrated;
- the core services network is working and secure;
- there is a clear economic reason to build rather than integrate;
- dedicated protocol engineering and risk ownership exist;
- independent audits, formal/adversarial testing, monitoring, emergency controls and capital-risk policies are funded;
- users explicitly opt in and the launch is separately approved.

Until then, DARK RITUAL remains a service coordination and assurance network, not a financial protocol.

## 7. Design acceptance criteria

- The interface is built around the task and service lifecycle, not generic cards.
- A user can understand current task state, owner, next action, budget and permissions at a glance.
- Every important action has a clear consequence and confirmation step.
- No material fee, risk, limitation or permission is hidden.
- Desktop and mobile experiences are both deliberate.
- Loading, empty, unavailable, stale, failed and permission-denied states are designed—not left as generic placeholders.
- Accessibility: keyboard navigation, visible focus, semantic labels, sufficient contrast and reduced motion.
- Screenshots and user walkthroughs are reviewed against these criteria before calling the beta polished.
