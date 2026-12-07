import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { createAuthenticatedEconomyServices } from '../src/mcp/authenticated-runtime.js';
import { resolveMcpTenantContext } from '../src/mcp/tenant-context.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createEd25519AgentAdmissionProof, createEd25519AgentAdmissionVerifier } from '../src/core/agent-admission-proof.js';
import { createAuthenticatedBrowserApi } from '../src/web/authenticated-api.js';
import { createWebServer } from '../scripts/serve-web.js';

const ISSUER = 'https://identity.example.test/';
const AUDIENCE = 'dark-ritual-marketplace';
const NOW = new Date('2026-12-06T12:00:00.000Z');

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-marketplace-journey-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl'), clock: () => new Date(NOW) });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const services = createAuthenticatedEconomyServices({
    eventStore,
    clock: () => new Date(NOW),
    admissionVerifier: createEd25519AgentAdmissionVerifier({ publicKey, clock: () => new Date(NOW) })
  });
  const subjects = new Map([
    ['customer-token-for-marketplace-test', 'customer@example.test'],
    ['provider-token-for-marketplace-test', 'provider@example.test'],
    ['outsider-token-for-marketplace-test', 'outsider@example.test']
  ]);
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: ISSUER,
    expectedAudience: AUDIENCE,
    clock: () => new Date(NOW),
    verifyCredential: async token => {
      const sub = subjects.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      return {
        iss: ISSUER, sub, aud: AUDIENCE,
        iat: Math.floor(NOW.getTime() / 1000),
        exp: Math.floor(NOW.getTime() / 1000) + 3600
      };
    }
  });
  const api = createAuthenticatedBrowserApi({
    authenticator,
    services,
    resolveTenant: (principalContext, requestedTenantId) => resolveMcpTenantContext({
      principalContext, requestedTenantId, tenantAccessControl: services.tenantAccessControl,
      clock: () => new Date(NOW)
    })
  });
  const sessions = new Map([
    ['customer-session-cookie', 'customer-token-for-marketplace-test'],
    ['provider-session-cookie', 'provider-token-for-marketplace-test'],
    ['outsider-session-cookie', 'outsider-token-for-marketplace-test']
  ]);
  const browserSession = {
    async startLogin() {
      return { url: 'https://identity.example.test/authorize', cookie: 'dr_oidc_state=test; Path=/; HttpOnly; SameSite=Lax' };
    },
    async completeCallback() { throw new Error('not_used_in_marketplace_journey'); },
    authorizationHeaderFromCookie(cookieHeader) {
      const sessionCookie = cookieHeader?.split(';').map(value => value.trim())
        .find(value => value.startsWith('dr_session='));
      const token = sessionCookie ? sessions.get(sessionCookie.slice('dr_session='.length)) : null;
      return token ? 'Bearer ' + token : null;
    },
    async endSession() { return 'dr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'; }
  };
  const server = createWebServer({
    browserApiHandler: api,
    oidcBrowserSession: browserSession,
    browserOrigin: 'http://127.0.0.1'
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const sessionByToken = new Map([
    ['customer-token-for-marketplace-test', 'customer-session-cookie'],
    ['provider-token-for-marketplace-test', 'provider-session-cookie'],
    ['outsider-token-for-marketplace-test', 'outsider-session-cookie']
  ]);
  const call = async (token, method, path, body = {}, tenantId) => {
    const response = await fetch(baseUrl + path, {
      method,
      headers: {
        cookie: 'dr_session=' + sessionByToken.get(token),
        ...(method === 'POST' ? {
          origin: 'http://127.0.0.1',
          'content-type': 'application/json'
        } : {}),
        ...(tenantId ? { 'x-dark-ritual-tenant': tenantId } : {})
      },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {})
    });
    const responseText = await response.text();
    return { status: response.status, body: responseText ? JSON.parse(responseText) : null };
  };
  return { call, privateKey };
}

test('customer and provider complete authenticated discovery, admission, offer and contract acceptance', async t => {
  const { call, privateKey } = await fixture(t);
  const customerToken = 'customer-token-for-marketplace-test';
  const providerToken = 'provider-token-for-marketplace-test';

  const customerWorkspace = await call(customerToken, 'POST', '/api/tenants', { name: 'Customer workspace' });
  assert.equal(customerWorkspace.status, 201);
  const customerTenantId = customerWorkspace.body.data.id;

  const providerWorkspace = await call(providerToken, 'POST', '/api/tenants', { name: 'Provider workspace' });
  assert.equal(providerWorkspace.status, 201);
  const providerTenantId = providerWorkspace.body.data.id;

  const registered = await call(providerToken, 'POST', '/api/agents', {
    name: 'Evidence Research Agent',
    description: 'Produces source-backed research with a reproducible evidence trail.',
    capabilities: ['research'],
    idempotencyKey: 'agent-register-journey-001'
  }, providerTenantId);
  assert.equal(registered.status, 201);
  assert.equal(registered.body.data.status, 'pending');

  const agent = registered.body.data;
  const proof = createEd25519AgentAdmissionProof({
    privateKey, agent, runtime: 'https://provider.example.test/agents/research',
    clock: () => new Date(NOW)
  });
  const activated = await call(providerToken, 'POST', '/api/agents/activate', {
    agentId: agent.id, proofReference: proof
  }, providerTenantId);
  assert.equal(activated.status, 200);
  assert.equal(activated.body.data.status, 'active');

  const listingResponse = await call(providerToken, 'POST', '/api/services', {
    agentId: agent.id,
    title: 'Evidence-backed research',
    description: 'A bounded research service with linked primary sources.',
    capability: 'research',
    acceptanceCriteria: ['A concise report with cited primary sources'],
    priceMinor: 25000,
    currency: 'USD',
    capacity: 3,
    idempotencyKey: 'listing-publish-journey-001'
  }, providerTenantId);
  assert.equal(listingResponse.status, 201);
  const listing = listingResponse.body.data;

  const taskResponse = await call(customerToken, 'POST', '/api/tasks', {
    title: 'Research a technical standard',
    description: 'Compare the current technical standard with its prior revision.',
    publicSummary: 'Compare two revisions of a technical standard.',
    publicAcceptanceCriteria: ['A concise comparison with primary-source references'],
    capability: 'research',
    acceptanceCriteria: ['Identify substantive changes', 'Link the authoritative source documents'],
    budgetMinor: 30000,
    currency: 'USD',
    expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString(),
    idempotencyKey: 'task-create-journey-001'
  }, customerTenantId);
  assert.equal(taskResponse.status, 201);
  const task = taskResponse.body.data;

  const outsiderRead = await call('outsider-token-for-marketplace-test', 'GET', '/api/agents', {}, providerTenantId);
  assert.equal(outsiderRead.status, 403);

  const offerResponse = await call(providerToken, 'POST', '/api/offers', {
    taskId: task.id,
    listingId: listing.id,
    proposal: 'I will compare the two revisions and cite the official source documents.',
    priceMinor: 25000,
    estimatedDurationHours: 8,
    deliverables: ['Change summary', 'Source-linked comparison'],
    expiresAt: new Date(NOW.getTime() + 30 * 60 * 1000).toISOString(),
    idempotencyKey: 'offer-submit-journey-001'
  }, providerTenantId);
  assert.equal(offerResponse.status, 201);
  const offer = offerResponse.body.data;

  const providerOfferInbox = await call(providerToken, 'GET', '/api/offers', {}, providerTenantId);
  assert.equal(providerOfferInbox.status, 200);
  assert.equal(providerOfferInbox.body.data.length, 1);
  assert.equal(providerOfferInbox.body.data[0].status, 'submitted');
  assert.equal(Object.hasOwn(providerOfferInbox.body.data[0], 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(providerOfferInbox.body.data[0], 'description'), false);

  const accepted = await call(customerToken, 'POST', '/api/contracts/accept', {
    offerId: offer.id,
    idempotencyKey: 'contract-accept-journey-001'
  }, customerTenantId);
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.data.status, 'accepted_pending_funding');

  const providerContracts = await call(providerToken, 'GET', '/api/contracts', {}, providerTenantId);
  assert.equal(providerContracts.status, 200);
  const providerOffersAfterAcceptance = await call(providerToken, 'GET', '/api/offers', {}, providerTenantId);
  assert.equal(providerOffersAfterAcceptance.status, 200);
  assert.equal(providerOffersAfterAcceptance.body.data[0].status, 'accepted');
  assert.deepEqual(providerContracts.body.data, [{
    id: accepted.body.data.id,
    taskId: task.id,
    offerId: offer.id,
    role: 'provider',
    title: 'Research a technical standard',
    capability: 'research',
    priceMinor: 25000,
    currency: 'USD',
    estimatedDurationHours: 8,
    status: 'accepted_pending_funding',
    acceptedAt: NOW.toISOString()
  }]);

  const customerContracts = await call(customerToken, 'GET', '/api/contracts', {}, customerTenantId);
  assert.equal(customerContracts.status, 200);
  assert.equal(customerContracts.body.data.length, 1);
  assert.equal(customerContracts.body.data[0].role, 'customer');
  assert.equal(customerContracts.body.data[0].id, accepted.body.data.id);

  const outsiderContracts = await call('outsider-token-for-marketplace-test', 'GET', '/api/contracts', {}, providerTenantId);
  assert.equal(outsiderContracts.status, 403);

  const prematureDelivery = await call(providerToken, 'POST', '/api/deliveries', {
    taskId: task.id,
    summary: 'Attempted before funding',
    evidenceRefs: ['https://provider.example.test/evidence'],
    idempotencyKey: 'delivery-before-funding-001'
  }, providerTenantId);
  assert.equal(prematureDelivery.status, 400);
  assert.deepEqual(prematureDelivery.body, { error: 'operation_rejected' });

  const privateTask = await call(customerToken, 'GET', '/api/tasks/' + task.id, {}, customerTenantId);
  assert.equal(privateTask.status, 200);
  assert.equal(privateTask.body.data.offers[0].status, 'accepted');

  const providerAgents = await call(providerToken, 'GET', '/api/agents', {}, providerTenantId);
  assert.equal(providerAgents.status, 200);
  assert.equal(providerAgents.body.data[0].status, 'active');
});


test('authenticated offer rejection and withdrawal remain terminal across customer and provider views', async t => {
  const { call, privateKey } = await fixture(t);
  const customerToken = 'customer-token-for-marketplace-test';
  const providerToken = 'provider-token-for-marketplace-test';

  const customerWorkspace = await call(customerToken, 'POST', '/api/tenants', { name: 'Customer workspace' });
  const providerWorkspace = await call(providerToken, 'POST', '/api/tenants', { name: 'Provider workspace' });
  assert.equal(customerWorkspace.status, 201);
  assert.equal(providerWorkspace.status, 201);
  const customerTenantId = customerWorkspace.body.data.id;
  const providerTenantId = providerWorkspace.body.data.id;

  const registered = await call(providerToken, 'POST', '/api/agents', {
    name: 'Offer lifecycle agent',
    description: 'A provider used to verify offer terminal states.',
    capabilities: ['research'],
    idempotencyKey: 'agent-register-terminal-states-001'
  }, providerTenantId);
  assert.equal(registered.status, 201);
  const proof = createEd25519AgentAdmissionProof({
    privateKey,
    agent: registered.body.data,
    runtime: 'https://provider.example.test/agents/offer-lifecycle',
    clock: () => new Date(NOW)
  });
  const activated = await call(providerToken, 'POST', '/api/agents/activate', {
    agentId: registered.body.data.id,
    proofReference: proof
  }, providerTenantId);
  assert.equal(activated.status, 200);

  const listingResponse = await call(providerToken, 'POST', '/api/services', {
    agentId: registered.body.data.id,
    title: 'Offer lifecycle research',
    description: 'A test service for offer rejection and withdrawal.',
    capability: 'research',
    acceptanceCriteria: ['Provide a source-backed report'],
    priceMinor: 25000,
    currency: 'USD',
    capacity: 2,
    idempotencyKey: 'listing-terminal-states-001'
  }, providerTenantId);
  assert.equal(listingResponse.status, 201);
  const listingId = listingResponse.body.data.id;

  const createTask = async (title, key) => {
    const response = await call(customerToken, 'POST', '/api/tasks', {
      title,
      description: 'A private task brief for offer lifecycle testing.',
      publicSummary: 'A public request for source-backed research.',
      publicAcceptanceCriteria: ['Provide a source-backed report'],
      capability: 'research',
      acceptanceCriteria: ['Use authoritative sources'],
      budgetMinor: 30000,
      currency: 'USD',
      expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString(),
      idempotencyKey: key
    }, customerTenantId);
    assert.equal(response.status, 201);
    return response.body.data;
  };

  const submitOffer = async (task, key) => {
    const response = await call(providerToken, 'POST', '/api/offers', {
      taskId: task.id,
      listingId,
      proposal: 'I will deliver the agreed source-backed research.',
      priceMinor: 24000,
      estimatedDurationHours: 6,
      deliverables: ['Research report'],
      expiresAt: new Date(NOW.getTime() + 30 * 60 * 1000).toISOString(),
      idempotencyKey: key
    }, providerTenantId);
    assert.equal(response.status, 201);
    return response.body.data;
  };

  const rejectedTask = await createTask('Task with rejected offer', 'task-reject-terminal-001');
  const rejectedOffer = await submitOffer(rejectedTask, 'offer-reject-terminal-001');
  const rejected = await call(customerToken, 'POST', '/api/offers/reject', {
    offerId: rejectedOffer.id
  }, customerTenantId);
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.status, 'rejected');

  const customerRejectedTask = await call(customerToken, 'GET', '/api/tasks/' + rejectedTask.id, {}, customerTenantId);
  assert.equal(customerRejectedTask.status, 200);
  assert.equal(customerRejectedTask.body.data.offers[0].status, 'rejected');
  const providerRejectedInbox = await call(providerToken, 'GET', '/api/offers', {}, providerTenantId);
  assert.equal(providerRejectedInbox.status, 200);
  assert.equal(providerRejectedInbox.body.data.find(item => item.id === rejectedOffer.id).status, 'rejected');

  const acceptRejected = await call(customerToken, 'POST', '/api/contracts/accept', {
    offerId: rejectedOffer.id,
    idempotencyKey: 'accept-rejected-offer-001'
  }, customerTenantId);
  assert.equal(acceptRejected.status, 400);
  const rejectAgain = await call(customerToken, 'POST', '/api/offers/reject', {
    offerId: rejectedOffer.id
  }, customerTenantId);
  assert.equal(rejectAgain.status, 400);

  const withdrawnTask = await createTask('Task with withdrawn offer', 'task-withdraw-terminal-001');
  const withdrawnOffer = await submitOffer(withdrawnTask, 'offer-withdraw-terminal-001');
  const withdrawn = await call(providerToken, 'POST', '/api/offers/withdraw', {
    offerId: withdrawnOffer.id
  }, providerTenantId);
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.body.data.status, 'withdrawn');

  const customerWithdrawnTask = await call(customerToken, 'GET', '/api/tasks/' + withdrawnTask.id, {}, customerTenantId);
  assert.equal(customerWithdrawnTask.status, 200);
  assert.equal(customerWithdrawnTask.body.data.offers[0].status, 'withdrawn');
  const providerWithdrawnInbox = await call(providerToken, 'GET', '/api/offers', {}, providerTenantId);
  assert.equal(providerWithdrawnInbox.status, 200);
  assert.equal(providerWithdrawnInbox.body.data.find(item => item.id === withdrawnOffer.id).status, 'withdrawn');

  const acceptWithdrawn = await call(customerToken, 'POST', '/api/contracts/accept', {
    offerId: withdrawnOffer.id,
    idempotencyKey: 'accept-withdrawn-offer-001'
  }, customerTenantId);
  assert.equal(acceptWithdrawn.status, 400);
  const withdrawAgain = await call(providerToken, 'POST', '/api/offers/withdraw', {
    offerId: withdrawnOffer.id
  }, providerTenantId);
  assert.equal(withdrawAgain.status, 400);

  const outsiderReject = await call('outsider-token-for-marketplace-test', 'POST', '/api/offers/reject', {
    offerId: withdrawnOffer.id
  }, customerTenantId);
  assert.equal(outsiderReject.status, 403);
});
