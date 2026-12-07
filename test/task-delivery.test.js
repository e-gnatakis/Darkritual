// DARK RITUAL TEST MODULE: Tests for delivery authorization, acceptance, revision, dispute and settlement-state transitions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TaskNegotiation } from '../src/core/task-negotiation.js';
import { TaskDelivery } from '../src/core/task-delivery.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { SimulatedEscrowLedger } from '../src/core/simulated-escrow-ledger.js';

const tenantTaskInput = expiresAt => ({
  title: 'Tenant delivery task',
  description: 'Full private description for the contracted research task',
  capability: 'research',
  acceptanceCriteria: ['At least five credible sources'],
  budgetMinor: 4000,
  currency: 'USD',
  expiresAt
});

const tenantOfferInput = (taskId, listingId, expiresAt) => ({
  taskId, listingId, priceMinor: 2000, estimatedDurationHours: 4,
  proposal: 'I will deliver a source-backed report',
  deliverables: ['Research report'], expiresAt
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-delivery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl') });
  const provider = { type: 'principal', id: 'provider-owner' };
  const customer = { type: 'principal', id: 'customer-owner' };
  const directoryService = new AgentEconomyDirectory({
    eventStore, admissionVerifier: (_agent, proof) => proof === 'verified'
  });
  const agent = await directoryService.registerAgent(provider, {
    name: 'Research agent', description: 'Research', capabilities: ['research']
  });
  await directoryService.activateAgent(provider, agent.id, 'verified');
  const listing = await directoryService.publishListing(provider, {
    agentId: agent.id, title: 'Research', description: 'Report',
    capability: 'research', acceptanceCriteria: ['Sources cited'],
    priceMinor: 3500, currency: 'USD', capacity: 1
  });
  const negotiation = new TaskNegotiation({ eventStore, directory: directoryService });
  const task = await negotiation.createTask(customer, {
    title: 'Research task', description: 'Deliver evidence-backed research',
    capability: 'research', acceptanceCriteria: ['At least five sources'],
    budgetMinor: 4000, currency: 'USD', expiresAt: new Date(Date.now() + 86400000).toISOString()
  });
  const offer = await negotiation.submitOffer(provider, {
    taskId: task.id, listingId: listing.id, priceMinor: 3500,
    estimatedDurationHours: 4, proposal: 'I will deliver the research',
    deliverables: ['Report'], expiresAt: new Date(Date.now() + 3600000).toISOString()
  });
  const contract = await negotiation.acceptOffer(customer, offer.id);
  const ledger = new SimulatedEscrowLedger({ eventStore, allowSimulatedCredits: true });
  await ledger.creditSimulatedBalance(customer, 'USD', 4000, 'delivery-test-funds');
  await ledger.fundContract(customer, contract.id);
  const resolver = { type: 'principal', id: 'neutral-resolver' };
  const delivery = new TaskDelivery({
    eventStore, disputeResolverPrincipalId: resolver.id
  });
  return { provider, customer, resolver, task, contract, delivery, negotiation, eventStore };
}

test('task reads enforce party access and public discovery hides private task fields', async t => {
  const f = await fixture(t);
  const intruder = { type: 'principal', id: 'unrelated-user' };

  const publicRead = await f.negotiation.getTask(f.task.id);
  assert.equal(publicRead.description, f.task.title);
  assert.deepEqual(publicRead.acceptanceCriteria, []);
  assert.equal(Object.hasOwn(publicRead, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(publicRead, 'contract'), false);

  await assert.rejects(
    f.negotiation.getTaskForPrincipal(intruder, f.task.id),
    /task_access_denied/
  );
  await assert.rejects(
    f.delivery.getTaskForPrincipal(intruder, f.task.id),
    /task_access_denied/
  );

  const customerView = await f.negotiation.getTaskForPrincipal(f.customer, f.task.id);
  assert.equal(customerView.description, 'Deliver evidence-backed research');
  const providerView = await f.negotiation.getTaskForPrincipal(f.provider, f.task.id);
  assert.equal(providerView.contract.id, f.contract.id);
});

test('provider submits evidence references and customer accepts delivery', async t => {
  const f = await fixture(t);
  const submitted = await f.delivery.submitDelivery(f.provider, f.task.id, { idempotencyKey: 'submit-delivery-0001',
    summary: 'The report answers the agreed research question.',
    evidenceRefs: ['sha256:abc123', 'https://example.org/source-register']
  });
  assert.equal(submitted.status, 'submitted');
  await assert.rejects(f.delivery.acceptDelivery(f.provider, f.task.id, 'accept-provider-0001'), /customer_authorization_required/);
  const accepted = await f.delivery.acceptDelivery(f.customer, f.task.id, 'accept-customer-0001');
  assert.equal(accepted.status, 'accepted');
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'accepted');
  assert.equal((await f.negotiation.getTask(f.task.id)).status, 'accepted');
});

test('customer can request bounded revision before accepting', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, { idempotencyKey: 'submit-delivery-0002',
    summary: 'Initial report', evidenceRefs: ['sha256:first']
  });
  await f.delivery.requestRevision(f.customer, f.task.id, 'Please include a clearer methodology.', 'revision-request-0001');
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'in_progress');
  await f.delivery.submitDelivery(f.provider, f.task.id, { idempotencyKey: 'submit-delivery-0003',
    summary: 'Revised report', evidenceRefs: ['sha256:second']
  });
  await f.delivery.acceptDelivery(f.customer, f.task.id, 'accept-revised-0001');
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'accepted');
});

test('rejects unauthorized provider delivery and unverified funding state', async t => {
  const f = await fixture(t);
  await assert.rejects(f.delivery.submitDelivery(f.customer, f.task.id, { idempotencyKey: 'submit-delivery-wrong-01',
    summary: 'Wrong party', evidenceRefs: ['sha256:nope']
  }), /provider_authorization_required/);
  await assert.rejects(f.delivery.submitDelivery(f.provider, 'missing-task', { idempotencyKey: 'submit-delivery-missing-01',
    summary: 'No task', evidenceRefs: ['sha256:nope']
  }), /task_contract_not_found/);
});


test('disputes require a neutral resolver and preserve the resolution record', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, { idempotencyKey: 'submit-delivery-0004',
    summary: 'Delivery under dispute', evidenceRefs: ['sha256:submitted-work']
  });
  const dispute = await f.delivery.openDispute(
    f.customer, f.task.id, 'The submitted work does not meet the agreed criteria.', ['sha256:review-notes'], 'dispute-open-0001'
  );
  assert.equal(dispute.status, 'open');
  const disputeReplay = await f.delivery.openDispute(
    f.customer, f.task.id, 'The submitted work does not meet the agreed criteria.', ['sha256:review-notes'], 'dispute-open-0001'
  );
  assert.deepEqual(disputeReplay, dispute);
  await assert.rejects(
    f.delivery.resolveDispute(f.provider, f.task.id, 'split', 1500, 'Provider is partly entitled.'),
    /neutral_resolver_authorization_required/
  );
  const resolution = await f.delivery.resolveDispute(
    f.resolver, f.task.id, 'split', 1500, 'Partial delivery met some criteria.', 'dispute-resolve-0001'
  );
  assert.equal(resolution.providerAmountMinor, 1500);
  assert.equal(resolution.customerRefundMinor, 2000);
  const resolutionReplay = await f.delivery.resolveDispute(
    f.resolver, f.task.id, 'split', 1500, 'Partial delivery met some criteria.', 'dispute-resolve-0001'
  );
  assert.deepEqual(resolutionReplay, resolution);
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'dispute_resolved');
});

test('rejects invalid dispute outcome amounts', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, { idempotencyKey: 'submit-delivery-0005',
    summary: 'Disputed delivery', evidenceRefs: ['sha256:work']
  });
  await f.delivery.openDispute(f.provider, f.task.id, 'Customer alleges non-performance.', [], 'dispute-open-0002');
  await assert.rejects(
    f.delivery.resolveDispute(f.resolver, f.task.id, 'split', 3500, 'Invalid full split.', 'dispute-resolve-0002'),
    /resolution_amount_mismatch/
  );
});

test('delivery, acceptance, revision and dispute commands return original results on exact retries', async t => {
  const f = await fixture(t);
  const submittedInput = {
    idempotencyKey: 'replay-submit-0001',
    summary: 'A repeat-safe report',
    evidenceRefs: ['sha256:repeat-safe']
  };
  const firstDelivery = await f.delivery.submitDelivery(f.provider, f.task.id, submittedInput);
  const replayDelivery = await f.delivery.submitDelivery(f.provider, f.task.id, submittedInput);
  assert.deepEqual(replayDelivery, firstDelivery);
  await assert.rejects(
    f.delivery.submitDelivery(f.provider, f.task.id, {
      ...submittedInput, summary: 'Changed payload'
    }),
    /idempotency_conflict/
  );

  const revision = await f.delivery.requestRevision(
    f.customer, f.task.id, 'Add a methods section.', 'replay-revision-0001'
  );
  const revisionReplay = await f.delivery.requestRevision(
    f.customer, f.task.id, 'Add a methods section.', 'replay-revision-0001'
  );
  assert.deepEqual(revisionReplay, revision);
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    idempotencyKey: 'replay-submit-0002',
    summary: 'Revised report',
    evidenceRefs: ['sha256:revised']
  });
  const accepted = await f.delivery.acceptDelivery(f.customer, f.task.id, 'replay-accept-0001');
  const acceptedReplay = await f.delivery.acceptDelivery(f.customer, f.task.id, 'replay-accept-0001');
  assert.deepEqual(acceptedReplay, accepted);
});

test('concurrent delivery submissions create only one active delivery', async t => {
  const f = await fixture(t);
  const attempts = await Promise.allSettled([
    f.delivery.submitDelivery(f.provider, f.task.id, {
      idempotencyKey: 'concurrent-submit-delivery-0001',
      summary: 'First concurrent submission',
      evidenceRefs: ['sha256:concurrent-first']
    }),
    f.delivery.submitDelivery(f.provider, f.task.id, {
      idempotencyKey: 'concurrent-submit-delivery-0002',
      summary: 'Second concurrent submission',
      evidenceRefs: ['sha256:concurrent-second']
    })
  ]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = attempts.find(result => result.status === 'rejected');
  assert.match(rejected.reason.message, /delivery_already_submitted/);
  const taskView = await f.delivery.getTask(f.task.id);
  assert.equal(taskView.status, 'submitted');
  const journal = await f.negotiation.getTask(f.task.id);
  assert.equal(journal.status, 'submitted');
  const events = await f.eventStore.read({ streamId: 'economy:global' });
  assert.equal(events.filter(event => event.type === 'task.delivery_submitted' &&
    event.payload.taskId === f.task.id).length, 1);
});

test('delivery acceptance and revision cannot both win concurrent decisions', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    idempotencyKey: 'race-delivery-submit-0001',
    summary: 'Delivery to review',
    evidenceRefs: ['sha256:race-delivery']
  });
  const outcomes = await Promise.allSettled([
    f.delivery.acceptDelivery(f.customer, f.task.id, 'race-delivery-accept-0001'),
    f.delivery.requestRevision(f.customer, f.task.id, 'Please revise the methodology.', 'race-delivery-revision-0001')
  ]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter(result => result.status === 'rejected').length, 1);
  const finalTask = await f.delivery.getTask(f.task.id);
  assert.ok(['accepted', 'in_progress'].includes(finalTask.status));
  const events = await f.eventStore.read({ streamId: 'economy:global' });
  const eventDecisions = events.filter(event => ['task.delivery_accepted', 'task.delivery_revision_requested'].includes(event.type) &&
    event.payload.taskId === f.task.id);
  assert.equal(eventDecisions.length, 1);
});

test('a dispute opening and delivery acceptance cannot both commit', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    idempotencyKey: 'race-dispute-submit-0001',
    summary: 'Delivery that may be disputed',
    evidenceRefs: ['sha256:race-dispute']
  });
  const decisions = await Promise.allSettled([
    f.delivery.acceptDelivery(f.customer, f.task.id, 'race-dispute-accept-0001'),
    f.delivery.openDispute(f.customer, f.task.id, 'The evidence does not meet the agreed criteria.', [], 'race-dispute-open-0001')
  ]);
  assert.equal(decisions.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(decisions.filter(result => result.status === 'rejected').length, 1);
  const finalTask = await f.delivery.getTask(f.task.id);
  assert.ok(['accepted', 'disputed'].includes(finalTask.status));
  const events = await f.eventStore.read({ streamId: 'economy:global' });
  const eventDecisions = events.filter(event => ['task.delivery_accepted', 'task.dispute_opened'].includes(event.type) &&
    event.payload.taskId === f.task.id);
  assert.equal(eventDecisions.length, 1);
});

test('idempotency keys are mandatory for delivery and dispute mutations', async t => {
  const f = await fixture(t);
  await assert.rejects(f.delivery.submitDelivery(f.provider, f.task.id, {
    summary: 'No key', evidenceRefs: ['sha256:no-key']
  }), /invalid_idempotency_metadata/);
  await assert.rejects(f.delivery.requestRevision(f.customer, f.task.id, 'No key'), /invalid_idempotency_metadata/);
  await assert.rejects(f.delivery.acceptDelivery(f.customer, f.task.id), /invalid_idempotency_metadata/);
  await assert.rejects(f.delivery.openDispute(f.customer, f.task.id, 'No key'), /invalid_idempotency_metadata/);
});


test('tenant-aware delivery and dispute actions require the correct contract-party scope', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-delivery-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directoryPath, 'economy.jsonl') });
  const now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const issuer = 'https://identity.example.test';
  const audience = 'dark-ritual-service';
  const credentials = new Map([
    ['customer-delivery-credential', 'customer-delivery-subject'],
    ['provider-delivery-credential', 'provider-delivery-subject'],
    ['team-member-delivery-credential', 'team-member-delivery-subject']
  ]);
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: issuer, expectedAudience: audience, clock,
    verifyCredential: async token => {
      const sub = credentials.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: issuer, sub, aud: audience, iat, exp: iat + 600 };
    }
  });
  const customerPrincipal = await auth.authenticateAuthorizationHeader('Bearer customer-delivery-credential');
  const providerPrincipal = await auth.authenticateAuthorizationHeader('Bearer provider-delivery-credential');
  const teamMemberPrincipal = await auth.authenticateAuthorizationHeader('Bearer team-member-delivery-credential');
  const tenantAccess = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  const customerTenant = await tenantAccess.createTenant(customerPrincipal, 'Delivery Customer');
  const customerOtherTenant = await tenantAccess.createTenant(customerPrincipal, 'Customer Other');
  const providerTenant = await tenantAccess.createTenant(providerPrincipal, 'Delivery Provider');
  const providerOtherTenant = await tenantAccess.createTenant(providerPrincipal, 'Provider Other');
  await tenantAccess.grantMembership(providerPrincipal, providerTenant.id, teamMemberPrincipal.id, 'member');
  await tenantAccess.grantMembership(customerPrincipal, customerTenant.id, teamMemberPrincipal.id, 'member');
  const providerMemberScope = await tenantAccess.getTenantContext(teamMemberPrincipal, providerTenant.id);
  const customerMemberScope = await tenantAccess.getTenantContext(teamMemberPrincipal, customerTenant.id);
  const customerScope = await tenantAccess.getTenantContext(customerPrincipal, customerTenant.id);
  const customerOtherScope = await tenantAccess.getTenantContext(customerPrincipal, customerOtherTenant.id);
  const providerScope = await tenantAccess.getTenantContext(providerPrincipal, providerTenant.id);
  const providerOtherScope = await tenantAccess.getTenantContext(providerPrincipal, providerOtherTenant.id);

  const directoryService = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: (_agent, proof) => proof === 'verified',
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  const agent = await directoryService.registerAgent(providerPrincipal, {
    name: 'Delivery Agent', description: 'Completes delivery tasks', capabilities: ['research']
  }, providerScope);
  await directoryService.activateAgent(providerPrincipal, agent.id, 'verified', providerScope);
  const listing = await directoryService.publishListing(providerPrincipal, {
    agentId: agent.id, title: 'Research delivery', description: 'Evidence-backed research',
    capability: 'research', acceptanceCriteria: ['Sources cited'],
    priceMinor: 2000, currency: 'USD', capacity: 2
  }, providerScope);
  const negotiation = new TaskNegotiation({
    eventStore, directory: directoryService, clock,
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  const delivery = new TaskDelivery({
    eventStore, clock, requireAuthenticatedPrincipalContext: true,
    tenantAccessControl: tenantAccess
  });

  const task = await negotiation.createTask(
    customerPrincipal, tenantTaskInput('2026-12-10T12:00:00.000Z'), customerScope
  );
  const privateBeforeContract = await negotiation.getTaskForPrincipal(
    customerPrincipal, task.id, customerScope
  );
  assert.equal(privateBeforeContract.description, task.description);
  await assert.rejects(
    negotiation.getTaskForPrincipal(customerPrincipal, task.id, customerOtherScope),
    /tenant_scope_mismatch/
  );
  const offer = await negotiation.submitOffer(
    providerPrincipal,
    tenantOfferInput(task.id, listing.id, '2026-12-05T12:00:00.000Z'),
    providerScope
  );
  const contract = await negotiation.acceptOffer(
    customerPrincipal, offer.id, 'delivery-accept-contract-0001', customerScope
  );

  // A different authenticated principal with current tenant membership can
  // read shared task/contract details without impersonating either party.
  const customerMemberTask = await negotiation.getTaskForPrincipal(
    teamMemberPrincipal, task.id, customerMemberScope
  );
  assert.equal(customerMemberTask.contract.id, contract.id);
  assert.equal(customerMemberTask.offers.length, 1);
  assert.equal(Object.hasOwn(customerMemberTask, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(customerMemberTask.contract, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(customerMemberTask.contract, 'providerPrincipalId'), false);
  assert.equal(Object.hasOwn(customerMemberTask.offers[0], 'providerPrincipalId'), false);
  const providerMemberTask = await negotiation.getTaskForPrincipal(
    teamMemberPrincipal, task.id, providerMemberScope
  );
  assert.equal(providerMemberTask.contract.id, contract.id);
  assert.equal(providerMemberTask.offers.length, 1);
  assert.equal(Object.hasOwn(providerMemberTask, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(providerMemberTask.contract, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(providerMemberTask.contract, 'providerPrincipalId'), false);
  await assert.rejects(
    negotiation.getTaskForPrincipal(teamMemberPrincipal, task.id, customerOtherScope),
    /tenant_principal_mismatch/
  );

  const fundTaskForTest = async contractId => eventStore.append({
    streamId: 'economy:global',
    expectedVersion: await eventStore.streamVersion('economy:global'),
    type: 'escrow.funded',
    actor: customerPrincipal,
    payload: { contractId }
  });
  await fundTaskForTest(contract.id);

  const firstDelivery = await delivery.submitDelivery(providerPrincipal,
    task.id, {
      summary: 'Initial report draft',
      evidenceRefs: ['evidence://report-v1'],
      idempotencyKey: 'delivery-submit-tenant-0001'
    }, providerScope);
  assert.equal(firstDelivery.providerTenantId, providerTenant.id);
  const providerMemberDelivery = await delivery.getTaskForPrincipal(
    teamMemberPrincipal, task.id, providerMemberScope
  );
  assert.equal(providerMemberDelivery.delivery.id, firstDelivery.id);
  assert.equal(Object.hasOwn(providerMemberDelivery, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(providerMemberDelivery.contract, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(providerMemberDelivery.contract, 'providerPrincipalId'), false);
  const customerMemberDelivery = await delivery.getTaskForPrincipal(
    teamMemberPrincipal, task.id, customerMemberScope
  );
  assert.equal(customerMemberDelivery.delivery.id, firstDelivery.id);
  await assert.rejects(
    delivery.getTaskForPrincipal(teamMemberPrincipal, task.id, customerOtherScope),
    /tenant_principal_mismatch/
  );
  await assert.rejects(
    delivery.submitDelivery(providerPrincipal, task.id, {
      summary: 'Wrong tenant submission',
      evidenceRefs: ['evidence://wrong-tenant'],
      idempotencyKey: 'delivery-submit-wrong-tenant-0001'
    }, providerOtherScope),
    /tenant_scope_mismatch/
  );

  await assert.rejects(
    delivery.requestRevision(customerPrincipal, task.id, 'Wrong tenant scope', 'revision-wrong-tenant-0001', customerOtherScope),
    /tenant_scope_mismatch/
  );
  await delivery.requestRevision(
    customerPrincipal, task.id, 'Add a source comparison', 'revision-tenant-0001', customerScope
  );
  const secondDelivery = await delivery.submitDelivery(providerPrincipal, task.id, {
    summary: 'Revised report with source comparison',
    evidenceRefs: ['evidence://report-v2'],
    idempotencyKey: 'delivery-submit-tenant-0002'
  }, providerScope);
  assert.equal(secondDelivery.revision, 2);

  await assert.rejects(
    delivery.acceptDelivery(customerPrincipal, task.id, 'delivery-accept-wrong-tenant-0001', customerOtherScope),
    /tenant_scope_mismatch/
  );
  await delivery.acceptDelivery(customerPrincipal, task.id, 'delivery-accept-tenant-0001', customerScope);

  // A separate funded contract exercises dispute opening without conflating it
  // with the accepted delivery state above.
  const disputedTask = await negotiation.createTask(
    customerPrincipal, tenantTaskInput('2026-12-10T12:00:00.000Z'), customerScope
  );
  const disputedOffer = await negotiation.submitOffer(
    providerPrincipal,
    tenantOfferInput(disputedTask.id, listing.id, '2026-12-05T12:00:00.000Z'),
    providerScope
  );
  const disputedContract = await negotiation.acceptOffer(
    customerPrincipal, disputedOffer.id, 'dispute-accept-contract-0001', customerScope
  );
  await fundTaskForTest(disputedContract.id);
  await delivery.submitDelivery(providerPrincipal, disputedTask.id, {
    summary: 'Delivery for dispute test',
    evidenceRefs: ['evidence://dispute-report'],
    idempotencyKey: 'delivery-dispute-submit-0001'
  }, providerScope);
  await assert.rejects(
    delivery.openDispute(
      providerPrincipal, disputedTask.id, 'Wrong tenant dispute',
      ['evidence://dispute'], 'dispute-wrong-tenant-0001', providerOtherScope
    ),
    /tenant_scope_mismatch/
  );
  const dispute = await delivery.openDispute(
    providerPrincipal, disputedTask.id, 'The acceptance criteria were not met',
    ['evidence://dispute'], 'dispute-tenant-0001', providerScope
  );
  assert.equal(dispute.openedByTenantId, providerTenant.id);
  assert.equal(dispute.customerTenantId, customerTenant.id);
  assert.equal(dispute.providerTenantId, providerTenant.id);

  await assert.rejects(
    delivery.getTaskForPrincipal(customerPrincipal, disputedTask.id, customerOtherScope),
    /tenant_scope_mismatch/
  );
  assert.equal((await delivery.getTaskForPrincipal(
    customerPrincipal, disputedTask.id, customerScope
  )).dispute.id, dispute.id);
});
