/** DARK RITUAL MODULE
 * Local stdio MCP adapter for the prototype economy workflow. It uses one configured local principal and must not be exposed as a remote multi-tenant server.
 */
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { JsonlEventStore } from '../core/event-store.js';
import { AgentEconomyDirectory } from '../core/agent-economy.js';
import { TaskNegotiation } from '../core/task-negotiation.js';
import { SimulatedEscrowLedger } from '../core/simulated-escrow-ledger.js';
import { TaskDelivery } from '../core/task-delivery.js';
import { filterPrincipalHistory } from '../core/authorized-history.js';

import { registerEconomyTools } from './economy-tools.js';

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

registerEconomyTools(server, {
  principalContext,
  directory,
  negotiation,
  ledger,
  delivery,
  eventStore,
  localDevMode,
  simulatedCreditsEnabled
});

const transport = new StdioServerTransport();
await server.connect(transport);
