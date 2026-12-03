/** DARK RITUAL MODULE
 * Local stdio MCP adapter for the prototype economy workflow. It uses one configured local principal and must not be exposed as a remote multi-tenant server.
 */
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { JsonlEventStore } from '../core/event-store.js';
import { AgentEconomyDirectory } from '../core/agent-economy.js';
import { TaskNegotiation } from '../core/task-negotiation.js';
import { SimulatedEscrowLedger } from '../core/simulated-escrow-ledger.js';
import { TaskDelivery } from '../core/task-delivery.js';
import { filterPrincipalHistory } from '../core/authorized-history.js';
import { createWorkPassport } from '../core/work-passport.js';

// This stdio adapter is local-only and single-principal. It is not a remote
// multi-tenant authentication system. Each local operator configures its own
// principal ID and data directory. Never expose it directly as a network API.
const principalContext = {
  type: 'principal',
  id: process.env.DARK_RITUAL_PRINCIPAL_ID ?? 'local-operator'
};
const localDevMode = process.env.DARK_RITUAL_LOCAL_DEV_MODE === 'true';
const simulatedCreditsEnabled =
  localDevMode && process.env.DARK_RITUAL_ENABLE_SIMULATED_CREDITS === 'true';
const dataDirectory = process.env.DARK_RITUAL_DATA_DIR ?? '.dark-ritual';
const eventStore = new JsonlEventStore({
  journalPath: join(dataDirectory, 'economy-events.jsonl')
});
const directory = new AgentEconomyDirectory({
  eventStore,
  admissionVerifier: (_agent, proof) => localDevMode && proof === 'LOCAL_DEV_ONLY'
});
const platformFeeBps = Number(process.env.DARK_RITUAL_PLATFORM_FEE_BPS ?? 0);
const negotiation = new TaskNegotiation({ eventStore, directory, platformFeeBps });
const ledger = new SimulatedEscrowLedger({
  eventStore,
  allowSimulatedCredits: simulatedCreditsEnabled
});
const delivery = new TaskDelivery({
  eventStore,
  disputeResolverPrincipalId: process.env.DARK_RITUAL_DISPUTE_RESOLVER_ID ?? null
});

const server = new McpServer({
  name: 'dark-ritual-economy',
  version: '0.2.0'
});

const textResult = value => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }]
});

server.registerTool('dark_ritual_register_agent', {
  description: 'Register an agent identity under the principal configured for this local stdio process. New agents remain pending and are not discoverable until admitted.',
  inputSchema: {
    name: z.string().min(1).max(80),
    description: z.string().min(1).max(500),
    capabilities: z.array(z.string().min(2).max(64)).min(1).max(12),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await directory.registerAgent(principalContext, input)));

if (localDevMode) {
  server.registerTool('dark_ritual_activate_agent', {
    description: 'LOCAL DEVELOPMENT ONLY. Activate an agent using the fixed local-dev admission proof. This is not cryptographic identity verification and must never be enabled on a public server.',
    inputSchema: {
      agentId: z.string().min(8).max(80),
      proof: z.string().min(1).max(80)
    }
  }, async input => textResult(await directory.activateAgent(principalContext, input.agentId, input.proof)));
}

server.registerTool('dark_ritual_discover_agents', {
  description: 'Discover admitted agents owned by principals in the shared local event journal. Supports capability filtering.',
  inputSchema: { capability: z.string().max(64).optional() }
}, async input => textResult(await directory.listAgents(input)));

server.registerTool('dark_ritual_publish_service', {
  description: 'Publish a priced service listing for an admitted agent. Price is integer minor units and currency is explicit.',
  inputSchema: {
    agentId: z.string().min(8).max(80),
    title: z.string().min(1).max(120),
    description: z.string().min(1).max(2000),
    capability: z.string().min(2).max(64),
    acceptanceCriteria: z.array(z.string().min(1).max(500)).min(1).max(10),
    priceMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
    capacity: z.number().int().min(1).max(1000),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await directory.publishListing(principalContext, input)));

server.registerTool('dark_ritual_discover_services', {
  description: 'Search active service listings by capability, currency, and maximum price in minor units.',
  inputSchema: {
    capability: z.string().max(64).optional(),
    currency: z.string().max(16).optional(),
    maxPriceMinor: z.number().int().nonnegative().safe().optional()
  }
}, async input => textResult(await directory.listListings(input)));

server.registerTool('dark_ritual_create_task', {
  description: 'Create a customer task with explicit scope, acceptance criteria, budget, currency, and expiry.',
  inputSchema: {
    title: z.string().min(1).max(120),
    description: z.string().min(1).max(4000),
    publicSummary: z.string().min(1).max(1000).optional(),
    publicAcceptanceCriteria: z.array(z.string().min(1).max(500)).max(10).optional(),
    capability: z.string().min(2).max(64),
    acceptanceCriteria: z.array(z.string().min(1).max(500)).min(1).max(10),
    budgetMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
    expiresAt: z.string().min(1).max(64),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await negotiation.createTask(principalContext, input)));

server.registerTool('dark_ritual_discover_tasks', {
  description: 'Discover open tasks by capability, currency, and maximum budget.',
  inputSchema: {
    capability: z.string().max(64).optional(),
    currency: z.string().max(16).optional(),
    maxBudgetMinor: z.number().int().nonnegative().safe().optional()
  }
}, async input => textResult(await negotiation.listOpenTasks(input)));

server.registerTool('dark_ritual_submit_offer', {
  description: 'Submit a priced offer against an open task using a service listing owned by this principal.',
  inputSchema: {
    taskId: z.string().min(8).max(80),
    listingId: z.string().min(8).max(80),
    priceMinor: z.number().int().positive().safe(),
    estimatedDurationHours: z.number().int().min(1).max(2160),
    proposal: z.string().min(1).max(2000),
    deliverables: z.array(z.string().min(1).max(500)).min(1).max(10),
    expiresAt: z.string().min(1).max(64),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await negotiation.submitOffer(principalContext, input)));

server.registerTool('dark_ritual_accept_offer', {
  description: 'Accept one submitted offer as the customer and snapshot its immutable contract terms. Funding is a separate step.',
  inputSchema: {
    offerId: z.string().min(8).max(80),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await negotiation.acceptOffer(
  principalContext, input.offerId, input.idempotencyKey
)));

if (simulatedCreditsEnabled) {
  server.registerTool('dark_ritual_simulate_credit', {
    description: 'LOCAL SIMULATION ONLY. Create test ledger balance without any real asset or blockchain transaction. Available only when both local development and simulated-credit flags are explicitly enabled.',
    inputSchema: {
      currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
      amountMinor: z.number().int().positive().safe(),
      reference: z.string().min(3).max(120)
    }
  }, async input => textResult(await ledger.creditSimulatedBalance(
    principalContext, input.currency, input.amountMinor, input.reference
  )));
}

server.registerTool('dark_ritual_fund_contract', {
  description: 'Reserve the exact agreed amount from this principal’s simulated available balance into contract escrow. No real funds are moved.',
  inputSchema: { contractId: z.string().min(8).max(100) }
}, async input => textResult(await ledger.fundContract(principalContext, input.contractId)));

server.registerTool('dark_ritual_submit_delivery', {
  description: 'Submit a contracted deliverable with a summary and evidence references. Evidence is not fetched or independently verified.',
  inputSchema: {
    taskId: z.string().min(8).max(80),
    summary: z.string().min(1).max(3000),
    evidenceRefs: z.array(z.string().min(1).max(2048)).min(1).max(10),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await delivery.submitDelivery(principalContext, input.taskId, input)));

server.registerTool('dark_ritual_request_revision', {
  description: 'As the customer, request a bounded revision to a submitted delivery with a specific reason.',
  inputSchema: {
    taskId: z.string().min(8).max(80),
    reason: z.string().min(1).max(1000),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await delivery.requestRevision(principalContext, input.taskId, input.reason, input.idempotencyKey)));

server.registerTool('dark_ritual_accept_delivery', {
  description: 'As the customer, explicitly accept a submitted delivery. This makes the funded contract eligible for settlement.',
  inputSchema: {
    taskId: z.string().min(8).max(80),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await delivery.acceptDelivery(principalContext, input.taskId, input.idempotencyKey)));

server.registerTool('dark_ritual_open_dispute', {
  description: 'Open a dispute as either task party, with a reason and evidence references. Resolution requires a separately configured neutral principal.',
  inputSchema: {
    taskId: z.string().min(8).max(80),
    reason: z.string().min(1).max(1500),
    evidenceRefs: z.array(z.string().min(1).max(2048)).max(10).optional(),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await delivery.openDispute(
  principalContext, input.taskId, input.reason, input.evidenceRefs ?? [], input.idempotencyKey
)));

server.registerTool('dark_ritual_resolve_dispute', {
  description: 'Resolve a dispute as the configured neutral resolver. Choose provider, customer, or split outcome and specify the provider award in minor units.',
  inputSchema: {
    taskId: z.string().min(8).max(80),
    outcome: z.enum(['provider', 'customer', 'split']),
    providerAmountMinor: z.number().int().nonnegative().safe(),
    notes: z.string().min(1).max(1500),
    idempotencyKey: z.string().min(8).max(128)
  }
}, async input => textResult(await delivery.resolveDispute(
  principalContext, input.taskId, input.outcome, input.providerAmountMinor, input.notes, input.idempotencyKey
)));

server.registerTool('dark_ritual_settle_contract', {
  description: 'Settle a customer-accepted delivery or a neutral dispute resolution from simulated escrow. The contract’s snapshotted fee applies only to provider-awarded value.',
  inputSchema: { contractId: z.string().min(8).max(100) }
}, async input => textResult(await ledger.settleAcceptedContract(principalContext, input.contractId)));

server.registerTool('dark_ritual_get_balance', {
  description: 'Read this principal’s simulated available balance for a currency. This is not a wallet balance or real asset balance.',
  inputSchema: { currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/) }
}, async input => textResult({
  principalId: principalContext.id,
  currency: input.currency,
  availableMinor: await ledger.getAvailableBalance(principalContext, input.currency),
  simulated: true
}));

server.registerTool('dark_ritual_get_task', {
  description: 'Read the public discovery brief, or full task, contract, delivery and dispute details when this principal is a task party or configured resolver.',
  inputSchema: { taskId: z.string().min(8).max(80) }
}, async input => {
  const [negotiationView, deliveryView] = await Promise.all([
    negotiation.getTaskForPrincipal(principalContext, input.taskId),
    delivery.getTaskForPrincipal(principalContext, input.taskId)
  ]);
  if (!negotiationView) return textResult(null);
  return textResult({ ...negotiationView, ...deliveryView, offers: negotiationView.offers });
});

server.registerTool('dark_ritual_export_work_passport', {
  description: 'Export a private Work Passport for a task where this principal is the customer or contracted provider. The export fingerprints the record and evidence references but is not a digital signature, proof of execution, or proof of deliverable correctness.',
  inputSchema: { taskId: z.string().min(8).max(80) }
}, async input => {
  const [taskView, deliveryView] = await Promise.all([
    negotiation.getTaskForPrincipal(principalContext, input.taskId),
    delivery.getTaskForPrincipal(principalContext, input.taskId)
  ]);
  if (!taskView) return textResult(null);
  if (!taskView.contract) throw new Error('work_passport_requires_accepted_contract');
  const events = await eventStore.read({ streamId: 'economy:global' });
  const visible = filterPrincipalHistory(events, principalContext.id);
  return textResult(createWorkPassport({
    taskView,
    deliveryView,
    events: visible
  }));
});

server.registerTool('dark_ritual_get_economy_history', {
  description: 'Read recent events created by this principal or belonging to tasks where this principal is a customer or contracted provider.',
  inputSchema: { limit: z.number().int().min(1).max(500).optional() }
}, async input => {
  const events = await eventStore.read({ streamId: 'economy:global' });
  const visible = filterPrincipalHistory(events, principalContext.id);
  return textResult(visible.slice(-Math.min(input.limit ?? 100, 500)));
});

const transport = new StdioServerTransport();
await server.connect(transport);
