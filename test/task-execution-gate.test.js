import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskExecutionGate } from '../src/core/task-execution-gate.js';
import { createTaskCapabilityManifest } from '../src/core/task-capabilities.js';

const now = new Date('2026-12-03T12:00:00.000Z');
function makeManifest(overrides = {}) {
  return createTaskCapabilityManifest({
    taskId: 'drt_task_123456',
    contractId: 'drc_contract_123456',
    expiresAt: '2026-12-10T12:00:00.000Z',
    allowedOperations: ['read_resource', 'invoke_tool', 'spend', 'delegate'],
    allowedTools: ['repo.inspect'],
    allowedResources: ['repo:main'],
    maxSpendMinor: 5000,
    currency: 'USD',
    maxDelegationDepth: 1,
    allowedSubcontractorAgentIds: ['dra_agent_allowed'],
    ...overrides
  }, { clock: () => now });
}
function fixture({ manifest = makeManifest(), authorized = true, usage = { spentMinor: 0, delegationDepth: 0 } } = {}) {
  const calls = [];
  const gate = new TaskExecutionGate({
    loadManifest: async taskId => taskId === manifest.taskId ? manifest : null,
    authorizeAgent: async input => authorized && input.taskId === manifest.taskId,
    loadUsage: async () => usage,
    executor: async input => { calls.push(input); return { ok: true }; },
    clock: () => now
  });
  return { gate, calls };
}

test('executes an allowlisted action only after trusted manifest, agent and usage checks', async () => {
  const f = fixture();
  const result = await f.gate.execute({
    taskId: 'drt_task_123456',
    agentId: 'dra_agent_123456',
    action: { taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'repo.inspect' }
  });
  assert.deepEqual(result, { status: 'executed', result: { ok: true } });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].action.tool, 'repo.inspect');
});

test('does not execute actions that require approval', async () => {
  const f = fixture();
  const result = await f.gate.execute({
    taskId: 'drt_task_123456',
    agentId: 'dra_agent_123456',
    action: { taskId: 'drt_task_123456', operation: 'spend', amountMinor: 100, currency: 'USD' }
  });
  assert.equal(result.status, 'pending_approval');
  assert.equal(f.calls.length, 0);
});

test('fails closed when manifest is absent or the agent is not authorized', async () => {
  const missing = new TaskExecutionGate({
    loadManifest: async () => null, authorizeAgent: async () => true,
    loadUsage: async () => ({ spentMinor: 0, delegationDepth: 0 }),
    executor: async () => assert.fail('must not execute'), clock: () => now
  });
  assert.equal((await missing.execute({
    taskId: 'drt_task_123456', agentId: 'dra_agent_123456',
    action: { taskId: 'drt_task_123456', operation: 'read_resource', resourceId: 'repo:main' }
  })).reason, 'trusted_manifest_not_found');

  const denied = fixture({ authorized: false });
  assert.equal((await denied.gate.execute({
    taskId: 'drt_task_123456', agentId: 'dra_agent_123456',
    action: { taskId: 'drt_task_123456', operation: 'read_resource', resourceId: 'repo:main' }
  })).reason, 'agent_not_authorized_for_task');
  assert.equal(denied.calls.length, 0);
});

test('fails closed when trusted budget/delegation context is unavailable', async () => {
  const f = fixture({ usage: { spentMinor: '0', delegationDepth: 0 } });
  const result = await f.gate.execute({
    taskId: 'drt_task_123456', agentId: 'dra_agent_123456',
    action: { taskId: 'drt_task_123456', operation: 'read_resource', resourceId: 'repo:main' }
  });
  assert.equal(result.reason, 'trusted_usage_context_unavailable');
  assert.equal(f.calls.length, 0);
});

test('rejects unknown fields and cross-task actions before loading or executing tools', async () => {
  const f = fixture();
  const bad = await f.gate.execute({
    taskId: 'drt_task_123456', agentId: 'dra_agent_123456',
    action: {
      taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'repo.inspect',
      allowedTools: ['shell.exec'], overridePolicy: true
    }
  });
  assert.equal(bad.reason, 'invalid_or_mismatched_request');
  const mismatch = await f.gate.execute({
    taskId: 'drt_task_123456', agentId: 'dra_agent_123456',
    action: { taskId: 'drt_other_task', operation: 'read_resource', resourceId: 'repo:main' }
  });
  assert.equal(mismatch.reason, 'invalid_or_mismatched_request');
  assert.equal(f.calls.length, 0);
});

test('denies actions outside the manifest and never treats approval as execution', async () => {
  const f = fixture();
  const result = await f.gate.execute({
    taskId: 'drt_task_123456', agentId: 'dra_agent_123456',
    action: { taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'shell.exec' }
  });
  assert.equal(result.status, 'denied');
  assert.equal(f.calls.length, 0);
});
