// DARK RITUAL TEST MODULE: Authorization regression tests for customer, provider and unrelated-principal event visibility.
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPrincipalHistory, filterTenantHistory } from '../src/core/authorized-history.js';

const events = [
  { id: '1', actor: { id: 'customer-a' }, type: 'task.created', payload: {
    task: { id: 'task-a', customerPrincipalId: 'customer-a' }
  }},
  { id: '2', actor: { id: 'provider-a' }, type: 'offer.submitted', payload: {
    offer: { id: 'offer-a', taskId: 'task-a', providerPrincipalId: 'provider-a' }
  }},
  { id: '3', actor: { id: 'customer-a' }, type: 'task.contract_formed', payload: {
    taskId: 'task-a', contract: {
      id: 'contract-a', taskId: 'task-a',
      customerPrincipalId: 'customer-a', providerPrincipalId: 'provider-a'
    }
  }},
  { id: '4', actor: { id: 'provider-a' }, type: 'task.delivery_submitted', payload: {
    taskId: 'task-a', delivery: { id: 'delivery-a', taskId: 'task-a' }
  }},
  { id: '8', actor: { id: 'provider-b' }, type: 'offer.submitted', payload: {
    offer: { id: 'offer-b', taskId: 'task-a', providerPrincipalId: 'provider-b' }
  }},
  { id: '5', actor: { id: 'customer-b' }, type: 'task.created', payload: {
    task: { id: 'task-b', customerPrincipalId: 'customer-b' }
  }},
  { id: '6', actor: { id: 'provider-a' }, type: 'agent.registered', payload: {
    agent: { id: 'agent-a', operatorPrincipalId: 'provider-a' }
  }},
  { id: '7', actor: { id: 'neutral-resolver' }, type: 'task.dispute_resolved', payload: {
    contractId: 'contract-a', taskId: 'task-a'
  }}
];

test('customer and contracted provider see only their own task history plus their own actions', () => {
  assert.deepEqual(
    filterPrincipalHistory(events, 'customer-a').map(event => event.id),
    ['1', '2', '3', '4', '8', '7']
  );
  assert.deepEqual(
    filterPrincipalHistory(events, 'provider-a').map(event => event.id),
    ['1', '2', '3', '4', '6', '7']
  );
});

test('unrelated principals cannot inspect other users task history', () => {
  assert.deepEqual(
    filterPrincipalHistory(events, 'customer-b').map(event => event.id),
    ['5']
  );
  assert.deepEqual(
    filterPrincipalHistory(events, 'intruder').map(event => event.id),
    []
  );
});

test('rejects invalid history scope', () => {
  assert.throws(() => filterPrincipalHistory([], 'x'), /invalid_history_scope/);
});


test('tenant history follows contract parties without leaking unrelated same-principal activity', () => {
  const customerTenant = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const providerTenant = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const unrelatedTenant = 'ten_cccccccccccccccccccccccccccccccc';
  const tenantEvents = [
    { id: 't1', type: 'task.created', payload: { task: {
      id: 'task-tenant-a', customerTenantId: customerTenant
    }}},
    { id: 't2', type: 'offer.submitted', payload: { offer: {
      id: 'offer-provider-a', taskId: 'task-tenant-a', providerTenantId: providerTenant
    }}},
    { id: 't3', type: 'offer.submitted', payload: { offer: {
      id: 'offer-provider-b', taskId: 'task-tenant-a', providerTenantId: unrelatedTenant
    }}},
    { id: 't4', type: 'task.contract_formed', payload: { taskId: 'task-tenant-a', contract: {
      id: 'contract-tenant-a', taskId: 'task-tenant-a',
      customerTenantId: customerTenant, providerTenantId: providerTenant
    }}},
    { id: 't5', type: 'task.delivery_submitted', payload: {
      taskId: 'task-tenant-a', contractId: 'contract-tenant-a',
      delivery: { id: 'delivery-tenant-a', taskId: 'task-tenant-a', providerTenantId: providerTenant }
    }},
    { id: 't6', type: 'escrow.settled', payload: {
      contractId: 'contract-tenant-a',
      transaction: { contractId: 'contract-tenant-a', participantTenantIds: [customerTenant, providerTenant] }
    }},
    { id: 't7', type: 'task.created', payload: { task: {
      id: 'task-unrelated', customerTenantId: unrelatedTenant
    }}},
    { id: 't8', type: 'agent.registered', payload: { agent: {
      id: 'agent-unrelated', tenantId: unrelatedTenant
    }}}
  ];

  assert.deepEqual(
    filterTenantHistory(tenantEvents, customerTenant).map(event => event.id),
    ['t1', 't2', 't3', 't4', 't5', 't6']
  );
  assert.deepEqual(
    filterTenantHistory(tenantEvents, providerTenant).map(event => event.id),
    ['t2', 't4', 't5', 't6']
  );
  assert.deepEqual(
    filterTenantHistory(tenantEvents, unrelatedTenant).map(event => event.id),
    ['t3', 't6', 't7', 't8']
  );
});

test('tenant history rejects malformed tenant scope', () => {
  assert.throws(() => filterTenantHistory([], 'not-a-tenant'), /invalid_history_scope/);
});
