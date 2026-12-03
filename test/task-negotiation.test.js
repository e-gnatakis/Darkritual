import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TaskNegotiation } from '../src/core/task-negotiation.js';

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
  return { negotiation, owner, customer, listing, clock, setNow: value => { now = new Date(value); } };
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
  assert.equal((await f.negotiation.getTask(task.id)).status, 'negotiating');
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
  assert.equal((await f.negotiation.getTask(task.id)).offers[0].status, 'withdrawn');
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
