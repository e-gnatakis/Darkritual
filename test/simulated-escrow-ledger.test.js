// DARK RITUAL TEST MODULE: Accounting invariant tests for simulated credits, reservations, refunds, settlement and principal ownership.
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
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';

async function fixture(t, customerFunds = 5000, platformFeeBps = 0) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-ledger-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl') });
  const owner = { type: 'principal', id: 'provider-owner' };
  const customer = { type: 'principal', id: 'customer-owner' };
  const directoryService = new AgentEconomyDirectory({
    eventStore, admissionVerifier: (_agent, proof) => proof === 'verified'
  });
  const agent = await directoryService.registerAgent(owner, {
    name: 'Research agent', description: 'Independent research provider', capabilities: ['research']
  });
  await directoryService.activateAgent(owner, agent.id, 'verified');
  const listing = await directoryService.publishListing(owner, {
    agentId: agent.id, title: 'Research', description: 'Research report',
    capability: 'research', acceptanceCriteria: ['Sources included'],
    priceMinor: 3500, currency: 'USD', capacity: 2
  });
  const negotiation = new TaskNegotiation({ eventStore, directory: directoryService, platformFeeBps });
  const task = await negotiation.createTask(customer, {
    title: 'Market research', description: 'Evidence-based research',
    capability: 'research', acceptanceCriteria: ['Source register'],
    budgetMinor: 5000, currency: 'USD', expiresAt: new Date(Date.now() + 86400000).toISOString()
  });
  const offer = await negotiation.submitOffer(owner, {
    taskId: task.id, listingId: listing.id, priceMinor: 3500,
    estimatedDurationHours: 8, proposal: 'Complete research',
    deliverables: ['Report', 'Source register'],
    expiresAt: new Date(Date.now() + 3600000).toISOString()
  });
  const contract = await negotiation.acceptOffer(customer, offer.id);
  const ledger = new SimulatedEscrowLedger({ eventStore, allowSimulatedCredits: true });
  if (customerFunds > 0) await ledger.creditSimulatedBalance(customer, 'USD', customerFunds, 'test-funding-001');
  return { eventStore, customer, owner, listing, contract, ledger, negotiation };
}

test('simulated credits are disabled by default and use balanced journal entries', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-ledger-disabled-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl') });
  const ledger = new SimulatedEscrowLedger({ eventStore });
  await assert.rejects(ledger.creditSimulatedBalance(
    { type: 'principal', id: 'customer-owner' }, 'USD', 1000, 'local-test'
  ), /simulated_credit_disabled/);
});

test('funds a contract once and moves the exact amount into task escrow', async t => {
  const f = await fixture(t);
  const transaction = await f.ledger.fundContract(f.customer, f.contract.id);
  assert.equal(transaction.amountMinor, 3500);
  assert.equal(await f.ledger.getAvailableBalance(f.customer, 'USD'), 1500);
  assert.equal(await f.ledger.getEscrowBalance(f.contract.id, 'USD'), 3500);
  const retry = await f.ledger.fundContract(f.customer, f.contract.id);
  assert.equal(retry.id, transaction.id);
  assert.equal((await f.ledger.getTransactions(f.customer)).length, 2);
  assert.equal((await f.negotiation.getTask(f.contract.taskId)).status, 'funded');
});

test('rejects unauthorized and underfunded contract reservations', async t => {
  const f = await fixture(t);
  await assert.rejects(f.ledger.fundContract(f.owner, f.contract.id), /customer_authorization_required/);
  const poor = await fixture(t, 1000);
  await assert.rejects(poor.ledger.fundContract(poor.customer, poor.contract.id), /insufficient_available_balance/);
  assert.equal(await poor.ledger.getAvailableBalance(poor.customer, 'USD'), 1000);
  assert.equal(await poor.ledger.getEscrowBalance(poor.contract.id, 'USD'), 0);
});


test('concurrent contract reservations cannot spend the same available balance twice', async t => {
  const f = await fixture(t, 5000);
  const secondTask = await f.negotiation.createTask(f.customer, {
    title: 'Second research task',
    description: 'Another evidence-based research request',
    capability: 'research',
    acceptanceCriteria: ['Independent source register'],
    budgetMinor: 5000,
    currency: 'USD',
    expiresAt: new Date(Date.now() + 86400000).toISOString()
  });
  const secondOffer = await f.negotiation.submitOffer(f.owner, {
    taskId: secondTask.id,
    listingId: f.listing.id,
    priceMinor: 3500,
    estimatedDurationHours: 8,
    proposal: 'Complete the second research task',
    deliverables: ['Report', 'Source register'],
    expiresAt: new Date(Date.now() + 3600000).toISOString()
  });
  const secondContract = await f.negotiation.acceptOffer(f.customer, secondOffer.id);

  const results = await Promise.allSettled([
    f.ledger.fundContract(f.customer, f.contract.id),
    f.ledger.fundContract(f.customer, secondContract.id)
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);

  const firstEscrow = await f.ledger.getEscrowBalance(f.contract.id, 'USD');
  const secondEscrow = await f.ledger.getEscrowBalance(secondContract.id, 'USD');
  assert.equal(firstEscrow + secondEscrow, 3500);
  assert.equal(await f.ledger.getAvailableBalance(f.customer, 'USD'), 1500);

  const unfundedContractId = firstEscrow === 0 ? f.contract.id : secondContract.id;
  await assert.rejects(
    f.ledger.fundContract(f.customer, unfundedContractId),
    /insufficient_available_balance/
  );
  assert.equal(await f.ledger.getAvailableBalance(f.customer, 'USD'), 1500);
  assert.equal(
    (await f.eventStore.read({ streamId: 'economy:global' })).filter(event => event.type === 'escrow.funded').length,
    1
  );
});

test('simulated credit reference is idempotent and rejects conflicting reuse', async t => {
  const f = await fixture(t);
  const first = await f.ledger.creditSimulatedBalance(f.customer, 'USD', 250, 'extra-credit-001');
  const retry = await f.ledger.creditSimulatedBalance(f.customer, 'USD', 250, 'extra-credit-001');
  assert.equal(first.id, retry.id);
  await assert.rejects(
    f.ledger.creditSimulatedBalance(f.customer, 'USD', 300, 'extra-credit-001'),
    /idempotency_conflict/
  );
});


test('settles accepted delivery exactly once and applies the fee disclosed in the contract', async t => {
  const f = await fixture(t, 5000, 500);
  assert.equal(f.contract.terms.platformFeeBps, 500);
  await f.ledger.fundContract(f.customer, f.contract.id);
  const journal = await f.eventStore.read({ streamId: 'economy:global' });
  const fundingEvent = journal.find(event => event.type === 'escrow.funded');
  assert.ok(fundingEvent, 'funding event must be in shared journal');
  assert.equal(fundingEvent.payload.contractId, f.contract.id);
  const delivery = new TaskDelivery({ eventStore: f.eventStore });
  assert.equal((await delivery.getTask(f.contract.taskId)).status, 'funded');
  await delivery.submitDelivery(f.owner, f.contract.taskId, {
    idempotencyKey: 'ledger-delivery-0001',
    summary: 'Completed report', evidenceRefs: ['sha256:delivery-proof']
  });
  await assert.rejects(
    f.ledger.settleAcceptedContract(f.customer, f.contract.id),
    /delivery_or_dispute_resolution_required/
  );
  await delivery.acceptDelivery(f.customer, f.contract.taskId, 'ledger-accept-0001');
  await assert.rejects(
    f.ledger.settleAcceptedContract(f.owner, f.contract.id),
    /customer_authorization_required/
  );

  const settled = await f.ledger.settleAcceptedContract(f.customer, f.contract.id);
  assert.equal(settled.amountMinor, 3500);
  assert.equal(settled.providerAmountMinor, 3325);
  assert.equal(settled.platformFeeMinor, 175);
  assert.equal(await f.ledger.getEscrowBalance(f.contract.id, 'USD'), 0);
  assert.equal(await f.ledger.getAvailableBalance(f.customer, 'USD'), 1500);
  assert.equal(await f.ledger.getAvailableBalance(f.owner, 'USD'), 3325);
  assert.equal(await f.ledger.getPlatformRevenue('USD'), 175);

  const retry = await f.ledger.settleAcceptedContract(f.customer, f.contract.id);
  assert.equal(retry.id, settled.id);
  assert.equal(await f.ledger.getAvailableBalance(f.owner, 'USD'), 3325);
  assert.equal((await f.negotiation.getTask(f.contract.taskId)).status, 'settled');
});


test('settles a neutral split decision with proportional fee and customer refund', async t => {
  const f = await fixture(t, 5000, 500);
  await f.ledger.fundContract(f.customer, f.contract.id);
  const delivery = new TaskDelivery({
    eventStore: f.eventStore, disputeResolverPrincipalId: 'neutral-resolver'
  });
  await delivery.submitDelivery(f.owner, f.contract.taskId, {
    idempotencyKey: 'ledger-delivery-0002',
    summary: 'Partial research delivery', evidenceRefs: ['sha256:partial-work']
  });
  await delivery.openDispute(f.customer, f.contract.taskId, 'Only part of the work was delivered.', [], 'ledger-dispute-0001');
  await delivery.resolveDispute(
    { type: 'principal', id: 'neutral-resolver' },
    f.contract.taskId, 'split', 2000, 'Half of the contracted value is supported by evidence.', 'ledger-resolve-0001'
  );
  const transaction = await f.ledger.settleAcceptedContract(f.customer, f.contract.id);
  assert.equal(transaction.providerAwardMinor, 2000);
  assert.equal(transaction.providerAmountMinor, 1900);
  assert.equal(transaction.customerRefundMinor, 1500);
  assert.equal(transaction.platformFeeMinor, 100);
  assert.equal(await f.ledger.getAvailableBalance(f.owner, 'USD'), 1900);
  assert.equal(await f.ledger.getAvailableBalance(f.customer, 'USD'), 3000);
  assert.equal(await f.ledger.getPlatformRevenue('USD'), 100);
  assert.equal(await f.ledger.getEscrowBalance(f.contract.id, 'USD'), 0);
  const retry = await f.ledger.settleAcceptedContract(f.customer, f.contract.id);
  assert.equal(retry.id, transaction.id);
});

test('a full customer-favoring dispute resolution refunds escrow without provider payout or fee', async t => {
  const f = await fixture(t, 5000, 500);
  await f.ledger.fundContract(f.customer, f.contract.id);
  const delivery = new TaskDelivery({
    eventStore: f.eventStore, disputeResolverPrincipalId: 'neutral-resolver'
  });
  await delivery.submitDelivery(f.owner, f.contract.taskId, {
    idempotencyKey: 'ledger-delivery-0003',
    summary: 'Insufficient delivery', evidenceRefs: ['sha256:incomplete']
  });
  await delivery.openDispute(f.owner, f.contract.taskId, 'The work could not be completed.', [], 'ledger-dispute-0002');
  await delivery.resolveDispute(
    { type: 'principal', id: 'neutral-resolver' },
    f.contract.taskId, 'customer', 0, 'No contractual deliverable was accepted.', 'ledger-resolve-0002'
  );
  const transaction = await f.ledger.settleAcceptedContract(f.customer, f.contract.id);
  assert.equal(transaction.providerAmountMinor, 0);
  assert.equal(transaction.customerRefundMinor, 3500);
  assert.equal(transaction.platformFeeMinor, 0);
  assert.equal(await f.ledger.getAvailableBalance(f.owner, 'USD'), 0);
  assert.equal(await f.ledger.getAvailableBalance(f.customer, 'USD'), 5000);
  assert.equal(await f.ledger.getPlatformRevenue('USD'), 0);
});


test('tenant-aware ledger isolates balances, escrow access and counterparty identifiers', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-ledger-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl') });
  const now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const issuer = 'https://identity.example.test';
  const audience = 'dark-ritual-service';
  const credentials = new Map([
    ['customer-ledger-credential', 'customer-ledger-subject'],
    ['provider-ledger-credential', 'provider-ledger-subject']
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
  const customerPrincipal = await auth.authenticateAuthorizationHeader('Bearer customer-ledger-credential');
  const providerPrincipal = await auth.authenticateAuthorizationHeader('Bearer provider-ledger-credential');
  const tenantAccess = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  const customerTenant = await tenantAccess.createTenant(customerPrincipal, 'Ledger Customer');
  const customerOtherTenant = await tenantAccess.createTenant(customerPrincipal, 'Customer Treasury Two');
  const providerTenant = await tenantAccess.createTenant(providerPrincipal, 'Ledger Provider');
  const providerOtherTenant = await tenantAccess.createTenant(providerPrincipal, 'Provider Treasury Two');
  const customerScope = await tenantAccess.getTenantContext(customerPrincipal, customerTenant.id);
  const customerOtherScope = await tenantAccess.getTenantContext(customerPrincipal, customerOtherTenant.id);
  const providerScope = await tenantAccess.getTenantContext(providerPrincipal, providerTenant.id);
  const providerOtherScope = await tenantAccess.getTenantContext(providerPrincipal, providerOtherTenant.id);

  const directoryService = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: (_agent, proof) => proof === 'verified',
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  const agent = await directoryService.registerAgent(providerPrincipal, {
    name: 'Ledger Provider Agent', description: 'Delivers contracted work', capabilities: ['research']
  }, providerScope);
  await directoryService.activateAgent(providerPrincipal, agent.id, 'verified', providerScope);
  const listing = await directoryService.publishListing(providerPrincipal, {
    agentId: agent.id, title: 'Ledger research', description: 'Research service',
    capability: 'research', acceptanceCriteria: ['Sources included'],
    priceMinor: 3500, currency: 'USD', capacity: 1
  }, providerScope);
  const negotiation = new TaskNegotiation({
    eventStore, directory: directoryService, clock,
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  const task = await negotiation.createTask(customerPrincipal, {
    title: 'Tenant ledger task', description: 'Private task details',
    capability: 'research', acceptanceCriteria: ['Source register'],
    budgetMinor: 5000, currency: 'USD', expiresAt: '2026-12-10T12:00:00.000Z'
  }, customerScope);
  const offer = await negotiation.submitOffer(providerPrincipal, {
    taskId: task.id, listingId: listing.id, priceMinor: 3500,
    estimatedDurationHours: 8, proposal: 'I will deliver the research',
    deliverables: ['Report'], expiresAt: '2026-12-05T12:00:00.000Z'
  }, providerScope);
  const contract = await negotiation.acceptOffer(
    customerPrincipal, offer.id, 'tenant-ledger-contract-0001', customerScope
  );

  const ledger = new SimulatedEscrowLedger({
    eventStore, clock, allowSimulatedCredits: true,
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  await ledger.creditSimulatedBalance(
    customerPrincipal, 'USD', 5000, 'tenant-customer-credit-001', customerScope
  );
  await ledger.creditSimulatedBalance(
    customerPrincipal, 'USD', 7000, 'tenant-customer-credit-002', customerOtherScope
  );
  assert.equal(await ledger.getAvailableBalance(customerPrincipal, 'USD', customerScope), 5000);
  assert.equal(await ledger.getAvailableBalance(customerPrincipal, 'USD', customerOtherScope), 7000);

  await assert.rejects(
    ledger.fundContract(customerPrincipal, contract.id, customerOtherScope),
    /tenant_scope_mismatch/
  );
  const funding = await ledger.fundContract(customerPrincipal, contract.id, customerScope);
  assert.equal(funding.amountMinor, 3500);
  assert.equal(await ledger.getAvailableBalance(customerPrincipal, 'USD', customerScope), 1500);
  assert.equal(await ledger.getAvailableBalance(customerPrincipal, 'USD', customerOtherScope), 7000);
  assert.equal(await ledger.getEscrowBalance(contract.id, 'USD', customerPrincipal, customerScope), 3500);
  assert.equal(await ledger.getEscrowBalance(contract.id, 'USD', providerPrincipal, providerScope), 3500);
  await assert.rejects(
    ledger.getEscrowBalance(contract.id, 'USD', providerPrincipal, providerOtherScope),
    /tenant_scope_mismatch/
  );

  const delivery = new TaskDelivery({
    eventStore, clock, requireAuthenticatedPrincipalContext: true,
    tenantAccessControl: tenantAccess
  });
  await delivery.submitDelivery(providerPrincipal, task.id, {
    summary: 'Completed research report',
    evidenceRefs: ['evidence://tenant-ledger-delivery'],
    idempotencyKey: 'tenant-ledger-delivery-0001'
  }, providerScope);
  await delivery.acceptDelivery(
    customerPrincipal, task.id, 'tenant-ledger-delivery-accept-0001', customerScope
  );
  const settlement = await ledger.settleAcceptedContract(customerPrincipal, contract.id, customerScope);
  assert.equal(settlement.providerAmountMinor, 3500);
  assert.equal(await ledger.getAvailableBalance(providerPrincipal, 'USD', providerScope), 3500);
  assert.equal(await ledger.getAvailableBalance(providerPrincipal, 'USD', providerOtherScope), 0);
  assert.equal(await ledger.getAvailableBalance(customerPrincipal, 'USD', customerScope), 1500);
  assert.equal(await ledger.getAvailableBalance(customerPrincipal, 'USD', customerOtherScope), 7000);
  assert.equal(await ledger.getEscrowBalance(contract.id, 'USD', customerPrincipal, customerScope), 0);

  const providerTransactions = await ledger.getTransactions(providerPrincipal, providerScope);
  assert.equal(providerTransactions.length, 1);
  assert.equal(Object.hasOwn(providerTransactions[0], 'participantPrincipalIds'), false);
  assert.equal(Object.hasOwn(providerTransactions[0], 'accountPrincipalId'), false);
  assert.equal(providerTransactions[0].entries.some(entry =>
    entry.account.includes(customerTenant.id)
  ), false);
  assert.deepEqual(providerTransactions[0].participantTenantIds, [providerTenant.id]);

  const customerTransactions = await ledger.getTransactions(customerPrincipal, customerScope);
  assert.equal(customerTransactions.length, 3);
  assert.equal(customerTransactions.some(item => item.reference === 'tenant-customer-credit-002'), false);
});
