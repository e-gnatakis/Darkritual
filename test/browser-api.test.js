import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthenticatedBrowserApi } from '../src/web/authenticated-api.js';

function setup(overrides = {}) {
  const calls = [];
  const principalContext = Object.freeze({ type: 'principal', id: 'prn_verified_identity' });
  const tenantContext = Object.freeze({ tenantId: 'ten_0123456789abcdef0123456789abcdef' });
  const authenticator = {
    async authenticateAuthorizationHeader(value) {
      if (value !== 'Bearer verified-token') throw new Error('credential_verification_failed');
      return principalContext;
    }
  };
  const services = {
    tenantAccessControl: {
      async listTenants(context) { calls.push(['listTenants', context]); return [{ id: tenantContext.tenantId, name: 'Test' }]; },
      async createTenant(context, name) {
        calls.push(['createTenant', context, name]);
        return { id: tenantContext.tenantId, name };
      }
    },
    directory: {
      async registerAgent(context, input, tenant) {
        calls.push(['registerAgent', context, input, tenant]);
        return { id: 'dra_test', status: 'pending' };
      },
      async activateAgent(context, agentId, proofReference, tenant) {
        calls.push(['activateAgent', context, agentId, proofReference, tenant]);
        if (proofReference !== 'signed-proof') throw new Error('admission_failed');
        return { id: agentId, status: 'active' };
      },
      async publishListing(context, input, tenant) {
        calls.push(['publishListing', context, input, tenant]);
        return { id: 'drl_test', status: 'active' };
      },
      async listAgents(input) { calls.push(['listAgents', input]); return [{ id: 'dra_test', status: 'pending' }]; }
    },
    negotiation: {
      async listContractsForPrincipal(context, tenant) {
        calls.push(['listContractsForPrincipal', context, tenant]);
        return [{ id: 'drc_test', role: 'provider', status: 'accepted_pending_funding' }];
      },
      async listOffersForPrincipal(context, tenant) {
        calls.push(['listOffersForPrincipal', context, tenant]);
        return [{ id: 'dro_test', status: 'submitted' }];
      },
      async createTask(context, input, tenant) {
        calls.push(['createTask', context, input, tenant]);
        return { id: 'drt_test', status: 'open' };
      },
      async submitOffer(context, input, tenant) {
        calls.push(['submitOffer', context, input, tenant]);
        return { id: 'dro_test', status: 'submitted' };
      },
      async acceptOffer(context, offerId, idempotencyKey, tenant) {
        calls.push(['acceptOffer', context, offerId, idempotencyKey, tenant]);
        return { id: 'drc_test', status: 'accepted_pending_funding' };
      },
      async rejectOffer(context, offerId, tenant) { calls.push(['rejectOffer', context, offerId, tenant]); return { id: offerId, status: 'rejected' }; },
      async withdrawOffer(context, offerId, tenant) { calls.push(['withdrawOffer', context, offerId, tenant]); return { id: offerId, status: 'withdrawn' }; },
      async getTaskForPrincipal(context, taskId, tenant) { calls.push(['getTaskForPrincipal', context, taskId, tenant]); return { id: taskId, offers: [], contract: { id: 'drc_test' } }; }
    },
    delivery: {
      async submitDelivery(context, taskId, input, tenant) {
        calls.push(['submitDelivery', context, taskId, input, tenant]);
        return { id: 'drd_test', status: 'submitted' };
      },
      async requestRevision(context, taskId, reason, key, tenant) {
        calls.push(['requestRevision', context, taskId, reason, key, tenant]);
        return { taskId, status: 'in_progress' };
      },
      async acceptDelivery(context, taskId, key, tenant) {
        calls.push(['acceptDelivery', context, taskId, key, tenant]);
        return { taskId, status: 'accepted' };
      },
      async getTaskForPrincipal(context, taskId, tenant) {
        calls.push(['deliveryGetTaskForPrincipal', context, taskId, tenant]);
        return { id: taskId, delivery: { id: 'drd_test', status: 'submitted' }, dispute: null };
      }
    }
  };
  const api = createAuthenticatedBrowserApi({
    authenticator,
    services,
    resolveTenant: async (context, tenantId) => {
      calls.push(['resolveTenant', context, tenantId]);
      if (tenantId !== tenantContext.tenantId) throw new Error('tenant_access_denied');
      return tenantContext;
    },
    ...overrides
  });
  return { api, calls, principalContext, tenantContext };
}

test('rejects browser mutations without a verified bearer credential', async () => {
  const { api, calls } = setup();
  const response = await api({
    method: 'POST', path: '/api/tasks', headers: {},
    body: { title: 'Do work' }
  });
  assert.equal(response.status, 401);
  assert.deepEqual(response.body, { error: 'authentication_required' });
  assert.equal(calls.length, 0);
});

test('creates a tenant using only the verified request principal', async () => {
  const { api, calls, principalContext } = setup();
  const response = await api({
    method: 'POST', path: '/api/tenants',
    headers: { authorization: 'Bearer verified-token' },
    body: { name: 'Independent operators', principalId: 'prn_attacker' }
  });
  assert.equal(response.status, 201);
  assert.deepEqual(calls[0], ['createTenant', principalContext, 'Independent operators']);
});

test('registers an agent with a server-resolved tenant capability, never body identity', async () => {
  const { api, calls, principalContext, tenantContext } = setup();
  const response = await api({
    method: 'POST', path: '/api/agents',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': tenantContext.tenantId
    },
    body: {
      name: 'Research agent', description: 'Evidence-backed research',
      capabilities: ['research'], principalId: 'prn_attacker',
      tenantId: 'ten_attacker'
    }
  });
  assert.equal(response.status, 201);
  assert.deepEqual(calls[0], ['resolveTenant', principalContext, tenantContext.tenantId]);
  assert.equal(calls[1][1], principalContext);
  assert.equal(calls[1][3], tenantContext);
  assert.equal(calls[1][2].principalId, undefined);
  assert.equal(calls[1][2].tenantId, undefined);
});

test('rejects tenant-scoped writes without an authorized tenant selector', async () => {
  const { api, calls } = setup();
  const response = await api({
    method: 'POST', path: '/api/tasks',
    headers: { authorization: 'Bearer verified-token' },
    body: { title: 'Do work' }
  });
  assert.equal(response.status, 400);
  assert.deepEqual(response.body, { error: 'tenant_selection_required' });
  assert.equal(calls.length, 0);
});

test('rejects unknown browser API routes without invoking economy services', async () => {
  const { api, calls } = setup();
  const response = await api({
    method: 'POST', path: '/api/admin',
    headers: { authorization: 'Bearer verified-token' },
    body: {}
  });
  assert.equal(response.status, 404);
  assert.equal(calls.length, 0);
});


test('accepts a provider offer as the authenticated customer and preserves pending-funding state', async () => {
  const { api, calls, principalContext, tenantContext } = setup();
  const response = await api({
    method: 'POST', path: '/api/contracts/accept',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': tenantContext.tenantId
    },
    body: { offerId: 'dro_offer_1', idempotencyKey: 'accept-1', principalId: 'prn_attacker' }
  });
  assert.equal(response.status, 201);
  assert.deepEqual(response.body.data, { id: 'drc_test', status: 'accepted_pending_funding' });
  assert.deepEqual(calls[1], ['acceptOffer', principalContext, 'dro_offer_1', 'accept-1', tenantContext]);
});


test('lists only tenants belonging to the authenticated principal', async () => {
  const { api, calls, principalContext } = setup();
  const response = await api({ method: 'GET', path: '/api/tenants', headers: { authorization: 'Bearer verified-token' } });
  assert.equal(response.status, 200);
  assert.equal(response.body.data[0].id, 'ten_0123456789abcdef0123456789abcdef');
  assert.deepEqual(calls[0], ['listTenants', principalContext]);
});

test('withdraws a provider offer through the selected tenant capability', async () => {
  const f = setup();
  const response = await f.api({
    method: 'POST',
    path: '/api/offers/withdraw',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': 'ten_0123456789abcdef0123456789abcdef'
    },
    body: { offerId: 'dro_test' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, { id: 'dro_test', status: 'withdrawn' });
  assert.deepEqual(f.calls.find(call => call[0] === 'withdrawOffer'), [
    'withdrawOffer', f.principalContext, 'dro_test', f.tenantContext
  ]);
});

test('lists provider offers through the selected tenant capability', async () => {
  const f = setup();
  const response = await f.api({
    method: 'GET',
    path: '/api/offers',
    headers: { authorization: 'Bearer verified-token', 'x-dark-ritual-tenant': 'ten_0123456789abcdef0123456789abcdef' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, [{ id: 'dro_test', status: 'submitted' }]);
  assert.deepEqual(f.calls.find(call => call[0] === 'listOffersForPrincipal'), [
    'listOffersForPrincipal', f.principalContext, f.tenantContext
  ]);
});

test('withdraws a provider offer through the selected tenant capability', async () => {
  const f = setup();
  const response = await f.api({
    method: 'POST',
    path: '/api/offers/withdraw',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': 'ten_0123456789abcdef0123456789abcdef'
    },
    body: { offerId: 'dro_test' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, { id: 'dro_test', status: 'withdrawn' });
  assert.deepEqual(f.calls.find(call => call[0] === 'withdrawOffer'), [
    'withdrawOffer', f.principalContext, 'dro_test', f.tenantContext
  ]);
});

test('lists authenticated contracts through the selected tenant capability', async () => {
  const { api, calls, principalContext, tenantContext } = setup();
  const response = await api({
    method: 'GET', path: '/api/contracts',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': tenantContext.tenantId
    }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, [{
    id: 'drc_test', role: 'provider', status: 'accepted_pending_funding'
  }]);
  assert.deepEqual(calls[0], ['resolveTenant', principalContext, tenantContext.tenantId]);
  assert.deepEqual(calls[1], ['listContractsForPrincipal', principalContext, tenantContext]);
});

test('loads a private task only after server-side tenant membership resolution', async () => {
  const { api, calls, principalContext, tenantContext } = setup();
  const taskId = 'drt_12345678-1234-1234-1234-123456789abc';
  const response = await api({
    method: 'GET', path: '/api/tasks/' + taskId,
    headers: { authorization: 'Bearer verified-token', 'x-dark-ritual-tenant': tenantContext.tenantId }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data.delivery, { id: 'drd_test', status: 'submitted' });
  assert.equal(response.body.data.dispute, null);
  assert.deepEqual(calls[0], ['resolveTenant', principalContext, tenantContext.tenantId]);
  assert.deepEqual(calls[1], ['getTaskForPrincipal', principalContext, taskId, tenantContext]);
  assert.deepEqual(calls[2], ['deliveryGetTaskForPrincipal', principalContext, taskId, tenantContext]);
});

test('submits provider delivery evidence through authenticated delivery service', async () => {
  const { api, calls, principalContext, tenantContext } = setup();
  const response = await api({
    method: 'POST', path: '/api/deliveries',
    headers: { authorization: 'Bearer verified-token', 'x-dark-ritual-tenant': tenantContext.tenantId },
    body: { taskId: 'drt_12345678-1234-1234-1234-123456789abc', summary: 'Completed', evidenceRefs: ['https://example.test/evidence'], idempotencyKey: 'delivery-1' }
  });
  assert.equal(response.status, 201);
  assert.equal(calls[1][0], 'submitDelivery');
  assert.equal(calls[1][1], principalContext);
  assert.equal(calls[1][4], tenantContext);
});


test('activates a pending agent only through the authenticated tenant-scoped admission verifier', async () => {
  const { api, calls, principalContext, tenantContext } = setup();
  const response = await api({
    method: 'POST', path: '/api/agents/activate',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': tenantContext.tenantId
    },
    body: {
      agentId: 'dra_owned_agent',
      proofReference: 'signed-proof',
      principalId: 'prn_attacker',
      tenantId: 'ten_attacker'
    }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, { id: 'dra_owned_agent', status: 'active' });
  assert.deepEqual(calls[0], ['resolveTenant', principalContext, tenantContext.tenantId]);
  assert.deepEqual(calls[1], ['activateAgent', principalContext, 'dra_owned_agent', 'signed-proof', tenantContext]);
});

test('rejects invalid agent admission proofs without activating an agent', async () => {
  const { api, calls, tenantContext } = setup();
  const response = await api({
    method: 'POST', path: '/api/agents/activate',
    headers: {
      authorization: 'Bearer verified-token',
      'x-dark-ritual-tenant': tenantContext.tenantId
    },
    body: { agentId: 'dra_owned_agent', proofReference: 'forged-proof' }
  });
  assert.equal(response.status, 400);
  assert.deepEqual(response.body, { error: 'operation_rejected' });
  assert.equal(calls.filter(call => call[0] === 'activateAgent').length, 1);
});
