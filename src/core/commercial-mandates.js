/**
 * DARK RITUAL MODULE
 * Event-sourced commercial mandates and atomic budget reservations.
 *
 * This is a commercial authorization ledger only. It does not grant wallet
 * permissions, sign transactions, hold assets, or prove that execution is safe.
 * The external execution boundary must re-check authorization immediately before
 * every side effect; this module only provides the durable policy decision and
 * reservation primitive.
 */
import { randomUUID } from 'node:crypto';
import { assertAuthenticatedPrincipalContext } from './principal-context.js';
import { createTenantMutationGuard } from './tenant-access-control.js';

const STREAM_ID = 'mandates:global';
const OPERATION = /^[a-z][a-z0-9-]{1,63}$/;
const CURRENCY = /^[A-Z][A-Z0-9._-]{1,15}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,199}$/;

function requireId(value, field) {
  if (typeof value !== 'string' || !ID.test(value)) throw new TypeError('invalid_mandate:' + field);
  return value;
}

function requireAmount(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError('invalid_mandate:' + field);
  return value;
}

function parseTime(value, field) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new TypeError('invalid_mandate:' + field);
  }
  return new Date(value).toISOString();
}

function uniqueStrings(value, pattern, field, min = 1, max = 32) {
  if (!Array.isArray(value) || value.length < min || value.length > max ||
      value.some(item => typeof item !== 'string' || !pattern.test(item)) ||
      new Set(value).size !== value.length) {
    throw new TypeError('invalid_mandate:' + field);
  }
  return [...value];
}

function project(events) {
  const mandates = new Map();
  const reservations = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'mandate.created') mandates.set(data.mandate.id, data.mandate);
    if (event.type === 'mandate.revoked') {
      const current = mandates.get(data.mandateId);
      if (current) mandates.set(current.id, { ...current, status: 'revoked', revokedAt: event.at });
    }
    if (event.type === 'mandate.reservation_created') reservations.set(data.reservation.id, data.reservation);
    if (event.type === 'mandate.usage_committed' || event.type === 'mandate.reservation_released') {
      const current = reservations.get(data.reservationId);
      if (current) reservations.set(current.id, {
        ...current,
        status: event.type === 'mandate.usage_committed' ? 'committed' : 'released',
        ...(event.type === 'mandate.usage_committed' ? { evidenceTypes: data.evidenceTypes ?? [] } : {}),
        finalizedAt: event.at
      });
    }
  }
  return { mandates, reservations };
}

function findAgent(events, agentId) {
  let agent = null;
  for (const event of events ?? []) {
    const data = event.payload;
    if (event.type === 'agent.registered' && data.agent?.id === agentId) {
      agent = data.agent;
    } else if (event.type === 'agent.activated' && data.agentId === agentId && agent) {
      agent = { ...agent, status: 'active' };
    } else if (event.type === 'agent.suspended' && data.agentId === agentId && agent) {
      agent = { ...agent, status: 'suspended' };
    } else if (event.type === 'agent.revoked' && data.agentId === agentId && agent) {
      agent = { ...agent, status: 'revoked' };
    }
  }
  return agent;
}


function findTaskContract(events, taskId, contractId) {
  let task = null;
  let contract = null;
  for (const event of events ?? []) {
    const data = event.payload;
    if (event.type === 'task.created' && data.task?.id === taskId) {
      task = data.task;
    } else if (event.type === 'task.contract_formed' && data.taskId === taskId &&
        data.contract?.id === contractId) {
      contract = data.contract;
      if (task) task = { ...task, status: 'contracted', contractId };
    } else if (contract && data.contractId === contractId && event.type === 'escrow.funded') {
      contract = { ...contract, status: 'funded' };
      if (task) task = { ...task, status: 'funded' };
    } else if (task && data.taskId === taskId && event.type === 'task.delivery_revision_requested') {
      task = { ...task, status: 'in_progress' };
    } else if (task && data.taskId === taskId && event.type === 'task.delivery_submitted') {
      task = { ...task, status: 'submitted' };
    } else if (task && data.taskId === taskId && event.type === 'task.delivery_accepted') {
      task = { ...task, status: 'accepted' };
    } else if (task && data.taskId === taskId && event.type === 'task.dispute_opened') {
      task = { ...task, status: 'disputed' };
    } else if (task && data.taskId === taskId && event.type === 'task.dispute_resolved') {
      task = { ...task, status: 'dispute_resolved' };
    } else if (task && data.taskId === taskId && event.type === 'task.cancelled') {
      task = { ...task, status: 'cancelled' };
    } else if (contract && data.contractId === contractId && event.type === 'escrow.settled') {
      contract = { ...contract, status: 'settled' };
      if (task) task = { ...task, status: 'settled' };
    }
  }
  return { task, contract };
}

function activeUsage(reservations, mandateId) {
  return [...reservations.values()].filter(item =>
    item.mandateId === mandateId && ['reserved', 'committed'].includes(item.status)
  );
}

function makeGuard(tenantContext, principalId, clock) {
  return createTenantMutationGuard(tenantContext, {
    principalId,
    minimumRole: 'member',
    clock
  });
}

export class CommercialMandateService {
  #store;
  #tenantAccess;
  #clock;

  constructor({ eventStore, tenantAccessControl, clock = () => new Date() } = {}) {
    if (!eventStore || typeof eventStore.transact !== 'function' ||
        typeof eventStore.read !== 'function') throw new TypeError('event_store_required');
    if (!tenantAccessControl || typeof tenantAccessControl.assertCurrentTenantContext !== 'function') {
      throw new TypeError('tenant_access_control_required');
    }
    if (typeof clock !== 'function') throw new TypeError('invalid_mandate_clock');
    this.#store = eventStore;
    this.#tenantAccess = tenantAccessControl;
    this.#clock = clock;
  }

  async #authorize(principalContext, tenantContext) {
    const principal = assertAuthenticatedPrincipalContext(principalContext, { clock: this.#clock });
    if (!tenantContext || typeof tenantContext !== 'object') throw new Error('tenant_context_required');
    const scope = await this.#tenantAccess.assertCurrentTenantContext(tenantContext, {
      tenantId: tenantContext.tenantId,
      minimumRole: 'member'
    });
    if (scope.principalId !== principal.id) throw new Error('tenant_principal_mismatch');
    return { principal, scope, guard: makeGuard(tenantContext, principal.id, this.#clock) };
  }

  async createMandate(principalContext, tenantContext, input) {
    const { principal, scope, guard } = await this.#authorize(principalContext, tenantContext);
    if (!input || typeof input !== 'object') throw new TypeError('invalid_mandate');
    const now = this.#clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError('invalid_mandate_clock');
    const validFrom = input.validFrom === undefined ? now.toISOString() : parseTime(input.validFrom, 'validFrom');
    const expiresAt = parseTime(input.expiresAt, 'expiresAt');
    if (Date.parse(validFrom) >= Date.parse(expiresAt) || Date.parse(expiresAt) <= now.getTime()) {
      throw new TypeError('invalid_mandate:validity_window');
    }

    const budgetMinor = requireAmount(input.budgetMinor, 'budgetMinor');
    const maxPerActionMinor = requireAmount(input.maxPerActionMinor, 'maxPerActionMinor');
    const maxPerTaskMinor = requireAmount(input.maxPerTaskMinor, 'maxPerTaskMinor');
    if (maxPerActionMinor > maxPerTaskMinor || maxPerTaskMinor > budgetMinor) {
      throw new TypeError('invalid_mandate:budget_hierarchy');
    }
    if (!CURRENCY.test(input.currency ?? '')) throw new TypeError('invalid_mandate:currency');
    const operationClasses = uniqueStrings(input.allowedOperationClasses, OPERATION, 'allowedOperationClasses');
    const counterpartyIds = uniqueStrings(input.allowedCounterpartyIds, ID, 'allowedCounterpartyIds');
    const delegationDepth = input.delegationDepth ?? 0;
    if (![0, 1].includes(delegationDepth)) throw new TypeError('invalid_mandate:delegationDepth');
    const subcontractorAllowlist = input.subcontractorAllowlist === undefined
      ? []
      : uniqueStrings(input.subcontractorAllowlist, ID, 'subcontractorAllowlist', 0, 32);
    if (delegationDepth === 0 && subcontractorAllowlist.length > 0) {
      throw new TypeError('invalid_mandate:subcontractor_policy');
    }
    const requiredEvidence = input.requiredEvidence === undefined
      ? []
      : uniqueStrings(input.requiredEvidence, OPERATION, 'requiredEvidence', 0, 20);

    const mandate = Object.freeze({
      id: 'drm_' + randomUUID(),
      tenantId: scope.tenantId,
      principalId: principal.id,
      agentId: requireId(input.agentId, 'agentId'),
      objective: typeof input.objective === 'string' && input.objective.trim().length >= 3 &&
        input.objective.trim().length <= 1000 ? input.objective.trim() : (() => { throw new TypeError('invalid_mandate:objective'); })(),
      validFrom,
      expiresAt,
      allowedOperationClasses: operationClasses,
      allowedCounterpartyIds: counterpartyIds,
      budgetMinor,
      maxPerActionMinor,
      maxPerTaskMinor,
      currency: input.currency,
      delegationDepth,
      subcontractorAllowlist,
      requiredEvidence,
      status: 'active',
      policyVersion: 1,
      createdAt: now.toISOString()
    });

    const mandateGuard = snapshot => {
      guard(snapshot);
      const agent = findAgent(snapshot?.['economy:global'], mandate.agentId);
      if (!agent || agent.status !== 'active' ||
          agent.operatorPrincipalId !== principal.id ||
          agent.tenantId !== scope.tenantId) {
        throw new Error('mandate_agent_not_owned_or_active');
      }
    };
    await this.#store.transact({
      streamId: STREAM_ID,
      type: 'mandate.created',
      actor: principal,
      guard: mandateGuard,
      guardStreams: ['tenancy:global', 'economy:global'],
      decide: () => ({ append: true, payload: { mandate }, value: mandate })
    });
    return structuredClone(mandate);
  }

  async revokeMandate(principalContext, tenantContext, mandateId) {
    const { principal, scope, guard } = await this.#authorize(principalContext, tenantContext);
    requireId(mandateId, 'mandateId');
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'mandate.revoked',
      actor: principal,
      guard,
      guardStreams: ['tenancy:global'],
      decide: events => {
        const { mandates } = project(events);
        const mandate = mandates.get(mandateId);
        if (!mandate || mandate.tenantId !== scope.tenantId || mandate.principalId !== principal.id) {
          throw new Error('mandate_not_found');
        }
        if (mandate.status !== 'active') throw new Error('mandate_not_active');
        return { append: true, payload: { mandateId }, value: { mandateId, status: 'revoked' } };
      }
    });
  }

  async authorizeAndReserve(principalContext, tenantContext, input) {
    const { principal, scope, guard } = await this.#authorize(principalContext, tenantContext);
    if (!input || typeof input !== 'object') throw new TypeError('invalid_mandate_reservation');
    const mandateId = requireId(input.mandateId, 'mandateId');
    const actionId = requireId(input.actionId, 'actionId');
    const taskId = requireId(input.taskId, 'taskId');
    const contractId = input.contractId === undefined || input.contractId === null
      ? null : requireId(input.contractId, 'contractId');
    const counterpartyId = requireId(input.counterpartyId, 'counterpartyId');
    const operationClass = input.operationClass;
    if (typeof operationClass !== 'string' || !OPERATION.test(operationClass)) {
      throw new TypeError('invalid_mandate:operationClass');
    }
    const amountMinor = requireAmount(input.amountMinor, 'amountMinor');
    const parentTaskId = input.parentTaskId === undefined || input.parentTaskId === null
      ? null : requireId(input.parentTaskId, 'parentTaskId');
    const subcontractorAgentId = input.subcontractorAgentId === undefined || input.subcontractorAgentId === null
      ? null : requireId(input.subcontractorAgentId, 'subcontractorAgentId');
    if ((parentTaskId === null) !== (subcontractorAgentId === null) ||
        (parentTaskId !== null && parentTaskId === taskId)) {
      throw new TypeError('invalid_mandate:delegation_reference');
    }
    const now = this.#clock();
    const reservationId = 'dmr_' + randomUUID();
    const reservationGuard = snapshot => {
      guard(snapshot);
      if (contractId === null) return;
      const economyEvents = snapshot?.['economy:global'];
      const mandateEvents = snapshot?.['mandates:global'];
      const mandate = project(mandateEvents ?? []).mandates.get(mandateId);
      if (!mandate || mandate.status !== 'active' ||
          mandate.tenantId !== scope.tenantId || mandate.principalId !== principal.id) {
        throw new Error('mandate_not_active');
      }
      const { task, contract } = findTaskContract(economyEvents, taskId, contractId);
      if (!task || !contract) throw new Error('mandate_contract_not_found');
      if (task.customerPrincipalId !== principal.id ||
          task.customerTenantId !== scope.tenantId) {
        throw new Error('mandate_contract_customer_mismatch');
      }
      if (!['contracted', 'funded', 'in_progress'].includes(task.status)) {
        throw new Error('mandate_contract_not_executable');
      }
      if (contract.providerAgentId !== counterpartyId &&
          contract.providerPrincipalId !== counterpartyId) {
        throw new Error('mandate_contract_counterparty_mismatch');
      }
      if (contract.terms?.currency !== input.currency ||
          !Number.isSafeInteger(contract.terms?.priceMinor) ||
          amountMinor > contract.terms.priceMinor) {
        throw new Error('mandate_contract_amount_mismatch');
      }
      const agent = findAgent(economyEvents, mandate.agentId);
      if (!agent || agent.status !== 'active' ||
          agent.operatorPrincipalId !== principal.id ||
          agent.tenantId !== scope.tenantId) {
        throw new Error('mandate_agent_not_owned_or_active');
      }
    };
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'mandate.reservation_created',
      actor: principal,
      guard: reservationGuard,
      guardStreams: contractId === null
        ? ['tenancy:global']
        : ['tenancy:global', 'economy:global', 'mandates:global'],
      decide: events => {
        const { mandates, reservations } = project(events);
        const mandate = mandates.get(mandateId);
        if (!mandate || mandate.tenantId !== scope.tenantId || mandate.principalId !== principal.id) {
          throw new Error('mandate_not_found');
        }
        const previous = [...reservations.values()].find(item =>
          item.mandateId === mandateId && item.actionId === actionId
        );
        if (previous) {
          const same = previous.taskId === taskId &&
            previous.counterpartyId === counterpartyId &&
            previous.operationClass === operationClass &&
            previous.amountMinor === amountMinor &&
            previous.parentTaskId === parentTaskId &&
            previous.subcontractorAgentId === subcontractorAgentId &&
            previous.contractId === contractId;
          if (!same) throw new Error('mandate_action_idempotency_conflict');
          return { append: false, value: previous };
        }
        if (mandate.status !== 'active') throw new Error('mandate_not_active');
        if (Date.parse(now.toISOString()) < Date.parse(mandate.validFrom) ||
            Date.parse(now.toISOString()) >= Date.parse(mandate.expiresAt)) {
          throw new Error('mandate_expired_or_not_yet_valid');
        }
        if (!mandate.allowedOperationClasses.includes(operationClass)) throw new Error('mandate_operation_denied');
        if (!mandate.allowedCounterpartyIds.includes(counterpartyId)) throw new Error('mandate_counterparty_denied');
        if (amountMinor > mandate.maxPerActionMinor) throw new Error('mandate_action_limit_exceeded');
        if (input.currency !== mandate.currency) throw new Error('mandate_currency_mismatch');
        if (parentTaskId !== null) {
          if (mandate.delegationDepth < 1 ||
              !mandate.subcontractorAllowlist.includes(subcontractorAgentId)) {
            throw new Error('mandate_delegation_denied');
          }
        }

        const usage = activeUsage(reservations, mandateId);
        const totalUsed = usage.reduce((sum, item) => sum + item.amountMinor, 0);
        if (totalUsed + amountMinor > mandate.budgetMinor) throw new Error('mandate_budget_exceeded');
        const budgetScopeTaskId = parentTaskId ?? taskId;
        const taskUsed = usage.filter(item => (item.parentTaskId ?? item.taskId) === budgetScopeTaskId)
          .reduce((sum, item) => sum + item.amountMinor, 0);
        if (taskUsed + amountMinor > mandate.maxPerTaskMinor) throw new Error('mandate_task_limit_exceeded');

        const reservation = Object.freeze({
          id: reservationId,
          mandateId,
          tenantId: mandate.tenantId,
          principalId: principal.id,
          agentId: mandate.agentId,
          actionId,
          taskId,
          contractId,
          parentTaskId,
          subcontractorAgentId,
          counterpartyId,
          operationClass,
          amountMinor,
          currency: mandate.currency,
          status: 'reserved',
          createdAt: now.toISOString()
        });
        return { append: true, payload: { reservation }, value: reservation };
      }
    });
  }

  async #finalize(principalContext, tenantContext, reservationId, type, evidenceTypes = []) {
    const { principal, scope, guard } = await this.#authorize(principalContext, tenantContext);
    requireId(reservationId, 'reservationId');
    return this.#store.transact({
      streamId: STREAM_ID,
      type,
      actor: principal,
      guard,
      guardStreams: ['tenancy:global'],
      decide: events => {
        const { mandates, reservations } = project(events);
        const reservation = reservations.get(reservationId);
        if (!reservation || reservation.tenantId !== scope.tenantId ||
            reservation.principalId !== principal.id) throw new Error('mandate_reservation_not_found');
        if (reservation.status !== 'reserved') throw new Error('mandate_reservation_not_active');
        const mandate = mandates.get(reservation.mandateId);
        if (!mandate) throw new Error('mandate_not_found');
        let normalizedEvidenceTypes = [];
        if (type === 'mandate.usage_committed' && mandate.status !== 'active') {
          throw new Error('mandate_not_active');
        }
        if (type === 'mandate.usage_committed') {
          normalizedEvidenceTypes = uniqueStrings(evidenceTypes, OPERATION, 'evidenceTypes', 0, 20);
          if (mandate.requiredEvidence.some(required => !normalizedEvidenceTypes.includes(required))) {
            throw new Error('mandate_required_evidence_missing');
          }
        }
        return {
          append: true,
          payload: { reservationId, ...(type === 'mandate.usage_committed' ? { evidenceTypes: normalizedEvidenceTypes } : {}) },
          value: { reservationId, status: type === 'mandate.usage_committed' ? 'committed' : 'released' }
        };
      }
    });
  }

  async commitUsage(principalContext, tenantContext, reservationId, { evidenceTypes = [] } = {}) {
    return this.#finalize(principalContext, tenantContext, reservationId, 'mandate.usage_committed', evidenceTypes);
  }

  async releaseReservation(principalContext, tenantContext, reservationId) {
    return this.#finalize(principalContext, tenantContext, reservationId, 'mandate.reservation_released');
  }

  async getMandate(principalContext, tenantContext, mandateId) {
    const { principal, scope, guard } = await this.#authorize(principalContext, tenantContext);
    requireId(mandateId, 'mandateId');
    const events = await this.#store.read({
      streamId: STREAM_ID,
      guard,
      guardStreams: ['tenancy:global']
    });
    const { mandates } = project(events);
    const mandate = mandates.get(mandateId);
    if (!mandate || mandate.tenantId !== scope.tenantId || mandate.principalId !== principal.id) {
      throw new Error('mandate_not_found');
    }
    return structuredClone(mandate);
  }
}
