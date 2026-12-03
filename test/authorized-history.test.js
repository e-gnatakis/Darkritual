// DARK RITUAL TEST MODULE: Authorization regression tests for customer, provider and unrelated-principal event visibility.
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPrincipalHistory } from '../src/core/authorized-history.js';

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
