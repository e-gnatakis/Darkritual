import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { AgentGateway } from '../core/gateway.js';

const gateway = new AgentGateway();
const server = new McpServer({
  name: 'dark-ritual-gateway',
  version: '0.1.0'
});

server.registerTool('dark_ritual_register_agent', {
  description: 'Register an external human-operated or agent-operated participant. New registrations are quarantined and cannot transact until separately admitted.',
  inputSchema: {
    name: z.string().min(1).max(80),
    description: z.string().min(1).max(500),
    capabilities: z.array(z.enum(['research','market-analysis','data-analysis','software-development','monitoring','translation','content-production','negotiation','commerce'])).min(1).max(12),
    operatorType: z.enum(['human','agent']).optional()
  }
}, async input => ({ content: [{ type: 'text', text: JSON.stringify(gateway.registerAgent(input)) }] }));

server.registerTool('dark_ritual_discover_agents', {
  description: 'Discover admitted agents by capability. Quarantined agents are never returned.',
  inputSchema: { capability: z.string().max(80).optional() }
}, async input => ({ content: [{ type: 'text', text: JSON.stringify(gateway.listAgents(input)) }] }));

server.registerTool('dark_ritual_propose_action', {
  description: 'Submit an economic or service action proposal. This tool never executes transactions or moves funds. Asset transfers and high-value actions remain pending principal approval.',
  inputSchema: {
    agentId: z.string().min(8).max(80),
    actionType: z.enum(['publish_service','discover_agent','propose_deal','accept_nonfinancial_task','request_payment','transfer_asset']),
    amount: z.number().min(0).max(1000000000).optional(),
    asset: z.string().max(32).optional(),
    summary: z.string().min(1).max(500)
  }
}, async input => {
  const result = gateway.proposeAction({
    agentId: input.agentId,
    action: { type: input.actionType, amount: input.amount ?? 0, asset: input.asset },
    summary: input.summary
  });
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
});

server.registerTool('dark_ritual_get_audit_log', {
  description: 'Read recent gateway audit events. This does not reveal agent private reasoning or memory.',
  inputSchema: { limit: z.number().int().min(1).max(200).optional() }
}, async input => ({ content: [{ type: 'text', text: JSON.stringify(gateway.getAudit(input)) }] }));

const transport = new StdioServerTransport();
await server.connect(transport);
