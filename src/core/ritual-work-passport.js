/**
 * DARK RITUAL MODULE
 * Privacy-minimizing Ritual execution evidence for Work Passport v2.
 *
 * This module records references and claims without upgrading observations into
 * verification. All verification dimensions begin unverified; a digest proves
 * only export integrity. It deliberately accepts hashes/references, never raw
 * prompts, datasets, credentials, memory, or work-product bytes.
 */
import { createHash } from 'node:crypto';
import { verifyWorkPassport } from './work-passport.js';

const HASH = /^(?:0x)?[a-fA-F0-9]{64}$/;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const TX_HASH = /^0x[a-fA-F0-9]{64}$/;
const EXECUTION_MODELS = new Set(['synchronous', 'short_async', 'two_phase_async']);
const ACCEPTANCE = new Set(['pending', 'accepted', 'rejected', 'revision_requested']);
const DISPUTES = new Set(['none', 'open', 'resolved', 'unknown']);
const VERIFICATION_DIMENSIONS = Object.freeze([
  'dataIntegrity',
  'transactionInclusion',
  'executionProvenance',
  'executorIdentity',
  'teeAttestation',
  'computationalVerification',
  'commercialAcceptance',
  'paymentSettlement',
  'outputCorrectness'
]);

function canonicalize(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function fingerprint(value) {
  return createHash('sha256').update(canonicalize(value)).digest('hex');
}

function requiredId(value, field) {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 200) {
    throw new TypeError('invalid_ritual_work_evidence:' + field);
  }
  return value;
}

function optionalRef(value, field) {
  if (value === null || value === undefined) return null;
  return requiredId(value, field);
}

function optionalHash(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !HASH.test(value)) {
    throw new TypeError('invalid_ritual_work_evidence:' + field);
  }
  return value.toLowerCase().replace(/^0x/, '');
}

function isoTimestamp(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new TypeError('invalid_ritual_work_evidence:' + field);
  }
  return new Date(value).toISOString();
}

function referenceList(value, field, max = 100) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) {
    throw new TypeError('invalid_ritual_work_evidence:' + field);
  }
  return value.map((item, index) => requiredId(item, field + '_' + index));
}

function verificationRecord() {
  return Object.freeze(Object.fromEntries(
    VERIFICATION_DIMENSIONS.map(dimension => [
      dimension,
      Object.freeze({
        status: 'not_verified',
        reason: 'No independent verifier has established this claim.',
        evidenceRefs: []
      })
    ])
  ));
}

/**
 * Create a structured, privacy-minimizing record of Ritual execution references.
 * This records the caller's supplied observations; it does not authenticate them.
 */
export function createRitualExecutionEvidence({
  commercialContractId,
  commercialTaskId,
  parentTaskId = null,
  childTaskIds = [],
  network,
  chainId,
  ritualJobId = null,
  executionModel,
  transactionHash = null,
  contractAddress = null,
  contractVersion = null,
  executorIdentityRef = null,
  attestationRef = null,
  precompileCalls = [],
  inputHash = null,
  outputHash = null,
  submittedAt = null,
  executionStartedAt = null,
  executionCompletedAt = null,
  logRefs = [],
  receiptRef = null,
  deliveryRef = null,
  settlementRef = null,
  acceptanceDecision = 'pending',
  disputeStatus = 'unknown',
  generatedAt = new Date().toISOString()
} = {}) {
  const generated = isoTimestamp(generatedAt, 'generatedAt');
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new TypeError('invalid_ritual_work_evidence:chainId');
  }
  if (typeof network !== 'string' || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(network)) {
    throw new TypeError('invalid_ritual_work_evidence:network');
  }
  if (network === 'ritual-mainnet' && chainId !== 784) {
    throw new TypeError('invalid_ritual_work_evidence:mainnetChainId');
  }
  if (!EXECUTION_MODELS.has(executionModel)) {
    throw new TypeError('invalid_ritual_work_evidence:executionModel');
  }
  if (!ACCEPTANCE.has(acceptanceDecision)) {
    throw new TypeError('invalid_ritual_work_evidence:acceptanceDecision');
  }
  if (!DISPUTES.has(disputeStatus)) {
    throw new TypeError('invalid_ritual_work_evidence:disputeStatus');
  }
  if (transactionHash !== null && !TX_HASH.test(transactionHash)) {
    throw new TypeError('invalid_ritual_work_evidence:transactionHash');
  }
  if (contractAddress !== null && !ADDRESS.test(contractAddress)) {
    throw new TypeError('invalid_ritual_work_evidence:contractAddress');
  }
  if (acceptanceDecision !== 'pending' && (deliveryRef === null || deliveryRef === undefined)) {
    throw new TypeError('invalid_ritual_work_evidence:deliveryRef_required');
  }
  const submitted = isoTimestamp(submittedAt, 'submittedAt');
  const started = isoTimestamp(executionStartedAt, 'executionStartedAt');
  const completed = isoTimestamp(executionCompletedAt, 'executionCompletedAt');
  if ((submitted && started && Date.parse(started) < Date.parse(submitted)) ||
      (started && completed && Date.parse(completed) < Date.parse(started)) ||
      (submitted && completed && Date.parse(completed) < Date.parse(submitted))) {
    throw new TypeError('invalid_ritual_work_evidence:executionTimestampOrder');
  }

  const record = {
    schema: 'dark-ritual.ritual-execution-evidence.v1',
    visibility: 'private-to-task-parties',
    generatedAt: generated,
    commercial: {
      contractId: requiredId(commercialContractId, 'commercialContractId'),
      taskId: requiredId(commercialTaskId, 'commercialTaskId'),
      parentTaskId: optionalRef(parentTaskId, 'parentTaskId'),
      childTaskIds: referenceList(childTaskIds, 'childTaskIds', 25)
    },
    protocol: {
      network,
      chainId,
      jobId: optionalRef(ritualJobId, 'ritualJobId'),
      executionModel,
      transactionHash: transactionHash?.toLowerCase() ?? null,
      contractAddress: contractAddress?.toLowerCase() ?? null,
      contractVersion: optionalRef(contractVersion, 'contractVersion'),
      executorIdentityRef: optionalRef(executorIdentityRef, 'executorIdentityRef'),
      attestationRef: optionalRef(attestationRef, 'attestationRef'),
      precompileCalls: referenceList(precompileCalls, 'precompileCalls', 20),
      inputHash: optionalHash(inputHash, 'inputHash'),
      outputHash: optionalHash(outputHash, 'outputHash'),
      submittedAt: submitted,
      executionStartedAt: started,
      executionCompletedAt: completed,
      logRefs: referenceList(logRefs, 'logRefs'),
      receiptRef: optionalRef(receiptRef, 'receiptRef')
    },
    commercialOutcome: {
      deliveryRef: optionalRef(deliveryRef, 'deliveryRef'),
      settlementRef: optionalRef(settlementRef, 'settlementRef'),
      acceptanceDecision,
      disputeStatus
    },
    verification: verificationRecord(),
    limitations: [
      'All verification dimensions are unverified until an independent verifier records a result.',
      'A transaction hash or receipt reference alone does not prove execution provenance or output correctness.',
      'Executor identity and TEE attestation are separate claims and are not verified by this record.',
      'Commercial acceptance and payment settlement are separate from protocol execution.',
      'Only hashes and references are stored; referenced private content is not fetched or disclosed.',
      'The integrity digest fingerprints this export only; it is not a signature or proof of truth.'
    ]
  };

  return {
    ...record,
    integrity: {
      algorithm: 'SHA-256',
      digest: fingerprint(record),
      meaning: 'Fingerprint of this structured export only; not authentication, execution proof, or output correctness.'
    }
  };
}

/** Combine a legacy commercial passport with Ritual evidence without rewriting v1 history. */
export function createRitualWorkPassportV2({ commercialPassport, ritualEvidence } = {}) {
  if (!verifyWorkPassport(commercialPassport)) {
    throw new Error('valid_commercial_work_passport_required');
  }
  if (!ritualEvidence || ritualEvidence.schema !== 'dark-ritual.ritual-execution-evidence.v1' ||
      !verifyRitualExecutionEvidence(ritualEvidence)) {
    throw new Error('valid_ritual_execution_evidence_required');
  }
  const record = {
    schema: 'dark-ritual.work-passport.v2',
    visibility: 'private-to-task-parties',
    commercialPassport,
    ritualExecutionEvidence: ritualEvidence,
    verificationSummary: Object.freeze(Object.fromEntries(
      Object.entries(ritualEvidence.verification).map(([key, value]) => [key, value.status])
    )),
    limitations: [
      'The commercial Work Passport v1 remains a private commercial-history export.',
      'Ritual execution evidence is linked by reference and is not promoted to verified status.',
      'Verification dimensions remain independent; there is no aggregate verified badge.',
      'This package does not prove output correctness, commercial acceptance, or payment settlement.'
    ]
  };
  return {
    ...record,
    integrity: {
      algorithm: 'SHA-256',
      digest: fingerprint(record),
      meaning: 'Fingerprint of this combined export only; not a signature or proof of truth.'
    }
  };
}

export function verifyRitualExecutionEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object' ||
      evidence.schema !== 'dark-ritual.ritual-execution-evidence.v1' ||
      evidence.integrity?.algorithm !== 'SHA-256' ||
      typeof evidence.integrity.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(evidence.integrity.digest)) return false;
  const { integrity: _integrity, ...record } = evidence;
  return fingerprint(record) === evidence.integrity.digest;
}

export function verifyRitualWorkPassportV2(passport) {
  if (!passport || typeof passport !== 'object' ||
      passport.schema !== 'dark-ritual.work-passport.v2' ||
      passport.integrity?.algorithm !== 'SHA-256' ||
      typeof passport.integrity.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(passport.integrity.digest) ||
      !verifyWorkPassport(passport.commercialPassport) ||
      !verifyRitualExecutionEvidence(passport.ritualExecutionEvidence)) return false;
  const { integrity: _integrity, ...record } = passport;
  return fingerprint(record) === passport.integrity.digest;
}
