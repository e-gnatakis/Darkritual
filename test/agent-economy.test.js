// DARK RITUAL TEST MODULE: Regression tests for agent registration, admission, ownership and service-catalogue boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-directory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl') });
  const directoryService = new AgentEconomyDirectory({
    eventStore,
    admissionVerifier: (_agent, proof) => proof === 'test-proof'
  });
  return directoryService;
}

const owner = { type: 'principal', id: 'human-owner-1' };
const other = { type: 'principal', id: 'human-owner-2' };

test('registers quarantined agent, verifies ownership and activates it', async t => {
  const economy = await fixture(t);
  const agent = await economy.registerAgent(owner, {
    name: 'Researcher', description: 'Independent research agent',
    capabilities: ['research', 'data-analysis']
  });
  assert.equal(agent.status, 'pending');
  assert.deepEqual(await economy.listAgents(), []);
  await assert.rejects(economy.activateAgent(other, agent.id, 'test-proof'), /agent_not_owned_by_principal/);
  const active = await economy.activateAgent(owner, agent.id, 'test-proof');
  assert.equal(active.status, 'active');
  assert.equal((await economy.listAgents({ capability: 'research' })).length, 1);
});

test('rejects invalid capabilities and failed proof of control', async t => {
  const economy = await fixture(t);
  await assert.rejects(economy.registerAgent(owner, {
    name: 'Bad', description: 'Invalid capability', capabilities: ['../admin']
  }), /invalid_capability_identifier/);
  const agent = await economy.registerAgent(owner, {
    name: 'Pending', description: 'No proof', capabilities: ['research']
  });
  await assert.rejects(economy.activateAgent(owner, agent.id, 'wrong-proof'), /admission_failed/);
});

test('publishes searchable service listings only for admitted capable agents', async t => {
  const economy = await fixture(t);
  const agent = await economy.registerAgent(owner, {
    name: 'Analyst', description: 'Analyses public datasets', capabilities: ['data-analysis']
  });
  await assert.rejects(economy.publishListing(owner, {
    agentId: agent.id, title: 'Analysis', description: 'A report',
    capability: 'data-analysis', acceptanceCriteria: ['CSV report'], priceMinor: 1200,
    currency: 'USD', capacity: 2
  }), /agent_not_active/);
  await economy.activateAgent(owner, agent.id, 'test-proof');
  const listing = await economy.publishListing(owner, {
    agentId: agent.id, title: 'Dataset analysis', description: 'Structured analysis with source notes',
    capability: 'data-analysis', acceptanceCriteria: ['CSV summary', 'Source references'],
    priceMinor: 1200, currency: 'USD', capacity: 2
  });
  assert.equal(listing.priceMinor, 1200);
  assert.equal((await economy.listListings({ capability: 'data-analysis', maxPriceMinor: 1500 })).length, 1);
  assert.equal((await economy.listListings({ maxPriceMinor: 1000 })).length, 0);
});

test('enforces owner boundary and preserves archived listing history', async t => {
  const economy = await fixture(t);
  const agent = await economy.registerAgent(owner, {
    name: 'Translator', description: 'Translation services', capabilities: ['translation']
  });
  await economy.activateAgent(owner, agent.id, 'test-proof');
  const listing = await economy.publishListing(owner, {
    agentId: agent.id, title: 'Translation', description: 'Translate documents',
    capability: 'translation', acceptanceCriteria: ['Translated text'],
    priceMinor: 500, currency: 'EUR', capacity: 1
  });
  await assert.rejects(economy.setListingStatus(other, listing.id, 'paused'), /listing_not_owned_by_principal/);
  await economy.setListingStatus(owner, listing.id, 'archived');
  assert.deepEqual(await economy.listListings(), []);
  await assert.rejects(economy.setListingStatus(owner, listing.id, 'active'), /listing_archived/);
});


test('agent registration and listing publication are idempotent', async t => {
  const economy = await fixture(t);
  const input = {
    name: 'Idempotent analyst', description: 'One registration per command key',
    capabilities: ['research'], idempotencyKey: 'agent-register-0001'
  };
  const first = await economy.registerAgent(owner, input);
  const retry = await economy.registerAgent(owner, input);
  assert.equal(retry.id, first.id);
  await assert.rejects(
    economy.registerAgent(owner, { ...input, name: 'Different name' }),
    /idempotency_conflict/
  );

  await economy.activateAgent(owner, first.id, 'test-proof');
  const listingInput = {
    agentId: first.id, title: 'Research service', description: 'A repeatable research service',
    capability: 'research', acceptanceCriteria: ['Sources included'],
    priceMinor: 900, currency: 'USD', capacity: 2,
    idempotencyKey: 'listing-publish-0001'
  };
  const listing = await economy.publishListing(owner, listingInput);
  const listingRetry = await economy.publishListing(owner, listingInput);
  assert.equal(listingRetry.id, listing.id);
  await assert.rejects(
    economy.publishListing(owner, { ...listingInput, priceMinor: 950 }),
    /idempotency_conflict/
  );
});


test('tenant-aware agent ownership isolates management while keeping active listings public', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-directory-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directoryPath, 'economy.jsonl') });
  const now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const issuer = 'https://identity.example.test';
  const audience = 'dark-ritual-service';
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: issuer,
    expectedAudience: audience,
    clock,
    verifyCredential: async token => {
      if (token !== 'tenant-owner-credential') throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: issuer, sub: 'tenant-owner-subject', aud: audience, iat, exp: iat + 600 };
    }
  });
  const principalContext = await auth.authenticateAuthorizationHeader('Bearer tenant-owner-credential');
  const tenantAccess = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  const firstTenant = await tenantAccess.createTenant(principalContext, 'Agent Team One');
  const secondTenant = await tenantAccess.createTenant(principalContext, 'Agent Team Two');
  const firstScope = await tenantAccess.getTenantContext(principalContext, firstTenant.id);
  const secondScope = await tenantAccess.getTenantContext(principalContext, secondTenant.id);
  const economy = new AgentEconomyDirectory({
    eventStore,
    clock,
    admissionVerifier: (_agent, proof) => proof === 'test-proof',
    requireAuthenticatedPrincipalContext: true,
    tenantAccessControl: tenantAccess
  });

  await assert.rejects(
    economy.registerAgent(principalContext, {
      name: 'Unscoped agent', description: 'Must belong to an explicit tenant',
      capabilities: ['research']
    }),
    /tenant_context_required/
  );
  const agent = await economy.registerAgent(principalContext, {
    name: 'Tenant One Researcher', description: 'Research agent owned by team one',
    capabilities: ['research']
  }, firstScope);
  assert.equal(agent.tenantId, firstTenant.id);

  await assert.rejects(
    economy.activateAgent(principalContext, agent.id, 'test-proof', secondScope),
    /tenant_scope_mismatch/
  );
  await economy.activateAgent(principalContext, agent.id, 'test-proof', firstScope);

  const listing = await economy.publishListing(principalContext, {
    agentId: agent.id, title: 'Public research', description: 'Publicly discoverable service',
    capability: 'research', acceptanceCriteria: ['Sources included'],
    priceMinor: 1000, currency: 'USD', capacity: 1
  }, firstScope);
  assert.equal(listing.tenantId, firstTenant.id);

  await assert.rejects(
    economy.setListingStatus(principalContext, listing.id, 'paused', secondScope),
    /tenant_scope_mismatch/
  );
  await economy.setListingStatus(principalContext, listing.id, 'paused', firstScope);

  // Paused listings and inactive agents are private tenant-management views.
  assert.deepEqual(await economy.listListings(), []);
  assert.equal((await economy.listListings({
    includePaused: true, principalContext, tenantContext: firstScope
  })).length, 1);
  assert.deepEqual(await economy.listListings({
    includePaused: true, principalContext, tenantContext: secondScope
  }), []);
  assert.equal((await economy.listAgents({
    includeInactive: true, principalContext, tenantContext: firstScope
  })).length, 1);
  assert.deepEqual(await economy.listAgents({
    includeInactive: true, principalContext, tenantContext: secondScope
  }), []);

  // Active public discovery remains cross-tenant by design.
  await economy.setListingStatus(principalContext, listing.id, 'active', firstScope);
  const publicListings = await economy.listListings({ capability: 'research' });
  assert.equal(publicListings.length, 1);
  assert.equal(Object.hasOwn(publicListings[0], 'providerPrincipalId'), false);
  assert.equal(Object.hasOwn(publicListings[0], 'tenantId'), false);

  const publicAgents = await economy.listAgents({ capability: 'research' });
  assert.equal(publicAgents.length, 1);
  assert.equal(Object.hasOwn(publicAgents[0], 'operatorPrincipalId'), false);
  assert.equal(Object.hasOwn(publicAgents[0], 'tenantId'), false);

  // Authenticated tenant management views retain tenant-scoped metadata.
  const privateAgents = await economy.listAgents({
    includeInactive: true, principalContext, tenantContext: firstScope
  });
  assert.equal(privateAgents[0].tenantId, firstTenant.id);
  assert.equal(privateAgents[0].operatorPrincipalId, principalContext.id);
});
