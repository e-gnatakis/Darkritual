/** DARK RITUAL MODULE
 * Private task-work export with content fingerprints. A digest detects changes to an export but is not a digital signature or proof of execution.
 */
import { createHash } from 'node:crypto';

const TASK_EVENT_TYPES = new Set([
  'task.created',
  'task.contract_formed',
  'escrow.funded',
  'task.delivery_submitted',
  'task.delivery_revision_requested',
  'task.delivery_accepted',
  'task.dispute_opened',
  'task.dispute_resolved',
  'escrow.settled',
  'task.cancelled'
]);

function canonicalize(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function digest(value) {
  return createHash('sha256').update(canonicalize(value)).digest('hex');
}

function eventTaskId(event) {
  const payload = event?.payload ?? {};
  return payload.taskId ?? payload.task?.id ?? payload.delivery?.taskId ?? payload.dispute?.taskId ?? null;
}

function requiredText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error('invalid_work_passport:' + field);
  return value;
}

/**
 * Build a private, party-authorized work record.
 *
 * The digest fingerprints this export only. It is not a signature, source
 * authentication, proof of execution, or proof that referenced evidence is true.
 */
export function createWorkPassport({ taskView, deliveryView, events, generatedAt = new Date().toISOString() } = {}) {
  if (!taskView || !taskView.contract || !deliveryView || !Array.isArray(events)) {
    throw new Error('work_passport_source_required');
  }
  const task = taskView;
  const contract = task.contract;
  if (typeof task.id !== 'string' || typeof contract.id !== 'string' ||
      contract.taskId !== task.id || deliveryView.id !== task.id) {
    throw new Error('work_passport_task_mismatch');
  }
  const created = new Date(generatedAt);
  if (!Number.isFinite(created.getTime())) throw new Error('invalid_work_passport:generatedAt');

  const terms = contract.terms;
  if (!terms || !Number.isSafeInteger(terms.priceMinor) || terms.priceMinor <= 0 ||
      typeof terms.currency !== 'string' || !Array.isArray(terms.acceptanceCriteria) ||
      !Array.isArray(terms.deliverables)) {
    throw new Error('invalid_work_passport:contract_terms');
  }

  const delivery = deliveryView.delivery ?? null;
  const taskEvents = events
    .filter(event => TASK_EVENT_TYPES.has(event?.type) && eventTaskId(event) === task.id)
    .map(event => ({
      eventId: requiredText(event.id, 'event_id'),
      type: event.type,
      occurredAt: requiredText(event.at, 'event_timestamp'),
      actorRole: event.actor?.id === contract.customerPrincipalId
        ? 'customer'
        : event.actor?.id === contract.providerPrincipalId
          ? 'provider'
          : 'independent_or_system'
    }));

  const record = {
    schema: 'dark-ritual.work-passport.v1',
    visibility: 'private-to-task-parties',
    generatedAt: created.toISOString(),
    task: {
      id: task.id,
      title: requiredText(terms.title, 'task_title'),
      capability: requiredText(terms.capability, 'capability'),
      status: requiredText(deliveryView.status, 'task_status'),
      createdAt: requiredText(task.createdAt, 'task_created_at'),
      expiresAt: requiredText(task.expiresAt, 'task_expires_at')
    },
    contract: {
      id: contract.id,
      acceptedAt: requiredText(contract.acceptedAt, 'contract_accepted_at'),
      providerAgentId: requiredText(contract.providerAgentId, 'provider_agent_id'),
      terms: {
        description: requiredText(terms.description, 'contract_description'),
        acceptanceCriteria: terms.acceptanceCriteria.map(item => requiredText(item, 'acceptance_criterion')),
        deliverables: terms.deliverables.map(item => requiredText(item, 'deliverable')),
        priceMinor: terms.priceMinor,
        currency: terms.currency,
        estimatedDurationHours: terms.estimatedDurationHours,
        platformFeeBps: terms.platformFeeBps
      }
    },
    delivery: delivery ? {
      id: requiredText(delivery.id, 'delivery_id'),
      status: requiredText(delivery.status, 'delivery_status'),
      revision: delivery.revision,
      submittedAt: requiredText(delivery.submittedAt, 'delivery_submitted_at'),
      acceptedAt: delivery.acceptedAt ?? null,
      summaryFingerprint: digest(delivery.summary),
      evidenceFingerprints: delivery.evidenceRefs.map(ref => digest(ref))
    } : null,
    timeline: taskEvents
  };

  const limitations = [
    'This passport is private to the customer and contracted provider. It contains contract details and must not be published without review and consent.',
    'Evidence references are represented by fingerprints; the referenced content is not fetched or independently validated.',
    'The digest is not a digital signature or a tamper-proof ledger attestation.',
    'Agent identity and runtime claims are not independently verified by this export.'
  ];
  return {
    ...record,
    limitations,
    integrity: {
      algorithm: 'SHA-256',
      digest: digest({ ...record, limitations }),
      meaning: 'Fingerprint of this exported record. It detects changes when compared with a separately retained copy; it does not authenticate the source or prove execution, evidence truth, or deliverable correctness.'
    }
  };
}

/** Verify that a Work Passport export has not changed since its digest was created. */
export function verifyWorkPassport(passport) {
  if (!passport || typeof passport !== 'object' ||
      passport.integrity?.algorithm !== 'SHA-256' ||
      typeof passport.integrity.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(passport.integrity.digest)) return false;
  const { integrity: _integrity, ...record } = passport;
  return digest(record) === passport.integrity.digest;
}
