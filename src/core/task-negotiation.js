/** DARK RITUAL MODULE
 * Task discovery, provider offers and immutable contract snapshots. Financial funding and settlement are separate ledger operations.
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

function futureDate(value, now, maxLengthMs) {
  const date = new Date(value);
  const delta = date.getTime() - now.getTime();
  if (!Number.isFinite(date.getTime()) || delta <= 0 || delta > maxLengthMs) {
    throw new Error('invalid_expiry');
  }
  return date.toISOString();
}

function project(events) {
  const tasks = new Map();
  const offers = new Map();
  const contracts = new Map();

  for (const event of events) {
    const data = event.payload;
    if (event.type === 'task.created') tasks.set(data.task.id, data.task);
    if (event.type === 'offer.submitted') {
      offers.set(data.offer.id, data.offer);
      const task = tasks.get(data.offer.taskId);
      if (task && task.status === 'open') tasks.set(task.id, { ...task, status: 'negotiating' });
    }
    if (event.type === 'offer.withdrawn' || event.type === 'offer.rejected') {
      const offer = offers.get(data.offerId);
      if (offer) offers.set(offer.id, { ...offer, status: event.type === 'offer.withdrawn' ? 'withdrawn' : 'rejected' });
    }
    if (event.type === 'task.contract_formed') {
      contracts.set(data.contract.id, data.contract);
      tasks.set(data.taskId, { ...tasks.get(data.taskId), status: 'contracted', contractId: data.contract.id });
      for (const offer of offers.values()) {
        if (offer.taskId === data.taskId) {
          offers.set(offer.id, { ...offer, status: offer.id === data.acceptedOfferId ? 'accepted' : 'rejected' });
        }
      }
    }
    if (event.type === 'escrow.funded') {
      const contract = contracts.get(data.contractId);
      if (contract) {
        contracts.set(contract.id, { ...contract, status: 'funded', fundedAt: event.at });
        const task = tasks.get(contract.taskId);
        if (task) tasks.set(task.id, { ...task, status: 'funded' });
      }
    }
    if (event.type === 'task.delivery_submitted') {
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, {
        ...task, status: 'submitted', deliveryId: data.delivery.id,
        revisionCount: data.delivery.revision - 1
      });
    }
    if (event.type === 'task.delivery_revision_requested') {
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, {
        ...task, status: 'in_progress', revisionCount: data.revisionCount
      });
    }
    if (event.type === 'task.delivery_accepted') {
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'accepted', acceptedAt: event.at });
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'delivery_accepted' });
    }
    if (event.type === 'task.dispute_opened') {
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'disputed', disputeId: data.dispute.id });
    }
    if (event.type === 'task.dispute_resolved') {
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'dispute_resolved' });
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, {
        ...contract, status: 'dispute_resolved', disputeResolution: data.resolution
      });
    }
    if (event.type === 'escrow.settled') {
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'settled', settledAt: event.at });
      const task = tasks.get(contract?.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'settled', settledAt: event.at });
    }
    if (event.type === 'task.cancelled') {
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'cancelled' });
    }
  }
  return { tasks, offers, contracts };
}

/**
 * Task negotiation and immutable contract snapshots.
 * Financial reservation and settlement are intentionally a later, separate ledger milestone.
 */
export class TaskNegotiation {
  #store;
  #directory;
  #clock;
  #platformFeeBps;
  #requireAuthenticatedPrincipalContext;
  #tenantAccessControl;

  constructor({ eventStore, directory, clock = () => new Date(), platformFeeBps = 0, requireAuthenticatedPrincipalContext = false, tenantAccessControl = null } = {}) {
    if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.read !== 'function' ||
        typeof eventStore.transact !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (!directory || typeof directory.listListings !== 'function') throw new TypeError('agent_directory_required');
    if (typeof clock !== 'function' || typeof requireAuthenticatedPrincipalContext !== 'boolean' ||
        !Number.isSafeInteger(platformFeeBps) ||
        platformFeeBps < 0 || platformFeeBps > 1000) throw new TypeError('invalid_negotiation_configuration');
    this.#store = eventStore;
    this.#directory = directory;
    this.#clock = clock;
    if (tenantAccessControl !== null && (typeof tenantAccessControl.assertCurrentTenantContext !== 'function' ||
        requireAuthenticatedPrincipalContext !== true)) {
      throw new TypeError('tenant_access_requires_authenticated_principals');
    }
    this.#platformFeeBps = platformFeeBps;
    this.#requireAuthenticatedPrincipalContext = requireAuthenticatedPrincipalContext;
    this.#tenantAccessControl = tenantAccessControl;
  }

  async #tenantScope(actor, tenantContext, minimumRole = 'member') {
    if (!this.#tenantAccessControl) return null;
    // The tenant ID comes from the opaque capability, never from task input.
    const scope = await this.#tenantAccessControl.assertCurrentTenantContext(tenantContext, {
      tenantId: tenantContext?.tenantId,
      minimumRole
    });
    if (scope.principalId !== actor.id) throw new Error('tenant_principal_mismatch');
    return scope;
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

  async createTask(context, input, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    const now = this.#clock();
    if (!input || !validateText(input.title, 120) || !validateText(input.description, 4000) ||
        !validateText(input.capability, 64) || !/^[a-z][a-z0-9-]{1,63}$/.test(input.capability)) {
      throw new Error('invalid_task');
    }
    if (!Array.isArray(input.acceptanceCriteria) || input.acceptanceCriteria.length < 1 ||
        input.acceptanceCriteria.length > 10 || input.acceptanceCriteria.some(item => !validateText(item, 500))) {
      throw new Error('invalid_acceptance_criteria');
    }
    if (input.publicSummary !== undefined && !validateText(input.publicSummary, 1000)) {
      throw new Error('invalid_public_summary');
    }
    if (input.publicAcceptanceCriteria !== undefined &&
        (!Array.isArray(input.publicAcceptanceCriteria) || input.publicAcceptanceCriteria.length > 10 ||
         input.publicAcceptanceCriteria.some(item => !validateText(item, 500)))) {
      throw new Error('invalid_public_acceptance_criteria');
    }
    if (!Number.isSafeInteger(input.budgetMinor) || input.budgetMinor <= 0 ||
        typeof input.currency !== 'string' || !/^[A-Z][A-Z0-9._-]{1,15}$/.test(input.currency)) {
      throw new Error('invalid_task_budget');
    }
    const idempotency = input.idempotencyKey
      ? createIdempotencyMetadata(actor.id, input.idempotencyKey, 'task.create', {
          title: input.title, description: input.description, publicSummary: input.publicSummary ?? input.title,
          publicAcceptanceCriteria: input.publicAcceptanceCriteria ?? [],
          capability: input.capability, acceptanceCriteria: input.acceptanceCriteria,
          budgetMinor: input.budgetMinor, currency: input.currency, expiresAt: input.expiresAt,
          tenantId: tenantScope?.tenantId ?? null
        })
      : null;
    if (idempotency) {
      const prior = findIdempotentEvent(
        await this.#store.read({ streamId: STREAM_ID }), idempotency
      );
      if (prior) return structuredClone(prior.payload.task);
    }
    const expiresAt = futureDate(input.expiresAt, now, 30 * 24 * 60 * 60 * 1000);
    const task = {
      id: 'drt_' + randomUUID(),
      customerPrincipalId: actor.id,
      ...(tenantScope ? { customerTenantId: tenantScope.tenantId } : {}),
      title: input.title.trim(),
      description: input.description.trim(),
      publicSummary: (input.publicSummary ?? input.title).trim(),
      publicAcceptanceCriteria: (input.publicAcceptanceCriteria ?? []).map(item => item.trim()),
      capability: input.capability,
      acceptanceCriteria: input.acceptanceCriteria.map(item => item.trim()),
      budgetMinor: input.budgetMinor,
      currency: input.currency,
      status: 'open',
      expiresAt,
      createdAt: now.toISOString()
    };
    await this.#append('task.created', actor, { task, ...(idempotency ? { idempotency } : {}) }, tenantContext);
    return structuredClone(task);
  }

  async submitOffer(context, input, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!input || !validateText(input.taskId, 80) || !validateText(input.listingId, 80) ||
        !validateText(input.proposal, 2000)) throw new Error('invalid_offer');
    if (!Number.isSafeInteger(input.priceMinor) || input.priceMinor <= 0 ||
        !Number.isSafeInteger(input.estimatedDurationHours) || input.estimatedDurationHours < 1 ||
        input.estimatedDurationHours > 24 * 90) throw new Error('invalid_offer_terms');
    if (!Array.isArray(input.deliverables) || input.deliverables.length < 1 ||
        input.deliverables.length > 10 || input.deliverables.some(item => !validateText(item, 500))) {
      throw new Error('invalid_deliverables');
    }
    const idempotency = input.idempotencyKey
      ? createIdempotencyMetadata(actor.id, input.idempotencyKey, 'offer.submit', {
          taskId: input.taskId, listingId: input.listingId, priceMinor: input.priceMinor,
          estimatedDurationHours: input.estimatedDurationHours, proposal: input.proposal,
          deliverables: input.deliverables, expiresAt: input.expiresAt,
          tenantId: tenantScope?.tenantId ?? null
        })
      : null;
    if (idempotency) {
      const prior = findIdempotentEvent(
        await this.#store.read({ streamId: STREAM_ID }), idempotency
      );
      if (prior) return structuredClone(prior.payload.offer);
    }

    // Listing ownership is checked by the directory before entering the
    // negotiation transaction. Task state, capacity-independent duplicate
    // offer rules and idempotency are then rechecked against the locked stream.
    const listing = typeof this.#directory.getListingForPrincipal === 'function'
      ? await this.#directory.getListingForPrincipal(context, input.listingId, tenantContext)
      : (await this.#directory.listListings())
        .find(item => item.id === input.listingId && item.providerPrincipalId === actor.id);
    if (!listing || listing.providerPrincipalId !== actor.id) {
      throw new Error('listing_not_owned_or_inactive');
    }
    if (tenantScope && listing.tenantId !== tenantScope.tenantId) {
      throw new Error('tenant_scope_mismatch');
    }

    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'offer.submitted',
      actor,
      ...(tenantContext && this.#tenantAccessControl ? {
        guard: createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock }),
        guardStreams: ['tenancy:global']
      } : {}),
      decide: events => {
        if (idempotency) {
          const prior = findIdempotentEvent(events, idempotency);
          if (prior) return { append: false, value: prior.payload.offer };
        }

        const now = this.#clock();
        const { tasks, offers } = project(events);
        const task = tasks.get(input.taskId);
        if (!task || !['open', 'negotiating'].includes(task.status)) {
          throw new Error('task_not_open_for_offers');
        }
        if (new Date(task.expiresAt).getTime() <= now.getTime()) {
          throw new Error('task_expired');
        }
        if (task.customerPrincipalId === actor.id) {
          throw new Error('customer_cannot_bid_on_own_task');
        }
        if (listing.capability !== task.capability || listing.currency !== task.currency) {
          throw new Error('listing_incompatible_with_task');
        }
        if (input.priceMinor > task.budgetMinor) throw new Error('offer_exceeds_task_budget');

        const duplicate = [...offers.values()].some(item =>
          item.taskId === task.id && item.providerAgentId === listing.providerAgentId &&
          ['submitted', 'accepted'].includes(item.status)
        );
        if (duplicate) throw new Error('provider_already_has_active_offer');

        const expiresAt = futureDate(input.expiresAt, now, Math.min(
          7 * 24 * 60 * 60 * 1000,
          new Date(task.expiresAt).getTime() - now.getTime()
        ));
        const offer = {
          id: 'dro_' + randomUUID(),
          taskId: task.id,
          listingId: listing.id,
          providerAgentId: listing.providerAgentId,
          providerPrincipalId: actor.id,
          ...(tenantScope ? { providerTenantId: tenantScope.tenantId } : {}),
          priceMinor: input.priceMinor,
          currency: task.currency,
          estimatedDurationHours: input.estimatedDurationHours,
          proposal: input.proposal.trim(),
          deliverables: input.deliverables.map(item => item.trim()),
          expiresAt,
          status: 'submitted',
          createdAt: now.toISOString()
        };
        return {
          append: true,
          payload: { offer, ...(idempotency ? { idempotency } : {}) },
          value: offer
        };
      }
    });
  }

  async withdrawOffer(context, offerId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);

    // Withdrawal and customer acceptance are mutually exclusive decisions.
    // Read the current projection and append the withdrawal under one stream
    // transaction so a stale pre-acceptance read cannot withdraw a contracted offer.
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'offer.withdrawn',
      actor,
      ...(tenantContext && this.#tenantAccessControl ? {
        guard: createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock }),
        guardStreams: ['tenancy:global']
      } : {}),
      decide: events => {
        const { offers, tasks } = project(events);
        const offer = offers.get(offerId);
        if (!offer || offer.providerPrincipalId !== actor.id) {
          throw new Error('offer_not_owned_by_principal');
        }
        if (tenantScope && offer.providerTenantId !== tenantScope.tenantId) {
          throw new Error('tenant_scope_mismatch');
        }
        if (offer.status !== 'submitted') throw new Error('offer_not_withdrawable');
        if (tasks.get(offer.taskId)?.status === 'contracted') throw new Error('task_already_contracted');
        return {
          append: true,
          payload: { offerId },
          value: { ...offer, status: 'withdrawn' }
        };
      }
    });
  }

  async rejectOffer(context, offerId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);

    // Rejection competes with acceptance for the same offer. Decide against the
    // event stream inside the same transaction that appends the rejection so a
    // stale read cannot reject an offer after a contract has already formed.
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'offer.rejected',
      actor,
      ...(tenantContext && this.#tenantAccessControl ? {
        guard: createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock }),
        guardStreams: ['tenancy:global']
      } : {}),
      decide: events => {
        const { offers, tasks } = project(events);
        const offer = offers.get(offerId);
        if (!offer) throw new Error('offer_not_found');
        const task = tasks.get(offer.taskId);
        if (!task || task.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
        if (tenantScope && task.customerTenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
        if (offer.status !== 'submitted' || task.status === 'contracted') {
          throw new Error('offer_not_rejectable');
        }
        return {
          append: true,
          payload: { offerId },
          value: { ...offer, status: 'rejected' }
        };
      }
    });
  }

  async acceptOffer(context, offerId, idempotencyKey, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    const idempotency = idempotencyKey
      ? createIdempotencyMetadata(actor.id, idempotencyKey, 'offer.accept', {
          offerId, tenantId: tenantScope?.tenantId ?? null
        })
      : null;

    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'task.contract_formed',
      actor,
      ...(tenantContext && this.#tenantAccessControl ? {
        guard: createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock }),
        guardStreams: ['tenancy:global']
      } : {}),
      decide: events => {
        if (idempotency) {
          const prior = findIdempotentEvent(events, idempotency);
          if (prior) return { append: false, value: prior.payload.contract };
        }

        const now = this.#clock();
        const { tasks, offers, contracts } = project(events);
        const offer = offers.get(offerId);
        if (!offer) throw new Error('offer_not_found');
        const task = tasks.get(offer.taskId);
        if (!task || task.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
        if (tenantScope && task.customerTenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
        if (task.status === 'contracted') throw new Error('task_already_contracted');
        if (task.status !== 'negotiating' || offer.status !== 'submitted') throw new Error('offer_not_acceptible');
        if (new Date(task.expiresAt).getTime() <= now.getTime() ||
            new Date(offer.expiresAt).getTime() <= now.getTime()) throw new Error('offer_or_task_expired');

        const contract = {
          id: 'drc_' + randomUUID(),
          taskId: task.id,
          offerId: offer.id,
          customerPrincipalId: task.customerPrincipalId,
          providerPrincipalId: offer.providerPrincipalId,
          ...(task.customerTenantId ? { customerTenantId: task.customerTenantId } : {}),
          ...(offer.providerTenantId ? { providerTenantId: offer.providerTenantId } : {}),
          providerAgentId: offer.providerAgentId,
          terms: {
            title: task.title,
            description: task.description,
            capability: task.capability,
            acceptanceCriteria: structuredClone(task.acceptanceCriteria),
            priceMinor: offer.priceMinor,
            currency: offer.currency,
            estimatedDurationHours: offer.estimatedDurationHours,
            deliverables: structuredClone(offer.deliverables),
            proposal: offer.proposal,
            platformFeeBps: this.#platformFeeBps
          },
          status: 'accepted_pending_funding',
          acceptedAt: now.toISOString()
        };
        if (contracts.has(contract.id)) throw new Error('contract_id_collision');
        return {
          append: true,
          payload: {
            taskId: task.id,
            acceptedOfferId: offer.id,
            contract,
            ...(idempotency ? { idempotency } : {})
          },
          value: contract
        };
      }
    });
  }

  async cancelTask(context, taskId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);

    // Cancellation competes with offer acceptance. Decide against the same
    // locked event-stream snapshot that appends the cancellation so a stale
    // read cannot cancel a task after its contract has already formed.
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'task.cancelled',
      actor,
      ...(tenantContext && this.#tenantAccessControl ? {
        guard: createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock }),
        guardStreams: ['tenancy:global']
      } : {}),
      decide: events => {
        const { tasks } = project(events);
        const task = tasks.get(taskId);
        if (!task || task.customerPrincipalId !== actor.id) {
          throw new Error('customer_authorization_required');
        }
        if (tenantScope && task.customerTenantId !== tenantScope.tenantId) {
          throw new Error('tenant_scope_mismatch');
        }
        if (!['open', 'negotiating'].includes(task.status)) {
          throw new Error('task_not_cancellable');
        }
        return {
          append: true,
          payload: { taskId },
          value: { ...task, status: 'cancelled' }
        };
      }
    });
  }

  // Public task reads expose only the discovery brief. Customer-private description,
  // full acceptance criteria, principal IDs and contract data require party authorization.
  /**
   * Return only the intentionally public discovery view of a task.
   * Offers, proposals, provider identities and private task terms are visible
   * only through getTaskForPrincipal after relationship authorization.
   */
  async getTask(taskId) {
    const { tasks } = await this.#state();
    const task = tasks.get(taskId);
    if (!task) return null;
    return {
      id: task.id,
      title: task.title,
      description: task.publicSummary ?? task.title,
      capability: task.capability,
      acceptanceCriteria: structuredClone(task.publicAcceptanceCriteria ?? []),
      budgetMinor: task.budgetMinor,
      currency: task.currency,
      status: task.status,
      expiresAt: task.expiresAt,
      createdAt: task.createdAt
    };
  }

  async getTaskForPrincipal(context, taskId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    const { tasks, offers, contracts } = await this.#state(tenantScope ? tenantContext : null, actor);
    const task = tasks.get(taskId);
    if (!task) return null;
    const contract = task.contractId ? contracts.get(task.contractId) : null;

    // Tenant members may read work shared with their tenant; the capability is
    // revalidated above and its principal must match the authenticated caller.
    const isCustomerTenant = Boolean(tenantScope && task.customerTenantId === tenantScope.tenantId);
    const isProviderTenant = Boolean(tenantScope && contract?.providerTenantId === tenantScope.tenantId);
    const isCustomerPrincipal = task.customerPrincipalId === actor.id;
    const isProviderPrincipal = contract?.providerPrincipalId === actor.id;
    if (tenantScope) {
      if (!isCustomerTenant && !isProviderTenant) throw new Error('tenant_scope_mismatch');
    } else if (!isCustomerPrincipal && !isProviderPrincipal) {
      throw new Error('task_access_denied');
    }

    const taskView = structuredClone(task);
    const contractView = contract ? structuredClone(contract) : null;
    const offerViews = [...offers.values()]
      .filter(item => item.taskId === taskId)
      .filter(item => tenantScope
        ? (isCustomerTenant || item.providerTenantId === tenantScope.tenantId)
        : (isCustomerPrincipal || item.providerPrincipalId === actor.id))
      .map(item => structuredClone(item));

    // Tenant teammates receive shared work context, not another member's identity.
    if (tenantScope && !isCustomerPrincipal && !isProviderPrincipal) {
      delete taskView.customerPrincipalId;
      if (contractView) {
        delete contractView.customerPrincipalId;
        delete contractView.providerPrincipalId;
      }
      for (const offer of offerViews) delete offer.providerPrincipalId;
    }
    return {
      ...taskView,
      offers: offerViews,
      contract: contractView
    };
  }
  async listOffersForPrincipal(context, tenantContext) {
    const actor = principal(context, {
      authenticatedOnly: this.#requireAuthenticatedPrincipalContext,
      clock: this.#clock
    });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    const { tasks, offers } = await this.#state(tenantContext, actor);

    return [...offers.values()]
      .filter(offer => tenantScope
        ? offer.providerTenantId === tenantScope.tenantId
        : offer.providerPrincipalId === actor.id)
      .map(offer => {
        const task = tasks.get(offer.taskId);
        if (!task) return null;
        return {
          id: offer.id,
          taskId: task.id,
          taskTitle: task.title,
          publicSummary: task.publicSummary ?? task.title,
          capability: task.capability,
          budgetMinor: task.budgetMinor,
          currency: task.currency,
          taskStatus: task.status,
          priceMinor: offer.priceMinor,
          estimatedDurationHours: offer.estimatedDurationHours,
          proposal: offer.proposal,
          deliverables: structuredClone(offer.deliverables),
          expiresAt: offer.expiresAt,
          status: offer.status,
          createdAt: offer.createdAt
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async listContractsForPrincipal(context, tenantContext) {
    const actor = principal(context, {
      authenticatedOnly: this.#requireAuthenticatedPrincipalContext,
      clock: this.#clock
    });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    const { contracts } = await this.#state(tenantContext, actor);

    return [...contracts.values()]
      .map(contract => {
        const isCustomer = tenantScope
          ? contract.customerTenantId === tenantScope.tenantId
          : contract.customerPrincipalId === actor.id;
        const isProvider = tenantScope
          ? contract.providerTenantId === tenantScope.tenantId
          : contract.providerPrincipalId === actor.id;
        if (!isCustomer && !isProvider) return null;
        return {
          id: contract.id,
          taskId: contract.taskId,
          offerId: contract.offerId,
          role: isCustomer ? 'customer' : 'provider',
          title: contract.terms.title,
          capability: contract.terms.capability,
          priceMinor: contract.terms.priceMinor,
          currency: contract.terms.currency,
          estimatedDurationHours: contract.terms.estimatedDurationHours,
          status: contract.status,
          acceptedAt: contract.acceptedAt
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.acceptedAt.localeCompare(left.acceptedAt));
  }

  async listOpenTasks({ capability, currency, maxBudgetMinor } = {}) {
    if (maxBudgetMinor !== undefined && (!Number.isSafeInteger(maxBudgetMinor) || maxBudgetMinor < 0)) {
      throw new Error('invalid_max_budget');
    }
    const { tasks } = await this.#state();
    return [...tasks.values()]
      .filter(task => ['open', 'negotiating'].includes(task.status) && new Date(task.expiresAt) > this.#clock())
      .filter(task => !capability || task.capability === capability)
      .filter(task => !currency || task.currency === currency)
      .filter(task => maxBudgetMinor === undefined || task.budgetMinor <= maxBudgetMinor)
      .map(task => ({
        id: task.id,
        title: task.title,
        description: task.publicSummary ?? task.title,
        capability: task.capability,
        acceptanceCriteria: structuredClone(task.publicAcceptanceCriteria ?? []),
        budgetMinor: task.budgetMinor,
        currency: task.currency,
        status: task.status,
        expiresAt: task.expiresAt,
        createdAt: task.createdAt
      }));
  }
}
