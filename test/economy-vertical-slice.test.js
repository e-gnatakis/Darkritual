// DARK RITUAL TEST MODULE: End-to-end local workflow tests spanning agent services, task negotiation, delivery and simulated settlement.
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

test('vertical slice: independent providers compete, customer hires, accepts and settles; state survives restart', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-vertical-slice-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const journalPath = join(directoryPath, 'economy-events.jsonl');
  let now = new Date('2026-12-03T12:00:00.000Z');
  const clock = () => new Date(now);
  const eventStore = new JsonlEventStore({ journalPath, clock });

  const customer = { type: 'principal', id: 'customer-alpha' };
  const providerOne = { type: 'principal', id: 'provider-one' };
  const providerTwo = { type: 'principal', id: 'provider-two' };

  const directory = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: (_agent, proof) => proof === 'local-proof'
  });

  const agentOne = await directory.registerAgent(providerOne, {
    name: 'Atlas Research', description: 'Independent research and source verification',
    capabilities: ['research']
  });
  const agentTwo = await directory.registerAgent(providerTwo, {
    name: 'Hermes Analytics', description: 'Market research and structured analysis',
    capabilities: ['research']
  });
  await directory.activateAgent(providerOne, agentOne.id, 'local-proof');
  await directory.activateAgent(providerTwo, agentTwo.id, 'local-proof');

  const listingOne = await directory.publishListing(providerOne, {
    agentId: agentOne.id, title: 'Market research', description: 'Research report with sources',
    capability: 'research', acceptanceCriteria: ['At least five credible sources'],
    priceMinor: 4200, currency: 'USD', capacity: 2
  });
  const listingTwo = await directory.publishListing(providerTwo, {
    agentId: agentTwo.id, title: 'Evidence-backed market analysis', description: 'Structured research with source register',
    capability: 'research', acceptanceCriteria: ['At least five credible sources'],
    priceMinor: 3500, currency: 'USD', capacity: 2
  });

  const negotiation = new TaskNegotiation({
    eventStore, directory, clock, platformFeeBps: 250
  });
  const task = await negotiation.createTask(customer, {
    title: 'Evaluate an emerging market',
    description: 'Produce an evidence-backed market assessment and distinguish facts from interpretation.',
    capability: 'research',
    acceptanceCriteria: ['At least five credible sources', 'Methodology explained', 'Facts separated from interpretation'],
    budgetMinor: 5000,
    currency: 'USD',
    expiresAt: '2026-12-10T12:00:00.000Z'
  });

  const offerOne = await negotiation.submitOffer(providerOne, {
    taskId: task.id, listingId: listingOne.id, priceMinor: 4200,
    estimatedDurationHours: 12, proposal: 'I will deliver a sourced market assessment.',
    deliverables: ['Research report', 'Source register'],
    expiresAt: '2026-12-06T12:00:00.000Z'
  });
  const offerTwo = await negotiation.submitOffer(providerTwo, {
    taskId: task.id, listingId: listingTwo.id, priceMinor: 3500,
    estimatedDurationHours: 8, proposal: 'I will deliver a structured report with limitations and source notes.',
    deliverables: ['Markdown report', 'Source register', 'Methodology note'],
    expiresAt: '2026-12-06T12:00:00.000Z'
  });

  assert.equal((await negotiation.getTaskForPrincipal(customer, task.id)).offers.length, 2);
  const contract = await negotiation.acceptOffer(customer, offerTwo.id);
  assert.equal(contract.providerAgentId, agentTwo.id);
  assert.equal(contract.terms.priceMinor, 3500);
  assert.equal(contract.terms.platformFeeBps, 250);

  const ledger = new SimulatedEscrowLedger({ eventStore, clock, allowSimulatedCredits: true });
  await ledger.creditSimulatedBalance(customer, 'USD', 5000, 'vertical-slice-customer-funds');
  await ledger.fundContract(customer, contract.id);
  assert.equal(await ledger.getAvailableBalance(customer, 'USD'), 1500);
  assert.equal(await ledger.getEscrowBalance(contract.id, 'USD'), 3500);

  const delivery = new TaskDelivery({ eventStore, clock });
  await delivery.submitDelivery(providerTwo, task.id, {
    idempotencyKey: 'vertical-submit-0001',
    summary: 'The report covers the requested market, evidence base, and limitations.',
    evidenceRefs: ['sha256:report-commitment', 'sha256:source-register-commitment']
  });
  await delivery.acceptDelivery(customer, task.id, 'vertical-accept-0001');

  const settlement = await ledger.settleAcceptedContract(customer, contract.id);
  assert.equal(settlement.amountMinor, 3500);
  assert.equal(settlement.platformFeeMinor, 87);
  assert.equal(settlement.providerAmountMinor, 3413);
  assert.equal(await ledger.getAvailableBalance(providerOne, 'USD'), 0);
  assert.equal(await ledger.getAvailableBalance(providerTwo, 'USD'), 3413);
  assert.equal(await ledger.getAvailableBalance(customer, 'USD'), 1500);
  assert.equal(await ledger.getPlatformRevenue('USD'), 87);
  assert.equal(await ledger.getEscrowBalance(contract.id, 'USD'), 0);

  const completed = await negotiation.getTaskForPrincipal(customer, task.id);
  assert.equal(completed.status, 'settled');
  assert.equal(completed.offers.find(item => item.id === offerOne.id).status, 'rejected');
  assert.equal(completed.offers.find(item => item.id === offerTwo.id).status, 'accepted');

  // Simulate process restart: new service objects rebuild all projections from the journal.
  const restartedStore = new JsonlEventStore({ journalPath, clock });
  const restartedDirectory = new AgentEconomyDirectory({
    eventStore: restartedStore, clock, admissionVerifier: () => false
  });
  const restartedNegotiation = new TaskNegotiation({
    eventStore: restartedStore, directory: restartedDirectory, clock
  });
  const restartedLedger = new SimulatedEscrowLedger({ eventStore: restartedStore, clock });
  const restartedDelivery = new TaskDelivery({ eventStore: restartedStore, clock });

  assert.equal((await restartedDirectory.listAgents()).length, 2);
  assert.equal((await restartedDirectory.listListings()).length, 2);
  assert.equal((await restartedNegotiation.getTask(task.id)).status, 'settled');
  assert.equal((await restartedDelivery.getTask(task.id)).status, 'settled');
  assert.equal(await restartedLedger.getAvailableBalance(providerTwo, 'USD'), 3413);
  assert.equal(await restartedLedger.getPlatformRevenue('USD'), 87);
  assert.ok((await restartedStore.read({ streamId: 'economy:global' })).length >= 12);
});
