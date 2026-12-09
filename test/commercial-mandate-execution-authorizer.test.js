// DARK RITUAL TEST MODULE: trusted bridge from execution spend decisions to commercial mandates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommercialMandateExecutionAuthorizer } from '../src/core/commercial-mandates.js';

test('resolves trusted mandate context and reserves the exact task-contract spend', async () => {
  const calls = [];
  const authorizer = createCommercialMandateExecutionAuthorizer({
    commercialMandates: {
      authorizeAndReserve: async (...args) => {
        calls.push(args);
        return { status: 'reserved', id: 'dmr_reservation_0001' };
      }
    },
    principalContext: { type: 'authenticated-principal', id: 'buyer-principal-001' },
    tenantContext: { tenantId: 'tenant-0001' },
    resolveActionContext: async input => {
      assert.equal(input.taskId, 'drt_task_000001');
      assert.equal(input.agentId, 'dra_agent_000001');
      assert.equal(input.manifestId, 'drcap_manifest_001');
      assert.equal(input.contractId, 'drc_contract_0001');
      return {
        mandateId: 'drm_mandate_0001',
        counterpartyId: 'dra_provider_0001',
        operationClass: 'research'
      };
    }
  });

  const result = await authorizer({
    taskId: 'drt_task_000001',
    agentId: 'dra_agent_000001',
    manifestId: 'drcap_manifest_001',
    contractId: 'drc_contract_0001',
    action: {
      taskId: 'drt_task_000001',
      operation: 'spend',
      actionId: 'spend-action-0001',
      amountMinor: 125,
      currency: 'USD'
    }
  });

  assert.deepEqual(result, {
    status: 'reserved',
    reservationId: 'dmr_reservation_0001'
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][2], {
    mandateId: 'drm_mandate_0001',
    actionId: 'spend-action-0001',
    taskId: 'drt_task_000001',
    contractId: 'drc_contract_0001',
    agentId: 'dra_agent_000001',
    counterpartyId: 'dra_provider_0001',
    operationClass: 'research',
    amountMinor: 125,
    currency: 'USD'
  });
});

test('rejects malformed or unexpected resolver output without reserving', async () => {
  let calls = 0;
  const base = {
    commercialMandates: {
      authorizeAndReserve: async () => {
        calls++;
        return { status: 'reserved', id: 'dmr_reservation_0001' };
      }
    },
    principalContext: { type: 'authenticated-principal', id: 'buyer-principal-001' },
    tenantContext: { tenantId: 'tenant-0001' }
  };
  const action = {
    taskId: 'drt_task_000001',
    operation: 'spend',
    actionId: 'spend-action-0001',
    amountMinor: 125,
    currency: 'USD'
  };
  const request = {
    taskId: 'drt_task_000001',
    agentId: 'dra_agent_000001',
    manifestId: 'drcap_manifest_001',
    contractId: 'drc_contract_0001',
    action
  };
  for (const resolveActionContext of [
    async () => ({ mandateId: 'drm_mandate_0001', counterpartyId: 'dra_provider_0001' }),
    async () => ({ mandateId: 'drm_mandate_0001', counterpartyId: 'dra_provider_0001', operationClass: 'Research' }),
    async () => ({ mandateId: 'drm_mandate_0001', counterpartyId: 'dra_provider_0001', operationClass: 'research', extra: true }),
    async () => {
      const hostile = { mandateId: 'drm_mandate_0001', counterpartyId: 'dra_provider_0001', operationClass: 'research' };
      Object.defineProperty(hostile, 'extra', { enumerable: true, get() { throw new Error('must not execute'); } });
      return hostile;
    }
  ]) {
    const authorizer = createCommercialMandateExecutionAuthorizer({
      ...base,
      resolveActionContext
    });
    await assert.rejects(authorizer(request));
  }
  assert.equal(calls, 0);
});

test('does not turn a failed mandate reservation into an authorization', async () => {
  const authorizer = createCommercialMandateExecutionAuthorizer({
    commercialMandates: {
      authorizeAndReserve: async () => { throw new Error('mandate revoked'); }
    },
    principalContext: { type: 'authenticated-principal', id: 'buyer-principal-001' },
    tenantContext: { tenantId: 'tenant-0001' },
    resolveActionContext: async () => ({
      mandateId: 'drm_mandate_0001',
      counterpartyId: 'dra_provider_0001',
      operationClass: 'research'
    })
  });
  await assert.rejects(authorizer({
    taskId: 'drt_task_000001',
    agentId: 'dra_agent_000001',
    manifestId: 'drcap_manifest_001',
    contractId: 'drc_contract_0001',
    action: {
      taskId: 'drt_task_000001',
      operation: 'spend',
      actionId: 'spend-action-0001',
      amountMinor: 125,
      currency: 'USD'
    }
  }), /mandate revoked/);
});
