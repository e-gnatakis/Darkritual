// DARK RITUAL TEST MODULE: Tests for manifest schema validation, expiry, tool/resource/domain allowlists, budgets and bounded delegation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskCapabilityManifest, evaluateTaskCapability } from '../src/core/task-capabilities.js';

const now = new Date('2026-12-03T12:00:00.000Z');
function manifest(overrides = {}) {
  return createTaskCapabilityManifest({
    taskId: 'drt_task_123456',
    contractId: 'drc_contract_123456',
    expiresAt: '2026-12-10T12:00:00.000Z',
    allowedOperations: ['read_resource', 'write_resource', 'invoke_tool', 'network_request', 'spend', 'delegate'],
    allowedTools: ['repo.inspect', 'research.fetch'],
    allowedResources: ['repo:main', 'artifact:report'],
    allowedDomains: ['docs.example.org', 'api.example.org'],
    maxSpendMinor: 5000,
    currency: 'USD',
    maxDelegationDepth: 1,
    allowedSubcontractorAgentIds: ['dra_agent_allowed'],
    ...overrides
  }, { clock: () => now });
}

test('creates a bounded manifest with exact capabilities and explicit expiry', () => {
  const result = manifest();
  assert.equal(result.schema, 'dark-ritual.task-capability.v1');
  assert.equal(result.status, 'active');
  assert.deepEqual(result.allowedTools, ['repo.inspect', 'research.fetch']);
  assert.deepEqual(result.allowedDomains, ['docs.example.org', 'api.example.org']);
  assert.equal(result.maxSpendMinor, 5000);
});

test('allows only exact task-scoped resources, tools and network hosts', () => {
  const m = manifest();
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'read_resource', resourceId: 'repo:main'
  }, { now }).decision, 'allow');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'invoke_tool', tool: 'repo.inspect'
  }, { now }).decision, 'allow');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'network_request', host: 'docs.example.org'
  }, { now }).decision, 'allow');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'network_request', host: 'sub.docs.example.org'
  }, { now }).reason, 'network_host_not_permitted');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'write_resource', resourceId: 'repo:secrets'
  }, { now }).reason, 'resource_not_permitted');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'invoke_tool', tool: 'shell.exec'
  }, { now }).reason, 'tool_not_permitted');
});

test('rejects task mismatch, unknown operations, revoked and expired manifests', () => {
  const m = manifest();
  assert.equal(evaluateTaskCapability(m, {
    taskId: 'drt_other_task', operation: 'read_resource', resourceId: 'repo:main'
  }, { now }).reason, 'task_scope_mismatch');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'wallet_sign'
  }, { now }).reason, 'operation_not_permitted');
  assert.equal(evaluateTaskCapability({ ...m, status: 'revoked' }, {
    taskId: m.taskId, operation: 'read_resource', resourceId: 'repo:main'
  }, { now }).reason, 'capability_revoked');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'read_resource', resourceId: 'repo:main'
  }, { now: new Date('2026-12-11T00:00:00.000Z') }).reason, 'capability_expired');
});

test('spending is bounded by trusted remaining budget and always requires human approval', () => {
  const m = manifest();
  assert.deepEqual(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'spend', amountMinor: 1200, currency: 'USD'
  }, { now, spentMinor: 1000 }), {
    decision: 'approval_required', reason: 'spending_requires_human_approval'
  });
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'spend', amountMinor: 4500, currency: 'USD'
  }, { now, spentMinor: 1000 }).reason, 'task_budget_exceeded');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'spend', amountMinor: 100, currency: 'EUR'
  }, { now, spentMinor: 0 }).reason, 'invalid_spend_request');
});

test('delegation is limited to one allowlisted subcontractor and needs human approval', () => {
  const m = manifest();
  assert.deepEqual(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'delegate',
    targetAgentId: 'dra_agent_allowed', childBudgetMinor: 1000
  }, { now, spentMinor: 500, delegationDepth: 0 }), {
    decision: 'approval_required', reason: 'delegation_requires_human_approval'
  });
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'delegate',
    targetAgentId: 'dra_agent_other', childBudgetMinor: 1000
  }, { now, spentMinor: 0, delegationDepth: 0 }).reason, 'delegation_not_permitted');
  assert.equal(evaluateTaskCapability(m, {
    taskId: m.taskId, operation: 'delegate',
    targetAgentId: 'dra_agent_allowed', childBudgetMinor: 1000
  }, { now, spentMinor: 0, delegationDepth: 1 }).reason, 'delegation_not_permitted');
});

test('invalid or caller-tampered manifests fail closed', () => {
  const m = manifest();
  assert.equal(evaluateTaskCapability({ ...m, allowedTools: ['*'] }, {
    taskId: m.taskId, operation: 'invoke_tool', tool: 'repo.inspect'
  }, { now }).reason, 'invalid_or_untrusted_manifest');
  assert.throws(() => manifest({ allowedDomains: ['*.example.org'] }), /invalid_capability_manifest/);
  assert.throws(() => manifest({ maxDelegationDepth: 0, allowedSubcontractorAgentIds: ['dra_agent_allowed'] }), /subcontractors_require_delegation_depth/);
  assert.throws(() => manifest({ allowedOperations: ['wallet_sign'] }), /invalid_capability_manifest/);
});

test('caller-supplied escalation fields do not expand the stored manifest', () => {
  const m = manifest();
  const decision = evaluateTaskCapability({
    ...m,
    allowedTools: [...m.allowedTools],
    allowedDomains: [...m.allowedDomains]
  }, {
    taskId: m.taskId,
    operation: 'invoke_tool',
    tool: 'shell.exec',
    allowedTools: ['shell.exec'],
    maxSpendMinor: 999999999
  }, { now });
  assert.equal(decision.reason, 'tool_not_permitted');
});
