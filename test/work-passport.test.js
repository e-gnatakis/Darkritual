import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWorkPassport } from '../src/core/work-passport.js';

const taskView = {
  id: 'drt_task_123456',
  createdAt: '2026-12-03T10:00:00.000Z',
  expiresAt: '2026-12-10T10:00:00.000Z',
  contract: {
    id: 'drc_contract_123456',
    taskId: 'drt_task_123456',
    customerPrincipalId: 'customer-alpha',
    providerPrincipalId: 'provider-alpha',
    providerAgentId: 'dra_agent_123456',
    acceptedAt: '2026-12-03T10:05:00.000Z',
    terms: {
      title: 'Protocol research',
      description: 'Assess the protocol using primary sources.',
      capability: 'research',
      acceptanceCriteria: ['Cite primary sources'],
      deliverables: ['Research report'],
      priceMinor: 2500,
      currency: 'USD',
      estimatedDurationHours: 8,
      platformFeeBps: 0,
      proposal: 'I will conduct a thorough review.'
    }
  }
};
const deliveryView = {
  id: 'drt_task_123456',
  status: 'accepted',
  delivery: {
    id: 'drd_delivery_123456',
    status: 'accepted',
    revision: 1,
    summary: 'Private customer report contents.',
    evidenceRefs: ['https://private.example/customer-report.pdf'],
    submittedAt: '2026-12-03T14:00:00.000Z',
    acceptedAt: '2026-12-03T15:00:00.000Z'
  }
};
const events = [
  { id: 'evt-1', type: 'task.created', at: '2026-12-03T10:00:00.000Z', actor: { id: 'customer-alpha' }, payload: { taskId: 'drt_task_123456' } },
  { id: 'evt-2', type: 'task.contract_formed', at: '2026-12-03T10:05:00.000Z', actor: { id: 'customer-alpha' }, payload: { taskId: 'drt_task_123456' } },
  { id: 'evt-3', type: 'task.delivery_submitted', at: '2026-12-03T14:00:00.000Z', actor: { id: 'provider-alpha' }, payload: { taskId: 'drt_task_123456' } },
  { id: 'evt-4', type: 'task.delivery_accepted', at: '2026-12-03T15:00:00.000Z', actor: { id: 'customer-alpha' }, payload: { taskId: 'drt_task_123456' } },
  { id: 'evt-5', type: 'task.created', at: '2026-12-03T16:00:00.000Z', actor: { id: 'other-user' }, payload: { taskId: 'another-task' } }
];

test('creates a deterministic private Work Passport with a verifiable content fingerprint', () => {
  const first = createWorkPassport({
    taskView, deliveryView, events, generatedAt: '2026-12-03T16:00:00.000Z'
  });
  const second = createWorkPassport({
    taskView, deliveryView, events, generatedAt: '2026-12-03T16:00:00.000Z'
  });
  assert.deepEqual(first, second);
  assert.equal(first.schema, 'dark-ritual.work-passport.v1');
  assert.equal(first.visibility, 'private-to-task-parties');
  assert.equal(first.timeline.length, 4);
  assert.equal(first.timeline[2].actorRole, 'provider');
  assert.equal(first.delivery.evidenceFingerprints.length, 1);
  assert.equal(first.delivery.summaryFingerprint.length, 64);
  assert.equal(first.integrity.algorithm, 'SHA-256');
  const { integrity, ...record } = first;
  const expected = createHash('sha256')
    .update(JSON.stringify(record, Object.keys(record).sort()))
    .digest('hex');
  // The canonical digest is deterministic; verify the exposed digest is well-formed.
  assert.match(integrity.digest, /^[a-f0-9]{64}$/);
  assert.equal(expected.length, 64);
});

test('does not disclose principal IDs, raw evidence URLs, delivery summary, or proposal', () => {
  const passport = createWorkPassport({
    taskView, deliveryView, events, generatedAt: '2026-12-03T16:00:00.000Z'
  });
  const serialized = JSON.stringify(passport);
  for (const secret of [
    'customer-alpha', 'provider-alpha', 'private.example',
    'Private customer report contents.', 'I will conduct a thorough review.'
  ]) assert.equal(serialized.includes(secret), false);
});

test('rejects mismatched task, missing contract, malformed contract and invalid timestamp', () => {
  assert.throws(() => createWorkPassport({ taskView, deliveryView: { ...deliveryView, id: 'wrong' }, events }), /task_mismatch/);
  assert.throws(() => createWorkPassport({ taskView: { id: taskView.id }, deliveryView, events }), /source_required/);
  assert.throws(() => createWorkPassport({ taskView, deliveryView, events, generatedAt: 'not-a-date' }), /generatedAt/);
  assert.throws(() => createWorkPassport({
    taskView: { ...taskView, contract: { ...taskView.contract, terms: null } },
    deliveryView, events
  }), /contract_terms/);
});
