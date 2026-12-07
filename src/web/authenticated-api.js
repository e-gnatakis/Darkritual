/**
 * DARK RITUAL MODULE
 * Provider-neutral authenticated browser API. Credential verification and
 * tenant membership resolution are injected by the trusted host boundary.
 * Browser-supplied identity and tenant fields are never accepted as authority.
 */
const MAX_BODY_BYTES = 64 * 1024;
const TENANT_ID_PATTERN = /^ten_[a-f0-9]{32}$/;
const TASK_ID_PATTERN = /^drt_[a-f0-9-]{36}$/;

const ROUTES = Object.freeze({
  'GET /api/tenants': {
    invoke: (services, principal) => services.tenantAccessControl.listTenants(principal),
    tenant: false
  },
  'GET /api/contracts': {
    invoke: (services, principal, _body, tenant) => services.negotiation.listContractsForPrincipal(principal, tenant),
    tenant: true
  },
  'GET /api/offers': {
    invoke: (services, principal, _body, tenant) => services.negotiation.listOffersForPrincipal(principal, tenant),
    tenant: true
  },
  'GET /api/agents': {
    invoke: (services, principal, _body, tenant) => services.directory.listAgents({
      includeInactive: true, tenantContext: tenant, principalContext: principal
    }),
    tenant: true
  },
  'POST /api/tenants': {
    status: 201,
    invoke: (services, principal, body) => services.tenantAccessControl.createTenant(principal, body.name),
    fields: ['name'], tenant: false
  },
  'POST /api/agents': {
    status: 201, invoke: (services, principal, body, tenant) => services.directory.registerAgent(principal, body, tenant),
    fields: ['name', 'description', 'capabilities', 'idempotencyKey'], tenant: true
  },
  'POST /api/agents/activate': {
    status: 200,
    invoke: (services, principal, body, tenant) => services.directory.activateAgent(principal, body.agentId, body.proofReference, tenant),
    fields: ['agentId', 'proofReference'], tenant: true
  },
  'POST /api/services': {
    status: 201, invoke: (services, principal, body, tenant) => services.directory.publishListing(principal, body, tenant),
    fields: ['agentId', 'title', 'description', 'capability', 'acceptanceCriteria', 'priceMinor', 'currency', 'capacity', 'idempotencyKey'], tenant: true
  },
  'POST /api/tasks': {
    status: 201, invoke: (services, principal, body, tenant) => services.negotiation.createTask(principal, body, tenant),
    fields: ['title', 'description', 'publicSummary', 'publicAcceptanceCriteria', 'capability', 'acceptanceCriteria', 'budgetMinor', 'currency', 'expiresAt', 'idempotencyKey'], tenant: true
  },
  'POST /api/offers': {
    status: 201, invoke: (services, principal, body, tenant) => services.negotiation.submitOffer(principal, body, tenant),
    fields: ['taskId', 'listingId', 'proposal', 'priceMinor', 'estimatedDurationHours', 'deliverables', 'expiresAt', 'idempotencyKey'], tenant: true
  },
  'POST /api/contracts/accept': {
    status: 201,
    invoke: (services, principal, body, tenant) => services.negotiation.acceptOffer(principal, body.offerId, body.idempotencyKey, tenant),
    fields: ['offerId', 'idempotencyKey'], tenant: true
  },
  'POST /api/offers/reject': {
    status: 200,
    invoke: (services, principal, body, tenant) => services.negotiation.rejectOffer(principal, body.offerId, tenant),
    fields: ['offerId'], tenant: true
  },
  'POST /api/offers/withdraw': {
    status: 200,
    invoke: (services, principal, body, tenant) => services.negotiation.withdrawOffer(principal, body.offerId, tenant),
    fields: ['offerId'], tenant: true
  },
  'POST /api/deliveries': {
    status: 201,
    invoke: (services, principal, body, tenant) => services.delivery.submitDelivery(principal, body.taskId, body, tenant),
    fields: ['taskId', 'summary', 'evidenceRefs', 'idempotencyKey'], tenant: true
  },
  'POST /api/deliveries/revision': {
    status: 200,
    invoke: (services, principal, body, tenant) => services.delivery.requestRevision(principal, body.taskId, body.reason, body.idempotencyKey, tenant),
    fields: ['taskId', 'reason', 'idempotencyKey'], tenant: true
  },
  'POST /api/deliveries/accept': {
    status: 200,
    invoke: (services, principal, body, tenant) => services.delivery.acceptDelivery(principal, body.taskId, body.idempotencyKey, tenant),
    fields: ['taskId', 'idempotencyKey'], tenant: true
  }
});

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function pickFields(source, fields) {
  const result = Object.create(null);
  for (const field of fields) if (Object.hasOwn(source, field)) result[field] = source[field];
  return result;
}
function response(status, body) {
  return Object.freeze({ status, body: Object.freeze(body) });
}

/** Create a request handler for normalized authenticated HTTP requests. */
export function createAuthenticatedBrowserApi({ authenticator, services, resolveTenant } = {}) {
  if (!authenticator || typeof authenticator.authenticateAuthorizationHeader !== 'function' ||
      !services || !services.directory || !services.negotiation || !services.delivery ||
      !services.tenantAccessControl ||
      typeof services.directory.registerAgent !== 'function' ||
      typeof services.directory.activateAgent !== 'function' ||
      typeof services.directory.publishListing !== 'function' ||
      typeof services.directory.listAgents !== 'function' ||
      typeof services.negotiation.listContractsForPrincipal !== 'function' ||
      typeof services.negotiation.listOffersForPrincipal !== 'function' ||
      typeof services.negotiation.createTask !== 'function' ||
      typeof services.negotiation.submitOffer !== 'function' ||
      typeof services.negotiation.acceptOffer !== 'function' ||
      typeof services.negotiation.rejectOffer !== 'function' ||
      typeof services.negotiation.withdrawOffer !== 'function' ||
      typeof services.delivery.submitDelivery !== 'function' ||
      typeof services.delivery.requestRevision !== 'function' ||
      typeof services.delivery.acceptDelivery !== 'function' ||
      typeof services.delivery.getTaskForPrincipal !== 'function' ||
      typeof services.tenantAccessControl.createTenant !== 'function' ||
      typeof services.tenantAccessControl.listTenants !== 'function' ||
      typeof resolveTenant !== 'function') {
    throw new TypeError('invalid_authenticated_browser_api_configuration');
  }

  return async function handleBrowserApiRequest(request) {
    if (!request || typeof request !== 'object' ||
        typeof request.method !== 'string' || typeof request.path !== 'string' ||
        !isPlainRecord(request.headers) ||
        (request.body !== undefined && !isPlainRecord(request.body))) {
      return response(400, { error: 'invalid_request' });
    }
    const method = request.method.toUpperCase();
    const bodyInput = request.body ?? {};
    let route = ROUTES[method + ' ' + request.path];
    let dynamicTaskId = null;
    if (!route && method === 'GET') {
      const match = TASK_ID_PATTERN.exec(request.path.match(/^\/api\/tasks\/([^/]+)$/)?.[1] ?? '');
      if (match) {
        dynamicTaskId = match[0];
        route = {
          tenant: true,
          invoke: async (svc, principal, _body, tenant) => {
            const task = await svc.negotiation.getTaskForPrincipal(principal, dynamicTaskId, tenant);
            if (!task) return null;
            if (!task.contract) return { ...task, delivery: null, dispute: null };
            const deliveryTask = await svc.delivery.getTaskForPrincipal(principal, dynamicTaskId, tenant);
            if (!deliveryTask) return null;
            return {
              ...task,
              delivery: deliveryTask.delivery ?? null,
              dispute: deliveryTask.dispute ?? null
            };
          }
        };
      }
    }
    if (!route) return response(404, { error: 'not_found' });

    let principal;
    try {
      principal = await authenticator.authenticateAuthorizationHeader(request.headers.authorization);
    } catch {
      return response(401, { error: 'authentication_required' });
    }

    if (Buffer.byteLength(JSON.stringify(bodyInput), 'utf8') > MAX_BODY_BYTES) {
      return response(413, { error: 'request_too_large' });
    }
    const body = route.fields ? pickFields(bodyInput, route.fields) : bodyInput;
    if (route.fields?.some(field => Object.hasOwn(bodyInput, field) &&
        (body[field] === undefined || typeof body[field] === 'function'))) {
      return response(400, { error: 'invalid_request_body' });
    }

    let tenant = null;
    if (route.tenant) {
      const tenantId = request.headers['x-dark-ritual-tenant'];
      if (typeof tenantId !== 'string' || !TENANT_ID_PATTERN.test(tenantId)) {
        return response(400, { error: 'tenant_selection_required' });
      }
      try {
        tenant = await resolveTenant(principal, tenantId);
      } catch {
        return response(403, { error: 'tenant_access_denied' });
      }
      if (!tenant || typeof tenant !== 'object') return response(403, { error: 'tenant_access_denied' });
    }

    try {
      const result = await route.invoke(services, principal, body, tenant);
      if (result === null || result === undefined) return response(404, { error: 'not_found' });
      return response(route.status ?? 200, { data: result });
    } catch (error) {
      const message = typeof error?.message === 'string' ? error.message : '';
      const forbidden = new Set([
        'agent_not_owned_by_principal', 'listing_not_owned_by_principal',
        'tenant_principal_mismatch', 'tenant_scope_mismatch',
        'tenant_membership_required', 'tenant_role_insufficient',
        'customer_authorization_required', 'provider_authorization_required',
        'task_party_authorization_required', 'task_access_denied',
        'customer_cannot_bid_on_own_task', 'neutral_resolver_authorization_required'
      ]);
      if (forbidden.has(message)) return response(403, { error: 'forbidden' });
      return response(400, { error: 'operation_rejected' });
    }
  };
}
