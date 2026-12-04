// DARK RITUAL TEST MODULE: Economy MCP handlers are bound to trusted request context.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { registerEconomyTools } from '../src/mcp/economy-tools.js';

function fixture(overrides = {}) {
  const handlers = new Map();
  const calls = [];
  const server = {
    registerTool(name, _definition, handler) { handlers.set(name, handler); }
  };
  const services = {
    directory: {
      registerAgent: async (...args) => { calls.push(['registerAgent', ...args]); return { ok: true }; },
      activateAgent: async (...args) => { calls.push(['activateAgent', ...args]); return { ok: true }; },
      listAgents: async (...args) => { calls.push(['listAgents', ...args]); return []; },
      publishListing: async (...args) => { calls.push(['publishListing', ...args]); return { ok: true }; },
      listListings: async (...args) => { calls.push(['listListings', ...args]); return []; }
    },
    negotiation: {
      createTask: async (...args) => { calls.push(['createTask', ...args]); return { ok: true }; },
      listOpenTasks: async (...args) => { calls.push(['listOpenTasks', ...args]); return []; },
      submitOffer: async (...args) => { calls.push(['submitOffer', ...args]); return { ok: true }; },
      acceptOffer: async (...args) => { calls.push(['acceptOffer', ...args]); return { ok: true }; },
      getTaskForPrincipal: async (...args) => { calls.push(['getTaskForPrincipal', ...args]); return null; }
    },
    ledger: {
      creditSimulatedBalance: async (...args) => { calls.push(['creditSimulatedBalance', ...args]); return { ok: true }; },
      fundContract: async (...args) => { calls.push(['fundContract', ...args]); return { ok: true }; },
      settleAcceptedContract: async (...args) => { calls.push(['settleAcceptedContract', ...args]); return { ok: true }; },
      getAvailableBalance: async (...args) => { calls.push(['getAvailableBalance', ...args]); return 0; }
    },
    delivery: {
      submitDelivery: async (...args) => { calls.push(['submitDelivery', ...args]); return { ok: true }; },
      requestRevision: async (...args) => { calls.push(['requestRevision', ...args]); return { ok: true }; },
      acceptDelivery: async (...args) => { calls.push(['acceptDelivery', ...args]); return { ok: true }; },
      openDispute: async (...args) => { calls.push(['openDispute', ...args]); return { ok: true }; },
      resolveDispute: async (...args) => { calls.push(['resolveDispute', ...args]); return { ok: true }; },
      getTaskForPrincipal: async (...args) => { calls.push(['deliveryTaskRead', ...args]); return null; }
    },
    eventStore: { read: async () => [] },
    ...overrides
  };
  return { handlers, calls, server, services };
}

test('registers existing economy tools and binds identity from trusted closure, not tool arguments', async () => {
  const f = fixture();
  const principalContext = Object.freeze({ type: 'principal', id: 'principal-alice' });
  registerEconomyTools(f.server, { principalContext, localStdioAdapter: true, ...f.services });
  assert.ok(f.handlers.has('dark_ritual_register_agent'));
  assert.ok(f.handlers.has('dark_ritual_create_task'));
  assert.ok(f.handlers.has('dark_ritual_get_task'));

  await f.handlers.get('dark_ritual_register_agent')({
    name: 'agent-a',
    description: 'test agent',
    capabilities: ['research'],
    idempotencyKey: 'registration-key-0001',
    principalId: 'attacker-controlled'
  });
  const call = f.calls.find(item => item[0] === 'registerAgent');
  assert.equal(call[1], principalContext);
  assert.equal(call[2].principalId, 'attacker-controlled');
  assert.equal(call[3], null);
});

test('passes only a genuine authenticated tenant capability to tenant-aware services', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mcp-tools-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const now = new Date('2026-12-04T18:00:00.000Z');
  const clock = () => new Date(now);
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock,
    verifyCredential: async () => ({
      iss: 'https://identity.example.test',
      sub: 'alice',
      aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 600
    })
  });
  const principalContext = await authenticator.authenticateAuthorizationHeader(
    'Bearer alice-account.signature'
  );
  const tenantAccessControl = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  const tenant = await tenantAccessControl.createTenant(principalContext, 'MCP tool test');
  const tenantContext = await tenantAccessControl.getTenantContext(principalContext, tenant.id);
  const f = fixture({ eventStore });
  registerEconomyTools(f.server, {
    principalContext, tenantContext, tenantAccessControl, clock, ...f.services
  });
  await f.handlers.get('dark_ritual_create_task')({
    title: 'task', description: 'details', capability: 'research',
    acceptanceCriteria: ['result'], budgetMinor: 100, currency: 'USD',
    expiresAt: '2027-01-01T00:00:00.000Z', idempotencyKey: 'task-key-00000001'
  });
  const call = f.calls.find(item => item[0] === 'createTask');
  assert.equal(call[1], principalContext);
  assert.equal(call[3], tenantContext);
});

test('does not expose local development tools unless explicitly enabled', () => {
  const f = fixture();
  registerEconomyTools(f.server, {
    principalContext: { type: 'principal', id: 'local-principal' },
    localStdioAdapter: true,
    ...f.services
  });
  assert.equal(f.handlers.has('dark_ritual_activate_agent'), false);
  assert.equal(f.handlers.has('dark_ritual_simulate_credit'), false);
});

test('rejects structural principal contexts unless explicitly running the local stdio adapter', () => {
  const f = fixture();
  assert.throws(() => registerEconomyTools(f.server, {
    principalContext: { type: 'principal', id: 'forged-principal' },
    ...f.services
  }), /authenticated_principal_context_required/);
});

test('authenticated sessions cannot enable local development or simulated credit tools', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mcp-auth-flags-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const now = new Date('2026-12-04T18:00:00.000Z');
  const clock = () => new Date(now);
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock,
    verifyCredential: async () => ({
      iss: 'https://identity.example.test', sub: 'alice', aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000), exp: Math.floor(now.getTime() / 1000) + 600
    })
  });
  const principalContext = await authenticator.authenticateAuthorizationHeader('Bearer alice-account.signature');
  const f = fixture();
  assert.throws(() => registerEconomyTools(f.server, {
    principalContext, localDevMode: true, ...f.services
  }), /local_development_tools_forbidden_for_authenticated_sessions/);
});
