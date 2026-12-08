// DARK RITUAL TEST MODULE: Work Passport v2 keeps Ritual evidence claims separate and unverified by default.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkPassport } from '../src/core/work-passport.js';
import {
  createRitualExecutionEvidence,
  createRitualWorkPassportV2,
  verifyRitualExecutionEvidence,
  verifyRitualWorkPassportV2
} from '../src/core/ritual-work-passport.js';

const commercialPassport = createWorkPassport({
  taskView: {
    id: 'task-12345678',
    createdAt: '2026-12-08T00:00:00.000Z',
    expiresAt: '2026-12-09T00:00:00.000Z',
    contract: {
      id: 'contract-12345678',
      taskId: 'task-12345678',
      customerPrincipalId: 'buyer-private',
      providerPrincipalId: 'seller-private',
      providerAgentId: 'agent-12345678',
      acceptedAt: '2026-12-08T00:01:00.000Z',
      terms: {
        title: 'Private task',
        description: 'Confidential task scope.',
        capability: 'research',
        acceptanceCriteria: ['Deliver a report'],
        deliverables: ['Report'],
        priceMinor: 1000,
        currency: 'USD'
      }
    }
  },
  deliveryView: {
    id: 'task-12345678',
    status: 'accepted',
    delivery: {
      id: 'delivery-12345678',
      status: 'accepted',
      revision: 1,
      summary: 'Confidential report contents.',
      evidenceRefs: ['private://customer/report'],
      submittedAt: '2026-12-08T01:00:00.000Z',
      acceptedAt: '2026-12-08T02:00:00.000Z'
    }
  },
  events: [
    { id: 'event-1', type: 'task.created', at: '2026-12-08T00:00:00.000Z', actor: { id: 'buyer-private' }, payload: { taskId: 'task-12345678' } }
  ],
  generatedAt: '2026-12-08T03:00:00.000Z'
});

function evidence(overrides = {}) {
  return createRitualExecutionEvidence({
    commercialContractId: 'contract-12345678',
    commercialTaskId: 'task-12345678',
    network: 'ritual-mainnet',
    chainId: 784,
    ritualJobId: 'job-42',
    executionModel: 'two_phase_async',
    transactionHash: '0x' + 'a'.repeat(64),
    contractAddress: '0x' + 'b'.repeat(40),
    contractVersion: 'deployment-manifest-v1',
    executorIdentityRef: 'executor-registry-entry-17',
    attestationRef: 'attestation://evidence/17',
    precompileCalls: ['0x080C'],
    inputHash: 'c'.repeat(64),
    outputHash: 'd'.repeat(64),
    submittedAt: '2026-12-08T00:10:00.000Z',
    executionStartedAt: '2026-12-08T00:11:00.000Z',
    executionCompletedAt: '2026-12-08T00:12:00.000Z',
    logRefs: ['tx:log:1'],
    receiptRef: 'tx:receipt',
    deliveryRef: 'delivery-12345678',
    settlementRef: null,
    acceptanceDecision: 'accepted',
    disputeStatus: 'none',
    generatedAt: '2026-12-08T03:01:00.000Z',
    ...overrides
  });
}

test('creates a structured evidence record with independent verification dimensions', () => {
  const record = evidence();
  assert.equal(record.schema, 'dark-ritual.ritual-execution-evidence.v1');
  assert.equal(record.protocol.chainId, 784);
  assert.equal(record.protocol.transactionHash, '0x' + 'a'.repeat(64));
  assert.equal(record.protocol.inputHash, 'c'.repeat(64));
  assert.equal(record.commercialOutcome.acceptanceDecision, 'accepted');
  assert.equal(record.verification.dataIntegrity.status, 'not_verified');
  assert.equal(record.verification.transactionInclusion.status, 'not_verified');
  assert.equal(record.verification.executionProvenance.status, 'not_verified');
  assert.equal(record.verification.executorIdentity.status, 'not_verified');
  assert.equal(record.verification.teeAttestation.status, 'not_verified');
  assert.equal(record.verification.computationalVerification.status, 'not_verified');
  assert.equal(record.verification.commercialAcceptance.status, 'not_verified');
  assert.equal(record.verification.paymentSettlement.status, 'not_verified');
  assert.equal(record.verification.outputCorrectness.status, 'not_verified');
  assert.equal(verifyRitualExecutionEvidence(record), true);
});

test('combines the existing private commercial passport without rewriting its history', () => {
  const record = createRitualWorkPassportV2({
    commercialPassport,
    ritualEvidence: evidence()
  });
  assert.equal(record.schema, 'dark-ritual.work-passport.v2');
  assert.equal(record.commercialPassport.schema, 'dark-ritual.work-passport.v1');
  assert.equal(record.verificationSummary.teeAttestation, 'not_verified');
  assert.equal(record.verificationSummary.paymentSettlement, 'not_verified');
  assert.equal(verifyRitualWorkPassportV2(record), true);

  const tampered = structuredClone(record);
  tampered.ritualExecutionEvidence.commercialOutcome.acceptanceDecision = 'rejected';
  assert.equal(verifyRitualWorkPassportV2(tampered), false);
});

test('does not disclose private inputs, outputs, customer content or credentials', () => {
  const record = evidence({
    privatePrompt: 'SHOULD_NOT_APPEAR',
    customerDataset: 'SHOULD_NOT_APPEAR',
    apiCredential: 'SHOULD_NOT_APPEAR',
    privateMemory: 'SHOULD_NOT_APPEAR'
  });
  const serialized = JSON.stringify(record);
  for (const secret of ['SHOULD_NOT_APPEAR', 'Confidential', 'private://customer']) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(record.visibility, 'private-to-task-parties');
});

test('rejects malformed network, hashes, addresses, execution models and outcomes', () => {
  for (const overrides of [
    { network: 'Ritual Mainnet' },
    { chainId: 0 },\n    { chainId: 1 },
    { inputHash: 'not-a-hash' },
    { outputHash: '0x1234' },
    { transactionHash: '0x1234' },
    { contractAddress: 'not-an-address' },
    { executionModel: 'unknown' },
    { acceptanceDecision: 'paid' },
    { disputeStatus: 'ignored' },\n    { acceptanceDecision: 'accepted', deliveryRef: null },\n    { executionStartedAt: '2026-12-08T00:09:00.000Z' },
    { generatedAt: 'not-a-date' }
  ]) {
    assert.throws(() => evidence(overrides));
  }
});

test('rejects a v2 passport when either linked evidence record is invalid', () => {
  assert.throws(() => createRitualWorkPassportV2({
    commercialPassport: { ...commercialPassport, integrity: { algorithm: 'SHA-256', digest: '0'.repeat(64) } },
    ritualEvidence: evidence()
  }), /valid_commercial_work_passport_required/);
  assert.throws(() => createRitualWorkPassportV2({
    commercialPassport,
    ritualEvidence: { schema: 'dark-ritual.ritual-execution-evidence.v1' }
  }), /valid_ritual_execution_evidence_required/);
});
