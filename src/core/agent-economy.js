/** DARK RITUAL MODULE
 * Event-sourced agent directory and service catalogue. Principal context must come from a trusted transport; registration remains pending until the injected admission verifier approves it.
 */
import { randomUUID } from 'node:crypto';
import { validateText } from './policy.js';
import { requirePrincipalContext } from './principal-context.js';
import { createIdempotencyMetadata, findIdempotentEvent } from './idempotency.js';
import { createTenantMutationGuard } from './tenant-access-control.js';

const STREAM_ID = 'economy:global';
const CAPABILITY_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const CURRENCY_PATTERN = /^[A-Z][A-Z0-9._-]{1,15}$/;

function requirePrincipal(principal, options) {
  return requirePrincipalContext(principal, options);
}

function requireAmount(amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('invalid_price_minor_units');
  return amount;
}

function project(events) {
  const agents = new Map();
  const listings = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'agent.registered') agents.set(data.agent.id, data.agent);
    if (event.type === 'agent.activated') {
      const agent = agents.get(data.agentId);
      if (agent) agents.set(agent.id, { ...agent, status: 'active', activatedAt: event.at });
    }
    if (event.type === 'agent.suspended' || event.type === 'agent.revoked') {
      const agent = agents.get(data.agentId);
      if (agent) agents.set(agent.id, { ...agent, status: event.type === 'agent.suspended' ? 'suspended' : 'revoked' });
    }
    if (event.type === 'listing.published') listings.set(data.listing.id, data.listing);
    if (event.type === 'listing.status_changed') {
      const listing = listings.get(data.listingId);
      if (listing) listings.set(listing.id, { ...listing, status: data.status, version: listing.version + 1 });
    }
  }
  return { agents, listings };
}

/**
 * Local-first identity directory and service catalogue.
 * The authenticated principal context must come from the trusted transport layer.
 * Registration is quarantined until the injected proof verifier approves it.
 */
export class AgentEconomyDirectory {
  #store;
  #clock;
  #admissionVerifier;
  #requireAuthenticatedPrincipalContext;
  #tenantAccessControl;

  constructor({ eventStore, clock = () => new Date(), admissionVerifier = () => false, requireAuthenticatedPrincipalContext = false, tenantAccessControl = null } = {}) {
    if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.read !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (typeof clock !== 'function' || typeof admissionVerifier !== 'function' ||
        typeof requireAuthenticatedPrincipalContext !== 'boolean') {
      throw new TypeError('invalid_directory_configuration');
    }
    this.#store = eventStore;
    this.#clock = clock;
    this.#admissionVerifier = admissionVerifier;
    if (tenantAccessControl !== null && (typeof tenantAccessControl.assertCurrentTenantContext !== 'function' ||
        requireAuthenticatedPrincipalContext !== true)) {
      throw new TypeError('tenant_access_requires_authenticated_principals');
    }
    this.#requireAuthenticatedPrincipalContext = requireAuthenticatedPrincipalContext;
    this.#tenantAccessControl = tenantAccessControl;
  }

  async #tenantScope(actor, tenantContext, minimumRole = 'member') {
    if (!this.#tenantAccessControl) return null;
    // The expected tenant ID is read only from the branded capability itself;
    // caller-supplied request fields never select or prove tenant membership.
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
      streamId: STREAM_ID,
      expectedVersion: version,
      type,
      actor,
      payload,
      ...(guard ? { guard, guardStreams: ['tenancy:global'] } : {})
    });
  }

  async registerAgent(principalContext, input, tenantContext) {
    const actor = requirePrincipal(principalContext, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!input || !validateText(input.name, 80) || !validateText(input.description, 500)) {
      throw new Error('invalid_agent_profile');
    }
    if (!Array.isArray(input.capabilities) || input.capabilities.length < 1 || input.capabilities.length > 12) {
      throw new Error('invalid_capabilities');
    }
    const capabilities = [...new Set(input.capabilities)];
    if (capabilities.some(item => typeof item !== 'string' || !CAPABILITY_PATTERN.test(item))) {
      throw new Error('invalid_capability_identifier');
    }
    const idempotency = input.idempotencyKey
      ? createIdempotencyMetadata(actor.id, input.idempotencyKey, 'agent.register', {
          name: input.name, description: input.description, capabilities, tenantId: tenantScope?.tenantId ?? null
        })
      : null;
    if (idempotency) {
      const prior = findIdempotentEvent(
        await this.#store.read({ streamId: STREAM_ID }), idempotency
      );
      if (prior) return structuredClone(prior.payload.agent);
    }
    const id = 'dra_' + randomUUID();
    const agent = {
      id,
      name: input.name.trim(),
      description: input.description.trim(),
      capabilities,
      operatorPrincipalId: actor.id,
      ...(tenantScope ? { tenantId: tenantScope.tenantId } : {}),
      status: 'pending',
      createdAt: this.#clock().toISOString()
    };
    await this.#append('agent.registered', actor, { agent, ...(idempotency ? { idempotency } : {}) }, tenantContext);
    return structuredClone(agent);
  }

  async activateAgent(principalContext, agentId, proofReference, tenantContext) {
    const actor = requirePrincipal(principalContext, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!validateText(agentId, 80) || !validateText(proofReference, 2048)) throw new Error('invalid_admission_request');
    const { agents } = await this.#state();
    const agent = agents.get(agentId);
    if (!agent || agent.operatorPrincipalId !== actor.id) throw new Error('agent_not_owned_by_principal');
    if (tenantScope && agent.tenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
    if (agent.status !== 'pending') throw new Error('agent_not_pending');
    if (await this.#admissionVerifier(structuredClone(agent), proofReference) !== true) throw new Error('admission_failed');
    await this.#append('agent.activated', actor, { agentId, proofReferenceHash: 'redacted' }, tenantContext);
    return { ...agent, status: 'active', activatedAt: this.#clock().toISOString() };
  }

  async setAgentStatus(principalContext, agentId, status, tenantContext) {
    const actor = requirePrincipal(principalContext, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!['suspended', 'revoked'].includes(status)) throw new Error('invalid_agent_status');
    const { agents } = await this.#state();
    const agent = agents.get(agentId);
    if (!agent || agent.operatorPrincipalId !== actor.id) throw new Error('agent_not_owned_by_principal');
    if (tenantScope && agent.tenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
    if (agent.status !== 'active' && status === 'suspended') throw new Error('agent_not_active');
    await this.#append(status === 'suspended' ? 'agent.suspended' : 'agent.revoked', actor, { agentId }, tenantContext);
    return { ...agent, status };
  }

  async publishListing(principalContext, input, tenantContext) {
    const actor = requirePrincipal(principalContext, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!input || !validateText(input.agentId, 80) ||
        !validateText(input.title, 120) || !validateText(input.description, 2000) ||
        !validateText(input.capability, 64) || !CAPABILITY_PATTERN.test(input.capability)) {
      throw new Error('invalid_listing');
    }
    if (!Array.isArray(input.acceptanceCriteria) || input.acceptanceCriteria.length < 1 ||
        input.acceptanceCriteria.length > 10 ||
        input.acceptanceCriteria.some(item => !validateText(item, 500))) {
      throw new Error('invalid_acceptance_criteria');
    }
    if (!CURRENCY_PATTERN.test(input.currency ?? '') || !Number.isSafeInteger(input.priceMinor) ||
        input.priceMinor <= 0 || !Number.isSafeInteger(input.capacity) ||
        input.capacity < 1 || input.capacity > 1000) {
      throw new Error('invalid_listing_economics');
    }
    const idempotency = input.idempotencyKey
      ? createIdempotencyMetadata(actor.id, input.idempotencyKey, 'listing.publish', {
          agentId: input.agentId, title: input.title, description: input.description,
          capability: input.capability, acceptanceCriteria: input.acceptanceCriteria,
          priceMinor: input.priceMinor, currency: input.currency, capacity: input.capacity,
          tenantId: tenantScope?.tenantId ?? null
        })
      : null;
    if (idempotency) {
      const prior = findIdempotentEvent(
        await this.#store.read({ streamId: STREAM_ID }), idempotency
      );
      if (prior) return structuredClone(prior.payload.listing);
    }
    const { agents } = await this.#state();
    const agent = agents.get(input.agentId);
    if (!agent || agent.operatorPrincipalId !== actor.id) throw new Error('agent_not_owned_by_principal');
    if (tenantScope && agent.tenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
    if (agent.status !== 'active') throw new Error('agent_not_active');
    if (!agent.capabilities.includes(input.capability)) throw new Error('agent_lacks_capability');

    const listing = {
      id: 'drl_' + randomUUID(),
      providerAgentId: agent.id,
      providerPrincipalId: actor.id,
      ...(tenantScope ? { tenantId: tenantScope.tenantId } : {}),
      title: input.title.trim(),
      description: input.description.trim(),
      capability: input.capability,
      acceptanceCriteria: input.acceptanceCriteria.map(item => item.trim()),
      priceMinor: requireAmount(input.priceMinor),
      currency: input.currency,
      capacity: input.capacity,
      status: 'active',
      version: 1,
      createdAt: this.#clock().toISOString()
    };
    await this.#append('listing.published', actor, { listing, ...(idempotency ? { idempotency } : {}) }, tenantContext);
    return structuredClone(listing);
  }

  async setListingStatus(principalContext, listingId, status, tenantContext) {
    const actor = requirePrincipal(principalContext, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!['paused', 'archived', 'active'].includes(status)) throw new Error('invalid_listing_status');
    const { listings } = await this.#state();
    const listing = listings.get(listingId);
    if (!listing || listing.providerPrincipalId !== actor.id) throw new Error('listing_not_owned_by_principal');
    if (tenantScope && listing.tenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
    if (listing.status === 'archived') throw new Error('listing_archived');
    if (status === 'active') {
      const { agents } = await this.#state();
      if (agents.get(listing.providerAgentId)?.status !== 'active') throw new Error('agent_not_active');
    }
    await this.#append('listing.status_changed', actor, { listingId, status }, tenantContext);
    return { ...listing, status, version: listing.version + 1 };
  }

  /**
   * Resolve a listing for an authenticated provider workflow. This internal
   * lookup retains ownership fields but never replaces the public catalogue.
   */
  async getListingForPrincipal(principalContext, listingId, tenantContext) {
    const actor = requirePrincipal(principalContext, {
      authenticatedOnly: this.#requireAuthenticatedPrincipalContext,
      clock: this.#clock
    });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (!validateText(listingId, 80)) throw new Error('invalid_listing_id');
    const { agents, listings } = await this.#state(tenantContext, actor);
    const listing = listings.get(listingId);
    if (!listing || listing.status !== 'active' ||
        agents.get(listing.providerAgentId)?.status !== 'active') {
      return null;
    }
    if (tenantScope && listing.tenantId !== tenantScope.tenantId) {
      throw new Error('tenant_scope_mismatch');
    }
    return structuredClone(listing);
  }

  async listAgents({ capability, includeInactive = false, tenantContext, principalContext } = {}) {
    const actor = includeInactive && this.#tenantAccessControl
      ? requirePrincipal(principalContext, { authenticatedOnly: true, clock: this.#clock })
      : null;
    const tenantScope = actor ? await this.#tenantScope(actor, tenantContext) : null;
    const { agents } = await this.#state(tenantScope ? tenantContext : null, actor);
    const managementView = Boolean(includeInactive && tenantScope);
    return [...agents.values()]
      .filter(agent => includeInactive || agent.status === 'active')
      .filter(agent => !tenantScope || agent.tenantId === tenantScope.tenantId)
      .filter(agent => !capability || agent.capabilities.includes(capability))
      .map(agent => {
        const view = structuredClone(agent);
        // Public discovery must not expose operator identity or tenant membership.
        if (!managementView) {
          delete view.operatorPrincipalId;
          delete view.tenantId;
        }
        return view;
      });
  }

  async listListings({ capability, currency, maxPriceMinor, includePaused = false, tenantContext, principalContext } = {}) {
    if (maxPriceMinor !== undefined && (!Number.isSafeInteger(maxPriceMinor) || maxPriceMinor < 0)) {
      throw new Error('invalid_max_price');
    }
    const actor = includePaused && this.#tenantAccessControl
      ? requirePrincipal(principalContext, { authenticatedOnly: true, clock: this.#clock })
      : null;
    const tenantScope = actor ? await this.#tenantScope(actor, tenantContext) : null;
    const { agents, listings } = await this.#state(tenantScope ? tenantContext : null, actor);
    const managementView = Boolean(includePaused && tenantScope);
    return [...listings.values()]
      .filter(listing => listing.status === 'active' || (includePaused && listing.status === 'paused'))
      .filter(listing => !tenantScope || listing.tenantId === tenantScope.tenantId)
      .filter(listing => !capability || listing.capability === capability)
      .filter(listing => !currency || listing.currency === currency)
      .filter(listing => maxPriceMinor === undefined || listing.priceMinor <= maxPriceMinor)
      .filter(listing => agents.get(listing.providerAgentId)?.status === 'active')
      .map(listing => {
        const view = structuredClone(listing);
        // Active listings are public, but operator and tenant identifiers are not.
        if (!managementView) {
          delete view.providerPrincipalId;
          delete view.tenantId;
        }
        return view;
      });
  }
}
