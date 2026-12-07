// DARK RITUAL TEST MODULE: Tests for task/offer ownership, immutable acceptance, expiry, cancellation and concurrent acceptance behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TaskNegotiation } from '../src/core/task-negotiation.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-negotiation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let now = new Date('2026-12-03T10:00:00.000Z');
  const clock = () => new Date(now);
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl'), clock });
  const directoryService = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: (_agent, proof) => proof === 'verified'
  });
  const negotiation = new TaskNegotiation({ eventStore, directory: directoryService, clock });
  const owner = { type: 'principal', id: 'provider-1' };
  const customer = { type: 'principal', id: 'customer-1' };
  const agent = await directoryService.registerAgent(owner, {
    name: 'Research agent', description: 'Research and data analysis', capabilities: ['research']
  });
  await directoryService.activateAgent(owner, agent.id, 'verified');
  const listing = await directoryService.publishListing(owner, {
    agentId: agent.id, title: 'Research report', description: 'Evidence-backed research',
    capability: 'research', acceptanceCriteria: ['Sources cited'],
    priceMinor: 4000, currency: 'USD', capacity: 3
  });
  return { negotiation, owner, customer, listing, directoryService, eventStore, clock, setNow: value => { now = new Date(value); } };
}

const taskInput = expiresAt => ({
  title: 'Research the market', description: 'Produce a short evidence-backed market report',
  capability: 'research', acceptanceCriteria: ['At least five credible sources', 'Conclusions separated from facts'],
  budgetMinor: 5000, currency: 'USD', expiresAt
});

const offerInput = (taskId, listingId, expiresAt, priceMinor = 3500) => ({
  taskId, listingId, priceMinor, estimatedDurationHours: 8,
  proposal: 'I will deliver the research with source notes and limitations.',
  deliverables: ['Markdown report', 'Source register'], expiresAt
});

test('creates a task, receives an offer and forms an immutable contract', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  const publicTask = (await f.negotiation.listOpenTasks()).find(item => item.id === task.id);
  assert.equal(publicTask.description, task.title);
  assert.deepEqual(publicTask.acceptanceCriteria, []);
  assert.equal(Object.hasOwn(publicTask, 'customerPrincipalId'), false);
  const offer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));
  const publicTaskWithOffer = await f.negotiation.getTask(task.id);
  assert.equal(publicTaskWithOffer.status, 'negotiating');
  assert.equal(Object.hasOwn(publicTaskWithOffer, 'offers'), false);
  assert.equal(Object.hasOwn(publicTaskWithOffer, 'customerPrincipalId'), false);
  assert.equal(JSON.stringify(publicTaskWithOffer).includes(offer.proposal), false);
  const contract = await f.negotiation.acceptOffer(f.customer, offer.id);
  assert.equal(contract.status, 'accepted_pending_funding');
  assert.equal(contract.terms.priceMinor, 3500);
  assert.equal((await f.negotiation.getTask(task.id)).status, 'contracted');
  assert.equal((await f.negotiation.getTaskForPrincipal(f.customer, task.id)).contract.terms.currency, 'USD');
  await assert.rejects(f.negotiation.acceptOffer(f.customer, offer.id), /task_already_contracted/);
});

test('prevents providers from bidding on own tasks and exceeding customer budget', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.owner, taskInput('2026-12-10T10:00:00.000Z'));
  await assert.rejects(f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z')), /customer_cannot_bid_on_own_task/);
  const customerTask = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  await assert.rejects(f.negotiation.submitOffer(f.owner,
    offerInput(customerTask.id, f.listing.id, '2026-12-05T10:00:00.000Z', 6000)), /offer_exceeds_task_budget/);
});

test('enforces customer/provider permissions and one offer per provider agent', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  const offer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));
  await assert.rejects(f.negotiation.acceptOffer(f.owner, offer.id), /customer_authorization_required/);
  await assert.rejects(f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z')), /provider_already_has_active_offer/);
  await assert.rejects(f.negotiation.rejectOffer(f.owner, offer.id), /customer_authorization_required/);
  await f.negotiation.withdrawOffer(f.owner, offer.id);
  const privateTask = await f.negotiation.getTaskForPrincipal(f.customer, task.id);
  assert.equal(privateTask.offers[0].status, 'withdrawn');
});

test('rejects expired and incompatible offers and supports task cancellation', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-04T10:00:00.000Z'));
  await assert.rejects(f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z')), /invalid_expiry/);
  f.setNow('2026-12-05T10:00:00.000Z');
  assert.deepEqual(await f.negotiation.listOpenTasks(), []);
  await assert.rejects(f.negotiation.acceptOffer(f.customer, 'missing'), /offer_not_found/);
  const task2 = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  await f.negotiation.cancelTask(f.customer, task2.id);
  assert.equal((await f.negotiation.getTask(task2.id)).status, 'cancelled');
});



test('serializes task cancellation against contract acceptance', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  const offer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));

  const results = await Promise.allSettled([
    f.negotiation.acceptOffer(f.customer, offer.id, 'accept-cancel-race-0001'),
    f.negotiation.cancelTask(f.customer, task.id)
  ]);
  const successful = results.filter(result => result.status === 'fulfilled');
  const rejected = results.filter(result => result.status === 'rejected');
  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);

  const privateTask = await f.negotiation.getTaskForPrincipal(f.customer, task.id);
  if (successful[0].value.status === 'accepted_pending_funding') {
    assert.equal(privateTask.status, 'contracted');
    assert.equal(privateTask.contract.id, successful[0].value.id);
    assert.equal(privateTask.offers[0].status, 'accepted');
    assert.match(rejected[0].reason.message, /task_not_cancellable/);
  } else {
    assert.equal(successful[0].value.status, 'cancelled');
    assert.equal(privateTask.status, 'cancelled');
    assert.equal(privateTask.contract, null);
    assert.notEqual(privateTask.offers[0].status, 'accepted');
    assert.match(rejected[0].reason.message, /offer_not_acceptible|task_already_contracted/);
  }

  const events = await f.eventStore.read({ streamId: 'economy:global' });
  assert.equal(events.filter(event =>
    event.type === 'task.contract_formed' || event.type === 'task.cancelled'
  ).length, 1);
});

test('serializes competing offer acceptances so only one contract can form', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  const firstOffer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));

  const secondOwner = { type: 'principal', id: 'provider-2' };
  const secondAgent = await f.directoryService.registerAgent(secondOwner, {
    name: 'Independent research agent',
    description: 'Second provider for concurrency testing',
    capabilities: ['research']
  });
  await f.directoryService.activateAgent(secondOwner, secondAgent.id, 'verified');
  const secondListing = await f.directoryService.publishListing(secondOwner, {
    agentId: secondAgent.id,
    title: 'Independent research report',
    description: 'Second provider listing',
    capability: 'research',
    acceptanceCriteria: ['Sources cited'],
    priceMinor: 3800,
    currency: 'USD',
    capacity: 2
  });
  const secondOffer = await f.negotiation.submitOffer(secondOwner,
    offerInput(task.id, secondListing.id, '2026-12-05T10:00:00.000Z', 3800));

  const results = await Promise.allSettled([
    f.negotiation.acceptOffer(f.customer, firstOffer.id, 'accept-first-0001'),
    f.negotiation.acceptOffer(f.customer, secondOffer.id, 'accept-second-0001')
  ]);
  const successful = results.filter(result => result.status === 'fulfilled');
  assert.equal(successful.length, 1);
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);

  const contract = successful[0].value;
  const privateTask = await f.negotiation.getTaskForPrincipal(f.customer, task.id);
  assert.equal(privateTask.contract.id, contract.id);
  assert.equal(privateTask.offers.filter(offer => offer.status === 'accepted').length, 1);
  assert.equal(privateTask.offers.filter(offer => offer.status === 'rejected').length, 1);
  const formedEvents = (await f.eventStore.read({ streamId: 'economy:global' }))
    .filter(event => event.type === 'task.contract_formed');
  assert.equal(formedEvents.length, 1);
});

test('serializes competing customer offer rejection and contract acceptance', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  const offer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));

  const results = await Promise.allSettled([
    f.negotiation.acceptOffer(f.customer, offer.id, 'accept-reject-race-0001'),
    f.negotiation.rejectOffer(f.customer, offer.id)
  ]);
  const successful = results.filter(result => result.status === 'fulfilled');
  const rejected = results.filter(result => result.status === 'rejected');
  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);

  const privateTask = await f.negotiation.getTaskForPrincipal(f.customer, task.id);
  if (successful[0].value.status === 'accepted_pending_funding') {
    assert.equal(privateTask.status, 'contracted');
    assert.equal(privateTask.contract.id, successful[0].value.id);
    assert.equal(privateTask.offers[0].status, 'accepted');
    assert.match(rejected[0].reason.message, /offer_not_rejectable|task_already_contracted/);
  } else {
    assert.equal(successful[0].value.status, 'rejected');
    assert.equal(privateTask.status, 'negotiating');
    assert.equal(privateTask.contract, null);
    assert.equal(privateTask.offers[0].status, 'rejected');
    assert.match(rejected[0].reason.message, /offer_not_acceptible/);
  }

  const events = await f.eventStore.read({ streamId: 'economy:global' });
  assert.equal(events.filter(event =>
    event.type === 'task.contract_formed' || event.type === 'offer.rejected'
  ).length, 1);
});

test('serializes competing provider offer withdrawal and contract acceptance', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));
  const offer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));

  const results = await Promise.allSettled([
    f.negotiation.acceptOffer(f.customer, offer.id, 'accept-withdraw-race-0001'),
    f.negotiation.withdrawOffer(f.owner, offer.id)
  ]);
  const successful = results.filter(result => result.status === 'fulfilled');
  const rejected = results.filter(result => result.status === 'rejected');
  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);

  const privateTask = await f.negotiation.getTaskForPrincipal(f.customer, task.id);
  if (successful[0].value.status === 'accepted_pending_funding') {
    assert.equal(privateTask.status, 'contracted');
    assert.equal(privateTask.contract.id, successful[0].value.id);
    assert.equal(privateTask.offers[0].status, 'accepted');
    assert.match(rejected[0].reason.message, /offer_not_withdrawable|task_already_contracted/);
  } else {
    assert.equal(successful[0].value.status, 'withdrawn');
    assert.equal(privateTask.status, 'negotiating');
    assert.equal(privateTask.contract, null);
    assert.equal(privateTask.offers[0].status, 'withdrawn');
    assert.match(rejected[0].reason.message, /offer_not_acceptible/);
  }

  const events = await f.eventStore.read({ streamId: 'economy:global' });
  assert.equal(events.filter(event =>
    event.type === 'task.contract_formed' || event.type === 'offer.withdrawn'
  ).length, 1);
});

test('serializes concurrent offers from the same provider agent', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, taskInput('2026-12-10T10:00:00.000Z'));

  const results = await Promise.allSettled([
    f.negotiation.submitOffer(f.owner, {
      ...offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'),
      idempotencyKey: 'same-provider-offer-race-0001'
    }),
    f.negotiation.submitOffer(f.owner, {
      ...offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'),
      idempotencyKey: 'same-provider-offer-race-0002'
    })
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = results.find(result => result.status === 'rejected');
  assert.match(rejected.reason.message, /provider_already_has_active_offer/);

  const privateTask = await f.negotiation.getTaskForPrincipal(f.customer, task.id);
  assert.equal(privateTask.offers.length, 1);
  assert.equal(privateTask.offers[0].status, 'submitted');
  const events = await f.eventStore.read({ streamId: 'economy:global' });
  assert.equal(events.filter(event => event.type === 'offer.submitted').length, 1);
});

test('provider offer inbox exposes own offers and only public customer context', async t => {
  const f = await fixture(t);
  const task = await f.negotiation.createTask(f.customer, {
    ...taskInput('2026-12-10T10:00:00.000Z'),
    publicSummary: 'Public research brief for provider discovery'
  });
  const offer = await f.negotiation.submitOffer(f.owner,
    offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'));

  const providerOffers = await f.negotiation.listOffersForPrincipal(f.owner);
  assert.equal(providerOffers.length, 1);
  assert.equal(providerOffers[0].id, offer.id);
  assert.equal(providerOffers[0].taskTitle, task.title);
  assert.equal(providerOffers[0].publicSummary, 'Public research brief for provider discovery');
  assert.equal(Object.hasOwn(providerOffers[0], 'description'), false);
  assert.equal(Object.hasOwn(providerOffers[0], 'customerPrincipalId'), false);
  assert.deepEqual(await f.negotiation.listOffersForPrincipal(f.customer), []);

  await f.negotiation.rejectOffer(f.customer, offer.id);
  const updatedOffers = await f.negotiation.listOffersForPrincipal(f.owner);
  assert.equal(updatedOffers[0].status, 'rejected');
});

test('task creation, offer submission and offer acceptance replay idempotently', async t => {
  const f = await fixture(t);
  const taskInputWithKey = {
    ...taskInput('2026-12-10T10:00:00.000Z'),
    publicSummary: 'Public summary only',
    publicAcceptanceCriteria: ['Public output format'],
    idempotencyKey: 'task-create-0001'
  };
  const task = await f.negotiation.createTask(f.customer, taskInputWithKey);
  const taskRetry = await f.negotiation.createTask(f.customer, taskInputWithKey);
  assert.equal(taskRetry.id, task.id);
  await assert.rejects(
    f.negotiation.createTask(f.customer, { ...taskInputWithKey, budgetMinor: 6000 }),
    /idempotency_conflict/
  );
  await assert.rejects(
    f.negotiation.createTask(f.customer, { ...taskInputWithKey, publicSummary: 'Changed public summary' }),
    /idempotency_conflict/
  );

  const offerInputWithKey = {
    ...offerInput(task.id, f.listing.id, '2026-12-05T10:00:00.000Z'),
    idempotencyKey: 'offer-submit-0001'
  };
  const offer = await f.negotiation.submitOffer(f.owner, offerInputWithKey);
  const offerRetry = await f.negotiation.submitOffer(f.owner, offerInputWithKey);
  assert.equal(offerRetry.id, offer.id);
  await assert.rejects(
    f.negotiation.submitOffer(f.owner, { ...offerInputWithKey, priceMinor: 3000 }),
    /idempotency_conflict/
  );

  const contract = await f.negotiation.acceptOffer(f.customer, offer.id, 'offer-accept-0001');
  const contractRetry = await f.negotiation.acceptOffer(f.customer, offer.id, 'offer-accept-0001');
  assert.equal(contractRetry.id, contract.id);
  await assert.rejects(
    f.negotiation.acceptOffer(f.customer, offer.id, 'offer-accept-0002'),
    /task_already_contracted/
  );
});


test('tenant-aware negotiation permits cross-tenant hiring but protects private task and contract data', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-negotiation-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directoryPath, 'economy.jsonl') });
  const now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const issuer = 'https://identity.example.test';
  const audience = 'dark-ritual-service';
  const credentials = new Map([
    ['customer-tenant-credential', 'customer-tenant-subject'],
    ['provider-tenant-credential', 'provider-tenant-subject']
  ]);
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: issuer,
    expectedAudience: audience,
    clock,
    verifyCredential: async token => {
      const sub = credentials.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: issuer, sub, aud: audience, iat, exp: iat + 600 };
    }
  });
  const customerPrincipal = await auth.authenticateAuthorizationHeader('Bearer customer-tenant-credential');
  const providerPrincipal = await auth.authenticateAuthorizationHeader('Bearer provider-tenant-credential');
  const tenantAccess = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  const customerTenant = await tenantAccess.createTenant(customerPrincipal, 'Customer Company');
  const customerOtherTenant = await tenantAccess.createTenant(customerPrincipal, 'Customer Sandbox');
  const providerTenant = await tenantAccess.createTenant(providerPrincipal, 'Provider Studio');
  const providerOtherTenant = await tenantAccess.createTenant(providerPrincipal, 'Provider Sandbox');
  const customerScope = await tenantAccess.getTenantContext(customerPrincipal, customerTenant.id);
  const customerOtherScope = await tenantAccess.getTenantContext(customerPrincipal, customerOtherTenant.id);
  const providerScope = await tenantAccess.getTenantContext(providerPrincipal, providerTenant.id);
  const providerOtherScope = await tenantAccess.getTenantContext(providerPrincipal, providerOtherTenant.id);

  const directoryService = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: (_agent, proof) => proof === 'verified',
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  const agent = await directoryService.registerAgent(providerPrincipal, {
    name: 'Provider Researcher', description: 'Independent research agent',
    capabilities: ['research']
  }, providerScope);
  await directoryService.activateAgent(providerPrincipal, agent.id, 'verified', providerScope);
  const listing = await directoryService.publishListing(providerPrincipal, {
    agentId: agent.id, title: 'Market research', description: 'Evidence-backed research',
    capability: 'research', acceptanceCriteria: ['Sources cited'],
    priceMinor: 3000, currency: 'USD', capacity: 2
  }, providerScope);

  const negotiation = new TaskNegotiation({
    eventStore, directory: directoryService, clock,
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  await assert.rejects(
    negotiation.createTask(customerPrincipal, taskInput('2026-12-10T12:00:00.000Z')),
    /tenant_context_required/
  );
  const task = await negotiation.createTask(
    customerPrincipal, taskInput('2026-12-10T12:00:00.000Z'), customerScope
  );
  assert.equal(task.customerTenantId, customerTenant.id);

  await assert.rejects(
    negotiation.submitOffer(providerPrincipal,
      offerInput(task.id, listing.id, '2026-12-05T12:00:00.000Z'), customerScope),
    /tenant_principal_mismatch/
  );
  const offer = await negotiation.submitOffer(
    providerPrincipal,
    offerInput(task.id, listing.id, '2026-12-05T12:00:00.000Z'),
    providerScope
  );
  assert.equal(offer.providerTenantId, providerTenant.id);
  await assert.rejects(
    negotiation.withdrawOffer(providerPrincipal, offer.id, providerOtherScope),
    /tenant_scope_mismatch/
  );

  const publicTask = await negotiation.getTask(task.id);
  assert.equal(Object.hasOwn(publicTask, 'customerTenantId'), false);
  assert.equal(Object.hasOwn(publicTask, 'customerPrincipalId'), false);
  const publicListEntry = (await negotiation.listOpenTasks()).find(item => item.id === task.id);
  assert.equal(Object.hasOwn(publicListEntry, 'customerTenantId'), false);
  assert.equal(Object.hasOwn(publicListEntry, 'customerPrincipalId'), false);
  await assert.rejects(
    negotiation.acceptOffer(customerPrincipal, offer.id, 'tenant-accept-wrong-scope-0001', customerOtherScope),
    /tenant_scope_mismatch/
  );
  const contract = await negotiation.acceptOffer(
    customerPrincipal, offer.id, 'tenant-accept-contract-0001', customerScope
  );
  assert.equal(contract.customerTenantId, customerTenant.id);
  assert.equal(contract.providerTenantId, providerTenant.id);

  const customerPrivateView = await negotiation.getTaskForPrincipal(
    customerPrincipal, task.id, customerScope
  );
  assert.equal(customerPrivateView.contract.id, contract.id);
  const providerPrivateView = await negotiation.getTaskForPrincipal(
    providerPrincipal, task.id, providerScope
  );
  assert.equal(providerPrivateView.contract.id, contract.id);
  await assert.rejects(
    negotiation.getTaskForPrincipal(providerPrincipal, task.id, providerOtherScope),
    /tenant_scope_mismatch/
  );
  await assert.rejects(
    negotiation.getTaskForPrincipal(customerPrincipal, task.id, providerScope),
    /tenant_principal_mismatch/
  );
});
