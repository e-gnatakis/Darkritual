/**
 * DARK RITUAL MODULE
 * Event-sourced tenant membership and role authorization.
 *
 * Tenant contexts are opaque process-local capabilities. Never accept tenant
 * IDs or role claims from request bodies as proof of membership.
 */
import { requirePrincipalContext } from './principal-context.js';

const STREAM_ID = 'tenancy:global';
const TENANT_CONTEXTS = new WeakSet();
const ROLES = Object.freeze(['viewer', 'member', 'admin', 'owner']);
const ROLE_RANK = Object.freeze({ viewer: 0, member: 1, admin: 2, owner: 3 });

function project(events) {
  const tenants = new Map();
  const memberships = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'tenant.created') {
      tenants.set(data.tenant.id, data.tenant);
      memberships.set(data.tenant.id, new Map([[data.ownerPrincipalId, {
        principalId: data.ownerPrincipalId, role: 'owner', status: 'active', version: 1
      }]]));
    } else if (event.type === 'tenant.member_granted') {
      const members = memberships.get(data.tenantId);
      if (members) {
        const previous = members.get(data.memberPrincipalId);
        members.set(data.memberPrincipalId, {
          principalId: data.memberPrincipalId,
          role: data.role,
          status: 'active',
          version: (previous?.version ?? 0) + 1
        });
      }
    } else if (event.type === 'tenant.member_revoked') {
      const members = memberships.get(data.tenantId);
      const member = members?.get(data.memberPrincipalId);
      if (member) members.set(data.memberPrincipalId, {
        ...member, status: 'revoked', version: member.version + 1
      });
    }
  }
  return { tenants, memberships };
}

function validName(value) {
  return typeof value === 'string' && value.trim().length >= 2 &&
    value.trim().length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);
}

function tenantId() {
  return 'ten_' + globalThis.crypto.randomUUID().replaceAll('-', '');
}

/**
 * Tenant membership service. In strict mode every operation requires a
 * cryptographically authenticated principal context from the auth module.
 */
export class TenantAccessControl {
  #store;
  #clock;
  #strict;

  constructor({ eventStore, clock = () => new Date(), requireAuthenticatedPrincipalContext = false } = {}) {
    if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.read !== 'function' ||
        typeof eventStore.transact !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (typeof clock !== 'function' || typeof requireAuthenticatedPrincipalContext !== 'boolean') {
      throw new TypeError('invalid_tenant_access_configuration');
    }
    this.#store = eventStore;
    this.#clock = clock;
    this.#strict = requireAuthenticatedPrincipalContext;
  }

  #actor(context) {
    return requirePrincipalContext(context, {
      authenticatedOnly: this.#strict,
      clock: this.#clock
    });
  }

  async #state() {
    return project(await this.#store.read({ streamId: STREAM_ID }));
  }

  async #append(type, actor, payload) {
    const events = await this.#store.read({ streamId: STREAM_ID });
    return this.#store.append({
      streamId: STREAM_ID,
      expectedVersion: events.at(-1)?.version ?? 0,
      type,
      actor,
      payload
    });
  }

  async createTenant(context, name) {
    const actor = this.#actor(context);
    if (!validName(name)) throw new Error('invalid_tenant_name');
    const tenant = Object.freeze({
      id: tenantId(),
      name: name.trim(),
      createdAt: this.#clock().toISOString()
    });
    await this.#append('tenant.created', actor, {
      tenant, ownerPrincipalId: actor.id
    });
    return structuredClone(tenant);
  }

  async grantMembership(context, tenantIdValue, memberPrincipalId, role) {
    const actor = this.#actor(context);
    if (typeof tenantIdValue !== 'string' || !/^ten_[a-f0-9]{32}$/.test(tenantIdValue) ||
        typeof memberPrincipalId !== 'string' || memberPrincipalId.trim().length < 3 ||
        memberPrincipalId.length > 128 || !ROLES.includes(role)) {
      throw new Error('invalid_tenant_membership');
    }

    // Authorization and membership mutation share one journal lock. This prevents
    // stale membership snapshots from authorizing concurrent role changes.
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'tenant.member_granted',
      actor,
      decide: events => {
        const { tenants, memberships } = project(events);
        if (!tenants.has(tenantIdValue)) throw new Error('tenant_not_found');
        const members = memberships.get(tenantIdValue);
        const actorMembership = members.get(actor.id);
        if (!actorMembership || actorMembership.status !== 'active' ||
            !['owner', 'admin'].includes(actorMembership.role)) {
          throw new Error('tenant_membership_admin_required');
        }
        if (actorMembership.role === 'admin' && ROLE_RANK[role] >= ROLE_RANK.admin) {
          throw new Error('tenant_owner_authorization_required');
        }
        const existing = members.get(memberPrincipalId);
        if (existing?.status === 'active' && existing.role === 'owner' && role !== 'owner') {
          throw new Error('tenant_owner_demotion_requires_transfer');
        }
        return {
          append: true,
          payload: { tenantId: tenantIdValue, memberPrincipalId, role },
          value: { tenantId: tenantIdValue, principalId: memberPrincipalId, role, status: 'active' }
        };
      }
    });
  }

  async revokeMembership(context, tenantIdValue, memberPrincipalId) {
    const actor = this.#actor(context);
    if (typeof tenantIdValue !== 'string' || !/^ten_[a-f0-9]{32}$/.test(tenantIdValue) ||
        typeof memberPrincipalId !== 'string' || memberPrincipalId.trim().length < 3 ||
        memberPrincipalId.length > 128) {
      throw new Error('invalid_tenant_membership');
    }

    // The final-owner invariant is checked against the exact event snapshot
    // that is appended, under the same exclusive transaction lock.
    return this.#store.transact({
      streamId: STREAM_ID,
      type: 'tenant.member_revoked',
      actor,
      decide: events => {
        const { tenants, memberships } = project(events);
        if (!tenants.has(tenantIdValue)) throw new Error('tenant_not_found');
        const members = memberships.get(tenantIdValue);
        const actorMembership = members.get(actor.id);
        const target = members.get(memberPrincipalId);
        if (!actorMembership || actorMembership.status !== 'active' ||
            !['owner', 'admin'].includes(actorMembership.role)) {
          throw new Error('tenant_membership_admin_required');
        }
        if (!target || target.status !== 'active') throw new Error('tenant_member_not_found');
        if (actorMembership.role === 'admin' && ROLE_RANK[target.role] >= ROLE_RANK.admin) {
          throw new Error('tenant_owner_authorization_required');
        }
        if (target.role === 'owner' &&
            [...members.values()].filter(item => item.status === 'active' && item.role === 'owner').length <= 1) {
          throw new Error('cannot_revoke_last_tenant_owner');
        }
        return {
          append: true,
          payload: { tenantId: tenantIdValue, memberPrincipalId },
          value: { tenantId: tenantIdValue, principalId: memberPrincipalId, status: 'revoked' }
        };
      }
    });
  }

  async getTenantContext(context, tenantIdValue) {
    const actor = this.#actor(context);
    const { tenants, memberships } = await this.#state();
    const tenant = tenants.get(tenantIdValue);
    const membership = memberships.get(tenantIdValue)?.get(actor.id);
    if (!tenant || !membership || membership.status !== 'active') {
      throw new Error('tenant_access_denied');
    }
    const scoped = Object.freeze({
      type: 'tenant_principal',
      principalId: actor.id,
      tenantId: tenant.id,
      role: membership.role,
      membershipVersion: membership.version,
      expiresAt: context.expiresAt ?? null
    });
    TENANT_CONTEXTS.add(scoped);
    return scoped;
  }

  /**
   * Revalidate a previously minted tenant capability against current membership
   * state. Service boundaries should await this on every private operation so
   * revocation or role changes take effect immediately on this process.
   */
  async assertCurrentTenantContext(context, {
    tenantId: expectedTenantId,
    minimumRole = 'viewer'
  } = {}) {
    const scoped = assertTenantContext(context, {
      tenantId: expectedTenantId,
      minimumRole,
      clock: this.#clock
    });
    const { tenants, memberships } = await this.#state();
    const membership = memberships.get(scoped.tenantId)?.get(scoped.principalId);
    if (!tenants.has(scoped.tenantId) || !membership || membership.status !== 'active') {
      throw new Error('tenant_access_denied');
    }
    if (membership.role !== scoped.role || membership.version !== scoped.membershipVersion) {
      throw new Error('tenant_context_stale');
    }
    if (ROLE_RANK[membership.role] < ROLE_RANK[minimumRole]) {
      throw new Error('tenant_role_insufficient');
    }
    return scoped;
  }

  async listTenants(context) {
    const actor = this.#actor(context);
    const { tenants, memberships } = await this.#state();
    return [...tenants.values()]
      .filter(tenant => memberships.get(tenant.id)?.get(actor.id)?.status === 'active')
      .map(tenant => structuredClone(tenant));
  }
}

/**
 * Enforce a tenant-scoped capability at a service boundary. The capability
 * must be minted by TenantAccessControl; caller-supplied tenantId/role fields
 * are never sufficient. Minimum role is checked on every use.
 */
export function assertTenantContext(context, {
  tenantId: expectedTenantId,
  minimumRole = 'viewer',
  clock = () => new Date()
} = {}) {
  if (!context || typeof context !== 'object' || !TENANT_CONTEXTS.has(context)) {
    throw new Error('tenant_context_required');
  }
  if (!ROLES.includes(minimumRole)) throw new Error('invalid_tenant_role');
  if (context.tenantId !== expectedTenantId) throw new Error('tenant_scope_mismatch');
  if (context.expiresAt !== null) {
    const expiresAt = Date.parse(context.expiresAt);
    const now = clock();
    if (!Number.isFinite(expiresAt) || !(now instanceof Date) ||
        !Number.isFinite(now.getTime()) || now.getTime() >= expiresAt) {
      throw new Error('tenant_context_expired');
    }
  }
  if (ROLE_RANK[context.role] < ROLE_RANK[minimumRole]) {
    throw new Error('tenant_role_insufficient');
  }
  return context;
}

export function isTenantContext(context) {
  return Boolean(context && typeof context === 'object' && TENANT_CONTEXTS.has(context));
}

/**
 * Build a synchronous event-store guard for a module-minted tenant capability.
 * It rechecks expiry, principal binding, membership status, role and membership
 * version against the exact tenancy journal snapshot held by the write lock.
 */
export function createTenantMutationGuard(context, {
  principalId,
  minimumRole = 'member',
  clock = () => new Date()
} = {}) {
  if (!context || typeof context !== 'object' || !TENANT_CONTEXTS.has(context)) {
    throw new Error('tenant_context_required');
  }
  if (typeof principalId !== 'string' || context.principalId !== principalId) {
    throw new Error('tenant_principal_mismatch');
  }
  if (!ROLES.includes(minimumRole) || typeof clock !== 'function') {
    throw new Error('invalid_tenant_authorization_guard');
  }
  const expectedTenantId = context.tenantId;
  return snapshot => {
    const events = snapshot?.[STREAM_ID];
    if (!Array.isArray(events)) throw new Error('tenant_authorization_snapshot_required');
    const scoped = assertTenantContext(context, {
      tenantId: expectedTenantId,
      minimumRole,
      clock
    });
    const { tenants, memberships } = project(events);
    const membership = memberships.get(scoped.tenantId)?.get(scoped.principalId);
    if (!tenants.has(scoped.tenantId) || !membership || membership.status !== 'active') {
      throw new Error('tenant_access_denied');
    }
    if (membership.role !== scoped.role || membership.version !== scoped.membershipVersion) {
      throw new Error('tenant_context_stale');
    }
    if (ROLE_RANK[membership.role] < ROLE_RANK[minimumRole]) {
      throw new Error('tenant_role_insufficient');
    }
    return true;
  };
}
