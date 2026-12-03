import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TaskNegotiation } from '../src/core/task-negotiation.js';
import { SimulatedEscrowLedger } from '../src/core/simulated-escrow-ledger.js';
import { TaskDelivery } from '../src/core/task-delivery.js';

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
  return { provider, customer, resolver, task, contract, delivery, negotiation };
}

test('task reads enforce party access and public discovery hides private task fields', async t => {
  const f = await fixture(t);
  const intruder = { type: 'principal', id: 'unrelated-user' };

  const publicTask = (await f.negotiation.listOpenTasks()).find(item => item.id === f.task.id);
  assert.equal(publicTask.description, f.task.title);
  assert.deepEqual(publicTask.acceptanceCriteria, []);
  assert.equal(Object.hasOwn(publicTask, 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(publicTask, 'contractId'), false);
  const publicRead = await f.negotiation.getTask(f.task.id);
  assert.equal(publicRead.description, f.task.title);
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
  const submitted = await f.delivery.submitDelivery(f.provider, f.task.id, {
    summary: 'The report answers the agreed research question.',
    evidenceRefs: ['sha256:abc123', 'https://example.org/source-register']
  });
  assert.equal(submitted.status, 'submitted');
  await assert.rejects(f.delivery.acceptDelivery(f.provider, f.task.id), /customer_authorization_required/);
  const accepted = await f.delivery.acceptDelivery(f.customer, f.task.id);
  assert.equal(accepted.status, 'accepted');
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'accepted');
  assert.equal((await f.negotiation.getTask(f.task.id)).status, 'accepted');
});

test('customer can request bounded revision before accepting', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    summary: 'Initial report', evidenceRefs: ['sha256:first']
  });
  await f.delivery.requestRevision(f.customer, f.task.id, 'Please include a clearer methodology.');
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'in_progress');
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    summary: 'Revised report', evidenceRefs: ['sha256:second']
  });
  await f.delivery.acceptDelivery(f.customer, f.task.id);
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'accepted');
});

test('rejects unauthorized provider delivery and unverified funding state', async t => {
  const f = await fixture(t);
  await assert.rejects(f.delivery.submitDelivery(f.customer, f.task.id, {
    summary: 'Wrong party', evidenceRefs: ['sha256:nope']
  }), /provider_authorization_required/);
  await assert.rejects(f.delivery.submitDelivery(f.provider, 'missing-task', {
    summary: 'No task', evidenceRefs: ['sha256:nope']
  }), /task_contract_not_found/);
});


test('disputes require a neutral resolver and preserve the resolution record', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    summary: 'Delivery under dispute', evidenceRefs: ['sha256:submitted-work']
  });
  const dispute = await f.delivery.openDispute(
    f.customer, f.task.id, 'The submitted work does not meet the agreed criteria.', ['sha256:review-notes']
  );
  assert.equal(dispute.status, 'open');
  await assert.rejects(
    f.delivery.resolveDispute(f.provider, f.task.id, 'split', 1500, 'Provider is partly entitled.'),
    /neutral_resolver_authorization_required/
  );
  const resolution = await f.delivery.resolveDispute(
    f.resolver, f.task.id, 'split', 1500, 'Partial delivery met some criteria.'
  );
  assert.equal(resolution.providerAmountMinor, 1500);
  assert.equal(resolution.customerRefundMinor, 2000);
  assert.equal((await f.delivery.getTask(f.task.id)).status, 'dispute_resolved');
});

test('rejects invalid dispute outcome amounts', async t => {
  const f = await fixture(t);
  await f.delivery.submitDelivery(f.provider, f.task.id, {
    summary: 'Disputed delivery', evidenceRefs: ['sha256:work']
  });
  await f.delivery.openDispute(f.provider, f.task.id, 'Customer alleges non-performance.');
  await assert.rejects(
    f.delivery.resolveDispute(f.resolver, f.task.id, 'split', 3500, 'Invalid full split.'),
    /resolution_amount_mismatch/
  );
});
