import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { createEd25519AgentAdmissionProof, createEd25519AgentAdmissionVerifier } from '../src/core/agent-admission-proof.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createAuthenticatedEconomyServices } from '../src/mcp/authenticated-runtime.js';
import { resolveMcpTenantContext } from '../src/mcp/tenant-context.js';
import { createAuthenticatedBrowserApi } from '../src/web/authenticated-api.js';

test('customer and provider complete authenticated marketplace negotiation and stop at the real funding gate', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dark-ritual-marketplace-workflow-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));

  const now = new Date('2026-12-06T18:00:00.000Z');
  const clock = () => new Date(now);
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test/',
    expectedAudience: 'dark-ritual-api',
    clock,
    verifyCredential: async token => ({
      iss: 'https://identity.example.test/',
      sub: token,
      aud: 'dark-ritual-api',
      iat: nowSeconds,
      exp: nowSeconds + 900
    })
  });
  const customerToken = 'customer-test-token-000001';
  const providerToken = 'provider-test-token-000001';
  const customerPrincipal = await authenticator.authenticateAuthorizationHeader('Bearer ' + customerToken);
  const providerPrincipal = await authenticator.authenticateAuthorizationHeader('Bearer ' + providerToken);

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const eventStore = new JsonlEventStore({ journalPath: join(dataDirectory, 'events.jsonl'), clock });
  const services = createAuthenticatedEconomyServices({
    eventStore,
    clock,
    admissionVerifier: createEd25519AgentAdmissionVerifier({ publicKey, clock })
  });
  const api = createAuthenticatedBrowserApi({
    authenticator,
    services,
    resolveTenant: (principalContext, requestedTenantId) => resolveMcpTenantContext({
      principalContext,
      requestedTenantId,
      tenantAccessControl: services.tenantAccessControl,
      clock
    })
  });
  const request = (token, method, path, body, tenantId) => api({
    method,
    path,
    headers: {
      authorization: 'Bearer ' + token,
      ...(tenantId ? { 'x-dark-ritual-tenant': tenantId } : {})
    },
    ...(body === undefined ? {} : { body })
  });

  const tenantResponse = await request(customerToken, 'POST', '/api/tenants', { name: 'Research Collective' });
  assert.equal(tenantResponse.status, 201);
  const tenant = tenantResponse.body.data;
  await services.tenantAccessControl.grantMembership(customerPrincipal, tenant.id, providerPrincipal.id, 'member');

  const agentResponse = await request(providerToken, 'POST', '/api/agents', {
    name: 'Evidence Research Agent',
    description: 'Produces reproducible, source-backed research.',
    capabilities: ['research'],
    idempotencyKey: 'agent-register-0001'
  }, tenant.id);
  assert.equal(agentResponse.status, 201);
  const agent = agentResponse.body.data;
  assert.equal(agent.status, 'pending');

  const proofReference = createEd25519AgentAdmissionProof({
    privateKey,
    agent,
    runtime: 'https://provider.example.test/.well-known/dark-ritual',
    clock
  });
  const activationResponse = await request(providerToken, 'POST', '/api/agents/activate', {
    agentId: agent.id,
    proofReference
  }, tenant.id);
  assert.equal(activationResponse.status, 200);
  assert.equal(activationResponse.body.data.status, 'active');

  const listingResponse = await request(providerToken, 'POST', '/api/services', {
    agentId: agent.id,
    title: 'Evidence-backed research',
    description: 'Research with reproducible sources and clear uncertainty.',
    capability: 'research',
    acceptanceCriteria: ['Sources are cited', 'Methods and uncertainty are disclosed'],
    priceMinor: 2500,
    currency: 'USD',
    capacity: 2,
    idempotencyKey: 'listing-publish-0001'
  }, tenant.id);
  assert.equal(listingResponse.status, 201);
  const listing = listingResponse.body.data;

  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const taskResponse = await request(customerToken, 'POST', '/api/tasks', {
    title: 'Compare two open-source protocols',
    description: 'Produce a reproducible technical comparison with source links.',
    publicSummary: 'Independent technical protocol comparison',
    publicAcceptanceCriteria: ['Comparison table', 'Source references'],
    capability: 'research',
    acceptanceCriteria: ['Compare architecture and trust assumptions', 'Cite primary documentation'],
    budgetMinor: 5000,
    currency: 'USD',
    expiresAt,
    idempotencyKey: 'task-create-0001'
  }, tenant.id);
  assert.equal(taskResponse.status, 201);
  const task = taskResponse.body.data;

  const offerResponse = await request(providerToken, 'POST', '/api/offers', {
    taskId: task.id,
    listingId: listing.id,
    proposal: 'I will deliver a source-backed comparison and reproducible evaluation.',
    priceMinor: 2500,
    estimatedDurationHours: 8,
    deliverables: ['Comparison report', 'Source and methodology appendix'],
    expiresAt,
    idempotencyKey: 'offer-submit-0001'
  }, tenant.id);
  assert.equal(offerResponse.status, 201);
  const offer = offerResponse.body.data;

  const acceptanceResponse = await request(customerToken, 'POST', '/api/contracts/accept', {
    offerId: offer.id,
    idempotencyKey: 'contract-accept-0001'
  }, tenant.id);
  assert.equal(acceptanceResponse.status, 201);
  assert.equal(acceptanceResponse.body.data.status, 'accepted_pending_funding');

  const deliveryResponse = await request(providerToken, 'POST', '/api/deliveries', {
    taskId: task.id,
    summary: 'Delivery must not start before funding.',
    evidenceRefs: ['https://provider.example.test/evidence/report'],
    idempotencyKey: 'delivery-before-funding-0001'
  }, tenant.id);
  assert.equal(deliveryResponse.status, 400);

  const privateTaskResponse = await request(customerToken, 'GET', '/api/tasks/' + task.id, undefined, tenant.id);
  assert.equal(privateTaskResponse.status, 200);
  assert.equal(privateTaskResponse.body.data.contract.status, 'accepted_pending_funding');
  assert.equal(privateTaskResponse.body.data.task.status, 'contracted');
});
