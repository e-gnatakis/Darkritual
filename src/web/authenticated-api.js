/**
 * DARK RITUAL MODULE
 * Provider-neutral authenticated browser API. Credential verification and
 * tenant membership resolution are injected by the trusted host boundary.
 * Browser-supplied identity and tenant fields are never accepted as authority.
 */
const MAX_BODY_BYTES = 64 * 1024;
const TENANT_ID_PATTERN = /^ten_[a-f0-9]{32}$/;

const ROUTES = Object.freeze({
  'POST /api/tenants': {
    status: 201,
    invoke: (services, principal, body) => services.tenantAccessControl.createTenant(principal, body.name),
    fields: ['name'],
    tenant: false
  },
  'POST /api/agents': {
    status: 201, invoke: (services, principal, body, tenant) => services.directory.registerAgent(principal, body, tenant),
    fields: ['name', 'description', 'capabilities', 'idempotencyKey'], tenant: true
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
  }
});

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function pickFields(source, fields) {
  const result = Object.create(null);
  for (const field of fields) {
    if (Object.hasOwn(source, field)) result[field] = source[field];
  }
  return result;
}

function response(status, body) {
  return Object.freeze({ status, body: Object.freeze(body) });
}

/**
 * Create a request handler for the marketplace's authenticated write routes.
 * Input is a normalized HTTP request: {method, path, headers, body}.
 */
export function createAuthenticatedBrowserApi({
  authenticator,
  services,
  resolveTenant
} = {}) {
  if (!authenticator || typeof authenticator.authenticateAuthorizationHeader !== 'function' ||
      !services || !services.directory || !services.negotiation ||
      !services.tenantAccessControl ||
      typeof services.directory.registerAgent !== 'function' ||
      typeof services.directory.publishListing !== 'function' ||
      typeof services.negotiation.createTask !== 'function' ||
      typeof services.negotiation.submitOffer !== 'function' ||
      typeof services.negotiation.acceptOffer !== 'function' ||
      typeof services.tenantAccessControl.createTenant !== 'function' ||
      typeof resolveTenant !== 'function') {
    throw new TypeError('invalid_authenticated_browser_api_configuration');
  }

  return async function handleBrowserApiRequest(request) {
    if (!request || typeof request !== 'object' ||
        typeof request.method !== 'string' || typeof request.path !== 'string' ||
        !isPlainRecord(request.headers) || !isPlainRecord(request.body)) {
      return response(400, { error: 'invalid_request' });
    }
    const route = ROUTES[request.method.toUpperCase() + ' ' + request.path];
    if (!route) return response(404, { error: 'not_found' });

    const authorization = request.headers.authorization;
    let principal;
    try {
      principal = await authenticator.authenticateAuthorizationHeader(authorization);
    } catch {
      return response(401, { error: 'authentication_required' });
    }

    const serializedLength = Buffer.byteLength(JSON.stringify(request.body), 'utf8');
    if (serializedLength > MAX_BODY_BYTES) return response(413, { error: 'request_too_large' });

    const body = pickFields(request.body, route.fields);
    if (route.fields.some(field => Object.hasOwn(request.body, field) &&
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
      if (!tenant || typeof tenant !== 'object') {
        return response(403, { error: 'tenant_access_denied' });
      }
    }

    try {
      const result = await route.invoke(services, principal, body, tenant);
      return response(route.status, { data: result });
    } catch (error) {
      const message = typeof error?.message === 'string' ? error.message : '';
      const forbidden = new Set([
        'agent_not_owned_by_principal', 'listing_not_owned_by_principal',
        'tenant_principal_mismatch', 'tenant_scope_mismatch',
        'tenant_membership_required', 'tenant_role_insufficient'
      ]);
      if (forbidden.has(message)) return response(403, { error: 'forbidden' });
      return response(400, { error: 'operation_rejected' });
    }
  };
}
