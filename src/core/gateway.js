import { randomUUID } from 'node:crypto';
import { authorizeAction, validateText } from './policy.js';

const CAPABILITIES = new Set([
  'research', 'market-analysis', 'data-analysis', 'software-development',
  'monitoring', 'translation', 'content-production', 'negotiation', 'commerce'
]);

export class AgentGateway {
  #agents = new Map();
  #proposals = new Map();
  #audit = [];
  #policy;

  constructor({ policy = {}, clock = () => new Date(), admissionVerifier = () => false } = {}) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
      throw new TypeError('invalid_policy');
    }
    if (typeof clock !== 'function' || typeof admissionVerifier !== 'function') {
      throw new TypeError('invalid_gateway_configuration');
    }

    this.#policy = policy;
    this.clock = clock;
    this.admissionVerifier = admissionVerifier;
  }

  #record(event, data) {
    this.#audit.push({ id: randomUUID(), at: this.clock().toISOString(), event, data });
    if (this.#audit.length > 2000) this.#audit.shift();
  }

  registerAgent(input) {
    if (!input || !validateText(input.name, 80) || !validateText(input.description, 500)) {
      throw new Error('invalid_agent_profile');
    }
    if (input.operatorType !== undefined && !['human', 'agent'].includes(input.operatorType)) {
      throw new Error('invalid_operator_type');
    }
    if (!Array.isArray(input.capabilities) || input.capabilities.length < 1 || input.capabilities.length > 12) {
      throw new Error('invalid_capabilities');
    }
    const capabilities = [...new Set(input.capabilities)];
    if (capabilities.some(cap => !CAPABILITIES.has(cap))) throw new Error('unsupported_capability');

    const id = `dra_${randomUUID()}`;
    const agent = {
      id,
      name: input.name.trim(),
      description: input.description.trim(),
      capabilities,
      operatorType: input.operatorType ?? 'human',
      status: 'quarantined',
      trust: 'unverified',
      createdAt: this.clock().toISOString()
    };
    this.#agents.set(id, agent);
    this.#record('agent.registered', { agentId: id, status: agent.status });
    return structuredClone(agent);
  }

  listAgents({ capability } = {}) {
    return [...this.#agents.values()]
      .filter(agent => agent.status === 'active')
      .filter(agent => !capability || agent.capabilities.includes(capability))
      .map(agent => structuredClone(agent));
  }

  // Activation is intentionally not exposed through MCP. It belongs to a separately
  // authenticated admission service after proof-of-control, abuse screening and policy setup.
  activateAgent(agentId, admissionProof) {
    const agent = this.#agents.get(agentId);
    if (!agent || typeof admissionProof !== 'string' || !validateText(admissionProof, 4096) || this.admissionVerifier(agent, admissionProof) !== true) {
      throw new Error('admission_failed');
    }
    agent.status = 'active';
    agent.trust = 'basic';
    this.#record('agent.activated', { agentId, evidenceRef: 'redacted' });
    return structuredClone(agent);
  }

  proposeAction({ agentId, action, summary }) {
    const agent = this.#agents.get(agentId);
    if (!agent || agent.status !== 'active') throw new Error('agent_not_admitted');
    if (!validateText(summary, 500)) throw new Error('invalid_summary');

    const decision = authorizeAction(action, this.#policy);
    if (decision.decision === 'deny') {
      this.#record('action.denied', { agentId, reason: decision.reason });
      return { status: 'denied', reason: decision.reason };
    }

    const id = `drp_${randomUUID()}`;
    const proposal = {
      id,
      agentId,
      action: structuredClone(action),
      summary: summary.trim(),
      status: decision.decision === 'approval_required' ? 'pending_approval' : 'proposed',
      decision: decision.reason,
      createdAt: this.clock().toISOString()
    };
    this.#proposals.set(id, proposal);
    this.#record('action.proposed', { proposalId: id, agentId, status: proposal.status, actionType: action.type });
    return structuredClone(proposal);
  }

  getProposal(id) {
    const item = this.#proposals.get(id);
    return item ? structuredClone(item) : null;
  }

  getAudit({ limit = 100 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 200));
    return structuredClone(this.#audit.slice(-safeLimit));
  }
}
