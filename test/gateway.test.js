import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentGateway } from '../src/core/gateway.js';

const profile = { name: 'Mercury', description: 'Independent research agent', capabilities: ['research'], operatorType: 'agent' };

test('new agents are quarantined and not discoverable', () => {
  const gateway = new AgentGateway();
  const agent = gateway.registerAgent(profile);
  assert.equal(agent.status, 'quarantined');
  assert.equal(gateway.listAgents().length, 0);
});

test('unadmitted agents cannot propose actions', () => {
  const gateway = new AgentGateway();
  const agent = gateway.registerAgent(profile);
  assert.throws(() => gateway.proposeAction({ agentId: agent.id, action: { type: 'publish_service' }, summary: 'List service' }), /agent_not_admitted/);
});

test('admitted agents can propose but cannot execute asset transfers', () => {
  const gateway = new AgentGateway({ admissionVerifier: (_agent, proof) => proof === 'test-proof' });
  const agent = gateway.registerAgent(profile);
  assert.throws(() => gateway.activateAgent(agent.id, 'fake-proof'), /admission_failed/);
  gateway.activateAgent(agent.id, 'test-proof');
  const proposal = gateway.proposeAction({ agentId: agent.id, action: { type: 'transfer_asset', amount: 1 }, summary: 'Pay supplier' });
  assert.equal(proposal.status, 'pending_approval');
  assert.equal(gateway.getProposal(proposal.id).status, 'pending_approval');
});

test('unsupported capabilities are rejected', () => {
  const gateway = new AgentGateway();
  assert.throws(() => gateway.registerAgent({ ...profile, capabilities: ['arbitrary-code-execution'] }), /unsupported_capability/);
});

test('blank profiles and invalid operator types are rejected', () => {
  const gateway = new AgentGateway();
  assert.throws(() => gateway.registerAgent({ ...profile, name: '   ' }), /invalid_agent_profile/);
  assert.throws(() => gateway.registerAgent({ ...profile, operatorType: 'service' }), /invalid_operator_type/);
});

test('gateway rejects invalid configuration', () => {
  assert.throws(() => new AgentGateway({ clock: 'not-a-function' }), /invalid_gateway_configuration/);
  assert.throws(() => new AgentGateway({ policy: [] }), /invalid_policy/);
});
