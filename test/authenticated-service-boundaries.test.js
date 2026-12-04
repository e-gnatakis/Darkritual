// DARK RITUAL TEST MODULE: Ensure remote service mode rejects caller-forged principal objects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TaskNegotiation } from '../src/core/task-negotiation.js';
import { TaskDelivery } from '../src/core/task-delivery.js';
import { SimulatedEscrowLedger } from '../src/core/simulated-escrow-ledger.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';

const ISSUER = 'https://identity.example.test';
const AUDIENCE = 'dark-ritual-service';

function authenticator(clock) {
  return createPrincipalContextAuthenticator({
    expectedIssuer: ISSUER,
    expectedAudience: AUDIENCE,
    clock,
    maxTokenLifetimeSeconds: 3600,
    // Test-only verifier: production must supply a real signature-verifying adapter.
    verifyCredential: async token => {
      if (token !== 'test-only-credential-123456') throw new Error('invalid_test_credential');
      const now = Math.floor(clock().getTime() / 1000);
      return { iss: ISSUER, sub: 'operator-123', aud: AUDIENCE, iat: now, exp: now + 600 };
    }
  });
}

test('strict service boundaries reject forged structural principals across marketplace and ledger services', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-auth-boundary-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directoryPath, 'events.jsonl') });
  const now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const forged = { type: 'principal', id: 'victim-principal' };

  const directory = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: () => true,
    requireAuthenticatedPrincipalContext: true
  });
  const negotiation = new TaskNegotiation({
    eventStore, directory, clock, requireAuthenticatedPrincipalContext: true
  });
  const delivery = new TaskDelivery({
    eventStore, clock, disputeResolverPrincipalId: 'resolver-principal',
    requireAuthenticatedPrincipalContext: true
  });
  const ledger = new SimulatedEscrowLedger({
    eventStore, clock, allowSimulatedCredits: true,
    requireAuthenticatedPrincipalContext: true
  });

  await assert.rejects(directory.registerAgent(forged, {
    name: 'Forged agent', description: 'Must not be admitted', capabilities: ['research']
  }), /authenticated_principal_context_required/);
  await assert.rejects(negotiation.createTask(forged, {}), /authenticated_principal_context_required/);
  await assert.rejects(delivery.submitDelivery(forged, 'task-for-victim', {}), /authenticated_principal_context_required/);
  await assert.rejects(ledger.getAvailableBalance(forged, 'USD'), /authenticated_principal_context_required/);

  const minted = await authenticator(clock).authenticateAuthorizationHeader('Bearer test-only-credential-123456');
  const admitted = await directory.registerAgent(minted, {
    name: 'Verified context agent', description: 'Created with a module-minted context',
    capabilities: ['research']
  });
  assert.equal(admitted.operatorPrincipalId, minted.id);
  assert.notEqual(admitted.operatorPrincipalId, forged.id);
});

test('strict service boundaries reject an authentic context after its expiry', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-auth-expiry-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directoryPath, 'events.jsonl') });
  let now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const context = await authenticator(clock).authenticateAuthorizationHeader('Bearer test-only-credential-123456');
  const directory = new AgentEconomyDirectory({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });

  now = new Date('2026-12-04T12:11:00.000Z');
  await assert.rejects(directory.registerAgent(context, {
    name: 'Expired context', description: 'Must fail closed', capabilities: ['research']
  }), /principal_context_expired/);
});

test('legacy local prototype mode remains explicit and backward-compatible', async t => {
  const directoryPath = await mkdtemp(join(tmpdir(), 'dark-ritual-local-principal-'));
  t.after(() => rm(directoryPath, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directoryPath, 'events.jsonl') });
  const directory = new AgentEconomyDirectory({
    eventStore, admissionVerifier: () => true
  });
  const local = { type: 'principal', id: 'local-test-principal' };
  const agent = await directory.registerAgent(local, {
    name: 'Local test agent', description: 'Only for local prototype tests',
    capabilities: ['research']
  });
  assert.equal(agent.operatorPrincipalId, local.id);
});
