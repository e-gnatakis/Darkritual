// DARK RITUAL TEST MODULE: Adversarial tests for hostile action objects, trusted callback failures and execution-gate fail-closed behavior.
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
function fixture({
  manifest = makeManifest(),
  authorized = true,
  usage = { spentMinor: 0, delegationDepth: 0 },
  loadManifest,
  authorizeAgent,
  loadUsage,
  executor,
  authorizeMandateAction = null,
  clock = () => now
} = {}) {
  const calls = [];
  const gate = new TaskExecutionGate({
    loadManifest: loadManifest ?? (async taskId => taskId === manifest.taskId ? manifest : null),
    authorizeAgent: authorizeAgent ?? (async input => authorized && input.taskId === manifest.taskId),
    loadUsage: loadUsage ?? (async () => usage),
    executor: executor ?? (async input => { calls.push(input); return { ok: true }; }),
    authorizeMandateAction,
    clock
  });
  return { gate, calls };
}
function validRequest(action = { taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'repo.inspect' }) {
  return { taskId: 'drt_task_123456', agentId: 'dra_agent_123456', action };
}

test('executes an allowlisted action only after trusted manifest, agent and usage checks', async () => {
  const f = fixture();
  const result = await f.gate.execute(validRequest());
  assert.deepEqual(result, { status: 'executed', result: { ok: true } });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].action.tool, 'repo.inspect');
});

test('does not execute actions that require approval', async () => {
  const f = fixture();
  const result = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456', operation: 'spend', amountMinor: 100, currency: 'USD'
  }));
  assert.equal(result.status, 'pending_approval');
  assert.equal(f.calls.length, 0);
});

test('executes a spend only after a trusted mandate callback returns a reservation', async () => {
  const authorizations = [];
  const f = fixture({
    authorizeMandateAction: async input => {
      authorizations.push(input);
      return { status: 'reserved', reservationId: 'dmr_reservation_0001' };
    }
  });
  const result = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456',
    operation: 'spend',
    amountMinor: 125,
    currency: 'USD',
    actionId: 'spend-action-0001'
  }));
  assert.deepEqual(result, {
    status: 'executed',
    result: { ok: true },
    mandateReservationId: 'dmr_reservation_0001'
  });
  assert.equal(authorizations.length, 1);
  assert.equal(authorizations[0].contractId, 'drc_contract_123456');
  assert.equal(authorizations[0].action.amountMinor, 125);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].mandateReservationId, 'dmr_reservation_0001');
});

test('keeps spend pending when no stable action ID or mandate callback exists', async () => {
  let calls = 0;
  const f = fixture({
    authorizeMandateAction: async () => {
      calls++;
      return { status: 'reserved', reservationId: 'dmr_reservation_0001' };
    }
  });
  const missingId = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456',
    operation: 'spend',
    amountMinor: 125,
    currency: 'USD'
  }));
  assert.deepEqual(missingId, { status: 'pending_approval', reason: 'mandate_action_id_required' });
  assert.equal(calls, 0);
  assert.equal(f.calls.length, 0);

  const noCallback = fixture();
  const result = await noCallback.gate.execute(validRequest({
    taskId: 'drt_task_123456',
    operation: 'spend',
    amountMinor: 125,
    currency: 'USD',
    actionId: 'spend-action-0002'
  }));
  assert.equal(result.status, 'pending_approval');
  assert.equal(noCallback.calls.length, 0);
});

test('fails closed on rejected, malformed or unavailable mandate authorization', async () => {
  const callbacks = [
    async () => ({ status: 'denied', reservationId: 'dmr_reservation_0001' }),
    async () => ({ status: 'reserved', reservationId: 'not valid' }),
    async () => { throw new Error('mandate store unavailable'); },
    async () => ({ status: 'reserved', reservationId: 'dmr_reservation_0001', extra: true }),
    async () => new Proxy({}, { getPrototypeOf() { throw new Error('hostile proxy'); } })
  ];
  for (const authorizeMandateAction of callbacks) {
    const f = fixture({ authorizeMandateAction });
    const result = await f.gate.execute(validRequest({
      taskId: 'drt_task_123456',
      operation: 'spend',
      amountMinor: 125,
      currency: 'USD',
      actionId: 'spend-action-0003'
    }));
    assert.equal(result.status, 'denied');
    assert.equal(f.calls.length, 0);
  }
});

test('retains a mandate reservation when execution outcome is unknown', async () => {
  const f = fixture({
    authorizeMandateAction: async () => ({ status: 'reserved', reservationId: 'dmr_reservation_0002' }),
    executor: async () => { throw new Error('worker disconnected after side effect'); }
  });
  const result = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456',
    operation: 'spend',
    amountMinor: 125,
    currency: 'USD',
    actionId: 'spend-action-0004'
  }));
  assert.deepEqual(result, {
    status: 'execution_failed',
    reason: 'executor_failed',
    outcome: 'unknown',
    mandateReservationId: 'dmr_reservation_0002'
  });
});

test('fails closed when manifest is absent or the agent is not authorized', async () => {
  const missing = new TaskExecutionGate({
    loadManifest: async () => null, authorizeAgent: async () => true,
    loadUsage: async () => ({ spentMinor: 0, delegationDepth: 0 }),
    executor: async () => assert.fail('must not execute'), clock: () => now
  });
  assert.equal((await missing.execute(validRequest({
    taskId: 'drt_task_123456', operation: 'read_resource', resourceId: 'repo:main'
  }))).reason, 'trusted_manifest_not_found');

  const denied = fixture({ authorized: false });
  assert.equal((await denied.gate.execute(validRequest({
    taskId: 'drt_task_123456', operation: 'read_resource', resourceId: 'repo:main'
  }))).reason, 'agent_not_authorized_for_task');
  assert.equal(denied.calls.length, 0);
});

test('fails closed when trusted budget/delegation context is unavailable', async () => {
  const f = fixture({ usage: { spentMinor: '0', delegationDepth: 0 } });
  const result = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456', operation: 'read_resource', resourceId: 'repo:main'
  }));
  assert.equal(result.reason, 'trusted_usage_context_unavailable');
  assert.equal(f.calls.length, 0);
});

test('rejects unknown fields and cross-task actions before loading or executing tools', async () => {
  const f = fixture();
  const bad = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'repo.inspect',
    allowedTools: ['shell.exec'], overridePolicy: true
  }));
  assert.equal(bad.reason, 'invalid_or_mismatched_request');
  const mismatch = await f.gate.execute(validRequest({
    taskId: 'drt_other_task', operation: 'read_resource', resourceId: 'repo:main'
  }));
  assert.equal(mismatch.reason, 'invalid_or_mismatched_request');
  assert.equal(f.calls.length, 0);
});

test('denies actions outside the manifest and never treats approval as execution', async () => {
  const f = fixture();
  const result = await f.gate.execute(validRequest({
    taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'shell.exec'
  }));
  assert.equal(result.status, 'denied');
  assert.equal(f.calls.length, 0);
});

test('rejects malformed operation values before trusted callbacks run', async () => {
  let loads = 0;
  const f = fixture({ loadManifest: async () => { loads++; return makeManifest(); } });
  for (const action of [
    { taskId: 'drt_task_123456', operation: 'spend', amountMinor: '100', currency: 'USD' },
    { taskId: 'drt_task_123456', operation: 'spend', amountMinor: Number.MAX_SAFE_INTEGER + 1, currency: 'USD' },
    { taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'Shell.Exec' },
    { taskId: 'drt_task_123456', operation: 'network_request', host: '127.0.0.1' },
    { taskId: 'drt_task_123456', operation: 'delegate', targetAgentId: 'dra_agent_allowed', childBudgetMinor: 0 }
  ]) {
    assert.equal((await f.gate.execute(validRequest(action))).reason, 'invalid_or_mismatched_request');
  }
  assert.equal(loads, 0);
  assert.equal(f.calls.length, 0);
});

test('rejects accessors, symbol keys and inherited action properties without invoking getters', async () => {
  const f = fixture();
  let getterCalls = 0;
  const accessor = { taskId: 'drt_task_123456', operation: 'invoke_tool' };
  Object.defineProperty(accessor, 'tool', { enumerable: true, get() { getterCalls++; return 'repo.inspect'; } });
  const symbolAction = { taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'repo.inspect' };
  symbolAction[Symbol('extra')] = true;
  const inherited = Object.assign(Object.create({ overridePolicy: true }), {
    taskId: 'drt_task_123456', operation: 'invoke_tool', tool: 'repo.inspect'
  });
  for (const action of [accessor, symbolAction, inherited]) {
    assert.equal((await f.gate.execute(validRequest(action))).reason, 'invalid_or_mismatched_request');
  }
  assert.equal(getterCalls, 0);
  assert.equal(f.calls.length, 0);
});

test('rejects non-string identifiers without coercing attacker-controlled values', async () => {
  const f = fixture();
  let coercions = 0;
  const hostileIdentifier = { toString() { coercions++; return 'drt_task_123456'; } };
  const invalidRequests = [
    { ...validRequest(), taskId: hostileIdentifier },
    { ...validRequest(), agentId: hostileIdentifier },
    { ...validRequest(), agentId: Symbol('agent-id') },
    validRequest({ taskId: hostileIdentifier, operation: 'invoke_tool', tool: 'repo.inspect' })
  ];
  for (const request of invalidRequests) {
    assert.deepEqual(await f.gate.execute(request), {
      status: 'denied', reason: 'invalid_or_mismatched_request'
    });
  }
  assert.equal(coercions, 0);
  assert.equal(f.calls.length, 0);
});

test('fails closed when any trusted context callback or clock throws', async () => {
  const factories = [
    () => fixture({ loadManifest: async () => { throw new Error('db unavailable'); } }),
    () => fixture({ authorizeAgent: async () => { throw new Error('auth unavailable'); } }),
    () => fixture({ loadUsage: async () => { throw new Error('ledger unavailable'); } }),
    () => fixture({ clock: () => { throw new Error('clock unavailable'); } })
  ];
  for (const create of factories) {
    const f = create();
    const result = await f.gate.execute(validRequest());
    assert.deepEqual(result, { status: 'denied', reason: 'trusted_context_unavailable' });
    assert.equal(f.calls.length, 0);
  }
});

test('fails closed when persisted capability policy evaluation throws', async () => {
  const manifest = makeManifest();
  Object.defineProperty(manifest, 'allowedOperations', {
    enumerable: true,
    get() { throw new Error('corrupt persisted policy'); }
  });
  const f = fixture({ manifest });
  const result = await f.gate.execute(validRequest());
  assert.deepEqual(result, { status: 'denied', reason: 'capability_evaluation_failed' });
  assert.equal(f.calls.length, 0);
});

test('reports executor failure as an unknown outcome and does not retry it', async () => {
  let executions = 0;
  const f = fixture({
    executor: async () => { executions++; throw new Error('remote worker disconnected'); }
  });
  const result = await f.gate.execute(validRequest());
  assert.deepEqual(result, {
    status: 'execution_failed', reason: 'executor_failed', outcome: 'unknown'
  });
  assert.equal(executions, 1);
});
