/** DARK RITUAL MODULE
 * Customer/provider delivery lifecycle, revisions and dispute records. Principal authorization is enforced against task and contract relationships.
 */
import { randomUUID } from 'node:crypto';
import { validateText } from './policy.js';
import { requirePrincipalContext } from './principal-context.js';
import { createIdempotencyMetadata, findIdempotentEvent } from './idempotency.js';
import { createTenantMutationGuard } from './tenant-access-control.js';

const STREAM_ID = 'economy:global';

function principal(context, options) {
  return requirePrincipalContext(context, options);
}

function project(events) {
  const tasks = new Map();
  const contracts = new Map();
  const deliveries = new Map();
  const disputes = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'task.created') tasks.set(data.task.id, data.task);
    if (event.type === 'task.contract_formed') {
      contracts.set(data.contract.id, data.contract);
      tasks.set(data.taskId, { ...tasks.get(data.taskId), status: 'contracted', contractId: data.contract.id });
    }
    if (event.type === 'escrow.funded') {
      const contract = contracts.get(data.contractId);
      const task = contract
        ? tasks.get(contract.taskId)
        : [...tasks.values()].find(item => item.contractId === data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'funded' });
      if (task) tasks.set(task.id, { ...task, status: 'funded' });
    }
    if (event.type === 'task.delivery_submitted') {
      deliveries.set(data.delivery.id, data.delivery);
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'submitted', deliveryId: data.delivery.id });
    }
    if (event.type === 'task.delivery_revision_requested') {
      const task = tasks.get(data.taskId);
      const delivery = deliveries.get(data.deliveryId);
      if (task) tasks.set(task.id, { ...task, status: 'in_progress', revisionCount: data.revisionCount });
      if (delivery) deliveries.set(delivery.id, { ...delivery, status: 'revision_requested', revisionReason: data.reason });
    }
    if (event.type === 'task.delivery_accepted') {
      const task = tasks.get(data.taskId);
      const delivery = deliveries.get(data.deliveryId);
      if (task) tasks.set(task.id, { ...task, status: 'accepted', acceptedAt: event.at });
      if (delivery) deliveries.set(delivery.id, { ...delivery, status: 'accepted', acceptedAt: event.at });
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'delivery_accepted' });
    }
    if (event.type === 'task.dispute_opened') {
      disputes.set(data.dispute.id, data.dispute);
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'disputed', disputeId: data.dispute.id });
    }
    if (event.type === 'task.dispute_resolved') {
      const dispute = disputes.get(data.disputeId);
      if (dispute) disputes.set(dispute.id, { ...dispute, status: 'resolved', resolution: data.resolution });
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'dispute_resolved' });
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'dispute_resolved', disputeResolution: data.resolution });
    }
    if (event.type === 'escrow.settled') {
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'settled', settledAt: event.at });
      const task = tasks.get(contract?.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'settled', settledAt: event.at });
    }
  }
  return { tasks, contracts, deliveries, disputes };
}

/** Delivery evidence is referenced, not fetched or treated as cryptographic proof. */
export class TaskDelivery {
  #store;
  #clock;
  #disputeResolverPrincipalId;
  #requireAuthenticatedPrincipalContext;
  #tenantAccessControl;

  constructor({ eventStore, clock = () => new Date(), disputeResolverPrincipalId = null, requireAuthenticatedPrincipalContext = false, tenantAccessControl = null } = {}) {
    if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.read !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (typeof clock !== 'function' || typeof requireAuthenticatedPrincipalContext !== 'boolean' ||
        (disputeResolverPrincipalId !== null &&
         (typeof disputeResolverPrincipalId !== 'string' || disputeResolverPrincipalId.trim().length < 3))) {
      throw new TypeError('invalid_delivery_configuration');
    }
    if (tenantAccessControl !== null && (typeof tenantAccessControl.assertCurrentTenantContext !== 'function' ||
        requireAuthenticatedPrincipalContext !== true)) {
      throw new TypeError('tenant_access_requires_authenticated_principals');
    }
    this.#store = eventStore;
    this.#clock = clock;
    this.#disputeResolverPrincipalId = disputeResolverPrincipalId;
    this.#requireAuthenticatedPrincipalContext = requireAuthenticatedPrincipalContext;
    this.#tenantAccessControl = tenantAccessControl;
  }

  async #tenantScope(actor, tenantContext, minimumRole = 'member') {
    if (!this.#tenantAccessControl) return null;
    // Only the tenant ID carried by the opaque capability is used for validation.
    const scope = await this.#tenantAccessControl.assertCurrentTenantContext(tenantContext, {
      tenantId: tenantContext?.tenantId,
      minimumRole
    });
    if (scope.principalId !== actor.id) throw new Error('tenant_principal_mismatch');
    return scope;
  }

  #assertPartyTenant(scope, actor, contract) {
    if (!scope) return;
    const expectedTenantId = actor.id === contract.customerPrincipalId
      ? contract.customerTenantId
      : actor.id === contract.providerPrincipalId
        ? contract.providerTenantId
        : null;
    if (!expectedTenantId || expectedTenantId !== scope.tenantId) {
      throw new Error('tenant_scope_mismatch');
    }
  }

  async #state(tenantContext = null, actor = null) {
    const guard = tenantContext && actor && this.#tenantAccessControl
      ? createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock })
      : undefined;
    return project(await this.#store.read({
      streamId: STREAM_ID,
      ...(guard ? { guard, guardStreams: ['tenancy:global'] } : {})
    }));
  }

  async #append(type, actor, payload, tenantContext = null) {
    const version = await this.#store.streamVersion(STREAM_ID);
    const guard = tenantContext && this.#tenantAccessControl
      ? createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock })
      : undefined;
    return this.#store.append({
      streamId: STREAM_ID, expectedVersion: version, type, actor, payload,
      ...(guard ? { guard, guardStreams: ['tenancy:global'] } : {})
    });
  }

  async #prior(metadata) {
    return findIdempotentEvent(await this.#store.read({ streamId: STREAM_ID }), metadata);
  }

  async #transact(type, actor, decide, tenantContext = null) {
    if (typeof this.#store.transact !== 'function') {
      throw new Error('atomic_event_transactions_required');
    }
    const guard = tenantContext && this.#tenantAccessControl
      ? createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock })
      : undefined;
    return this.#store.transact({
      streamId: STREAM_ID,
      type,
      actor,
      decide,
      ...(guard ? { guard, guardStreams: ['tenancy:global'] } : {})
    });
  }

  async submitDelivery(context, taskId, input, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!validateText(taskId, 80) || !input || !validateText(input.summary, 3000)) {
      throw new Error('invalid_delivery');
    }
    if (!Array.isArray(input.evidenceRefs) || input.evidenceRefs.length < 1 ||
        input.evidenceRefs.length > 10 || input.evidenceRefs.some(ref => !validateText(ref, 2048))) {
      throw new Error('invalid_delivery_evidence');
    }
    const normalizedInput = {
      summary: input.summary.trim(),
      evidenceRefs: input.evidenceRefs.map(ref => ref.trim())
    };
    const idempotency = createIdempotencyMetadata(
      actor.id, input.idempotencyKey, 'delivery.submit', {
        taskId, ...normalizedInput, tenantId: tenantScope?.tenantId ?? null
      }
    );

    return this.#transact('task.delivery_submitted', actor, events => {
      const priorEvent = findIdempotentEvent(events, idempotency);
      if (priorEvent) return { append: false, value: priorEvent.payload.delivery };

      const { tasks, contracts, deliveries } = project(events);
      const task = tasks.get(taskId);
      if (!task || !task.contractId) throw new Error('task_contract_not_found');
      const contract = contracts.get(task.contractId);
      if (contract.providerPrincipalId !== actor.id) throw new Error('provider_authorization_required');
      this.#assertPartyTenant(tenantScope, actor, contract);
      if (!['funded', 'in_progress'].includes(task.status)) {
        throw new Error('task_not_deliverable:' + task.status);
      }
      const prior = task.deliveryId ? deliveries.get(task.deliveryId) : null;
      if (prior && prior.status === 'submitted') throw new Error('delivery_already_submitted');
      const revisionCount = task.revisionCount ?? 0;
      const delivery = {
        id: 'drd_' + randomUUID(),
        taskId,
        contractId: contract.id,
        providerPrincipalId: actor.id,
        ...(tenantScope ? { providerTenantId: tenantScope.tenantId } : {}),
        revision: revisionCount + 1,
        summary: normalizedInput.summary,
        evidenceRefs: normalizedInput.evidenceRefs,
        status: 'submitted',
        submittedAt: this.#clock().toISOString()
      };
      return {
        append: true,
        payload: { taskId, delivery, idempotency },
        value: delivery
      };
    }, tenantContext).then(value => structuredClone(value));
  }

  async requestRevision(context, taskId, reason, idempotencyKey, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!validateText(taskId, 80) || !validateText(reason, 1000)) throw new Error('invalid_revision_request');
    const normalizedReason = reason.trim();
    const idempotency = createIdempotencyMetadata(
      actor.id, idempotencyKey, 'delivery.revision_request', {
        taskId, reason: normalizedReason, tenantId: tenantScope?.tenantId ?? null
      }
    );

    return this.#transact('task.delivery_revision_requested', actor, events => {
      const priorEvent = findIdempotentEvent(events, idempotency);
      if (priorEvent) return {
        append: false,
        value: {
          taskId: priorEvent.payload.taskId,
          status: 'in_progress',
          revisionCount: priorEvent.payload.revisionCount
        }
      };
      const { tasks, contracts, deliveries } = project(events);
      const task = tasks.get(taskId);
      if (!task || !task.contractId) throw new Error('task_contract_not_found');
      if (task.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
      const contract = contracts.get(task.contractId);
      this.#assertPartyTenant(tenantScope, actor, contract);
      if (task.status !== 'submitted' || !task.deliveryId) throw new Error('delivery_not_reviewable');
      const revisionCount = task.revisionCount ?? 0;
      if (revisionCount >= 2) throw new Error('revision_limit_reached');
      const delivery = deliveries.get(task.deliveryId);
      if (!delivery) throw new Error('delivery_not_found');
      return {
        append: true,
        payload: {
          taskId,
          contractId: contract.id,
          deliveryId: delivery.id,
          reason: normalizedReason,
          revisionCount: revisionCount + 1,
          idempotency
        },
        value: { taskId, status: 'in_progress', revisionCount: revisionCount + 1 }
      };
    }, tenantContext);
  }

  async acceptDelivery(context, taskId, idempotencyKey, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!validateText(taskId, 80)) throw new Error('invalid_task_id');
    const idempotency = createIdempotencyMetadata(actor.id, idempotencyKey, 'delivery.accept', {
      taskId, tenantId: tenantScope?.tenantId ?? null
    });

    return this.#transact('task.delivery_accepted', actor, events => {
      const priorEvent = findIdempotentEvent(events, idempotency);
      const { tasks, contracts, deliveries } = project(events);
      const task = tasks.get(taskId);
      if (!task || !task.contractId) throw new Error('task_contract_not_found');
      if (task.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
      const contract = contracts.get(task.contractId);
      this.#assertPartyTenant(tenantScope, actor, contract);
      if (priorEvent) {
        const priorDelivery = deliveries.get(priorEvent.payload.deliveryId);
        if (!priorDelivery) throw new Error('accepted_delivery_projection_missing');
        return {
          append: false,
          value: { ...priorDelivery, status: 'accepted', acceptedAt: priorEvent.at }
        };
      }
      if (task.status !== 'submitted' || !task.deliveryId) throw new Error('delivery_not_reviewable');
      const delivery = deliveries.get(task.deliveryId);
      if (!delivery) throw new Error('delivery_not_found');
      return {
        append: true,
        payload: {
          taskId,
          contractId: contract.id,
          deliveryId: delivery.id,
          idempotency
        },
        value: { ...delivery, status: 'accepted' }
      };
    }, tenantContext).then(async value => {
      const events = await this.#store.read({ streamId: STREAM_ID });
      const accepted = findIdempotentEvent(events, idempotency);
      return { ...value, ...(accepted ? { acceptedAt: accepted.at } : {}) };
    });
  }

  async openDispute(context, taskId, reason, evidenceRefs = [], idempotencyKey, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!validateText(taskId, 80) || !validateText(reason, 1500) ||
        !Array.isArray(evidenceRefs) || evidenceRefs.length > 10 ||
        evidenceRefs.some(ref => !validateText(ref, 2048))) {
      throw new Error('invalid_dispute');
    }
    const normalizedReason = reason.trim();
    const normalizedEvidenceRefs = evidenceRefs.map(ref => ref.trim());
    const idempotency = createIdempotencyMetadata(
      actor.id, idempotencyKey, 'dispute.open', {
        taskId, reason: normalizedReason, evidenceRefs: normalizedEvidenceRefs,
        tenantId: tenantScope?.tenantId ?? null
      }
    );

    return this.#transact('task.dispute_opened', actor, events => {
      const priorEvent = findIdempotentEvent(events, idempotency);
      if (priorEvent) return { append: false, value: priorEvent.payload.dispute };
      const { tasks, contracts, disputes } = project(events);
      const task = tasks.get(taskId);
      if (!task || !task.contractId) throw new Error('task_contract_not_found');
      const contract = contracts.get(task.contractId);
      if (![contract.customerPrincipalId, contract.providerPrincipalId].includes(actor.id)) {
        throw new Error('task_party_authorization_required');
      }
      this.#assertPartyTenant(tenantScope, actor, contract);
      if (!['submitted', 'in_progress'].includes(task.status)) throw new Error('task_not_disputable');
      if (task.disputeId || [...disputes.values()].some(item => item.taskId === taskId && item.status === 'open')) {
        throw new Error('dispute_already_open');
      }
      const dispute = {
        id: 'drdis_' + randomUUID(),
        taskId,
        contractId: contract.id,
        openedByPrincipalId: actor.id,
        ...(tenantScope ? { openedByTenantId: tenantScope.tenantId } : {}),
        customerTenantId: contract.customerTenantId ?? null,
        providerTenantId: contract.providerTenantId ?? null,
        reason: normalizedReason,
        evidenceRefs: normalizedEvidenceRefs,
        status: 'open',
        openedAt: this.#clock().toISOString()
      };
      return {
        append: true,
        payload: { taskId, dispute, idempotency },
        value: dispute
      };
    }, tenantContext).then(value => structuredClone(value));
  }

  async resolveDispute(context, taskId, outcome, providerAmountMinor, notes, idempotencyKey) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    if (!this.#disputeResolverPrincipalId || actor.id !== this.#disputeResolverPrincipalId) {
      throw new Error('neutral_resolver_authorization_required');
    }
    if (!validateText(taskId, 80) || !['provider', 'customer', 'split'].includes(outcome) ||
        !validateText(notes, 1500)) throw new Error('invalid_dispute_resolution');
    const normalizedNotes = notes.trim();
    const idempotency = createIdempotencyMetadata(
      actor.id, idempotencyKey, 'dispute.resolve', {
        taskId, outcome, providerAmountMinor, notes: normalizedNotes
      }
    );

    return this.#transact('task.dispute_resolved', actor, events => {
      const priorEvent = findIdempotentEvent(events, idempotency);
      if (priorEvent) return { append: false, value: priorEvent.payload.resolution };
      const { tasks, contracts, disputes } = project(events);
      const task = tasks.get(taskId);
      if (!task || !task.contractId || task.status !== 'disputed' || !task.disputeId) {
        throw new Error('dispute_not_open');
      }
      const contract = contracts.get(task.contractId);
      if (actor.id === contract.customerPrincipalId || actor.id === contract.providerPrincipalId) {
        throw new Error('dispute_parties_cannot_resolve');
      }
      const price = contract.terms.priceMinor;
      if (!Number.isSafeInteger(providerAmountMinor) || providerAmountMinor < 0 || providerAmountMinor > price) {
        throw new Error('invalid_resolution_amount');
      }
      if ((outcome === 'provider' && providerAmountMinor !== price) ||
          (outcome === 'customer' && providerAmountMinor !== 0) ||
          (outcome === 'split' && (providerAmountMinor === 0 || providerAmountMinor === price))) {
        throw new Error('resolution_amount_mismatch');
      }
      const dispute = disputes.get(task.disputeId);
      if (!dispute) throw new Error('dispute_not_found');
      const resolution = {
        outcome,
        providerAmountMinor,
        customerRefundMinor: price - providerAmountMinor,
        notes: normalizedNotes,
        resolverPrincipalId: actor.id,
        resolvedAt: this.#clock().toISOString()
      };
      return {
        append: true,
        payload: {
          taskId,
          contractId: contract.id,
          disputeId: dispute.id,
          resolution,
          idempotency
        },
        value: resolution
      };
    });
  }

  // Unauthenticated/public reads return status only. Private deliverables and dispute
  // records are available only to task parties or the configured neutral resolver.
  async getTask(taskId) {
    const { tasks, deliveries, disputes } = await this.#state();
    const task = tasks.get(taskId);
    if (!task) return null;
    return {
      id: task.id,
      status: task.status,
      revisionCount: task.revisionCount ?? 0,
      deliveryStatus: task.deliveryId ? deliveries.get(task.deliveryId)?.status ?? null : null,
      disputeStatus: task.disputeId ? disputes.get(task.disputeId)?.status ?? null : null
    };
  }

  async getTaskForPrincipal(context, taskId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const isResolverPrincipal = this.#disputeResolverPrincipalId === actor.id;
    const tenantScope = isResolverPrincipal ? null : await this.#tenantScope(actor, tenantContext);
    const { tasks, contracts, deliveries, disputes } = await this.#state(tenantScope ? tenantContext : null, actor);
    const task = tasks.get(taskId);
    if (!task) return null;
    const contract = task.contractId ? contracts.get(task.contractId) : null;
    const isCustomer = task.customerPrincipalId === actor.id;
    const isContractedProvider = contract?.providerPrincipalId === actor.id;
    const isResolver = isResolverPrincipal && Boolean(task.disputeId);
    const isCustomerTenant = Boolean(tenantScope && contract?.customerTenantId === tenantScope.tenantId);
    const isProviderTenant = Boolean(tenantScope && contract?.providerTenantId === tenantScope.tenantId);

    if (tenantScope) {
      if (!isCustomerTenant && !isProviderTenant) throw new Error('tenant_scope_mismatch');
    } else if (!isCustomer && !isContractedProvider && !isResolver) {
      throw new Error('task_access_denied');
    }

    const taskView = structuredClone(task);
    const contractView = contract ? structuredClone(contract) : null;
    const deliveryView = task.deliveryId ? structuredClone(deliveries.get(task.deliveryId)) : null;
    const disputeView = task.disputeId ? structuredClone(disputes.get(task.disputeId)) : null;

    // Team access must not disclose individual principals' private identifiers.
    if (tenantScope && !isCustomer && !isContractedProvider) {
      delete taskView.customerPrincipalId;
      if (contractView) {
        delete contractView.customerPrincipalId;
        delete contractView.providerPrincipalId;
      }
      if (deliveryView) delete deliveryView.providerPrincipalId;
      if (disputeView) {
        delete disputeView.openedByPrincipalId;
        if (disputeView.resolution) delete disputeView.resolution.resolverPrincipalId;
      }
    }
    return {
      ...taskView,
      contract: contractView,
      delivery: deliveryView,
      dispute: disputeView
    };
  }}
