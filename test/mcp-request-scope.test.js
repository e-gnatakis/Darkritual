// DARK RITUAL TEST MODULE: Request-scoped authenticated MCP server isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createRequestScopedMcpServer } from '../src/mcp/create-server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerEconomyTools } from '../src/mcp/economy-tools.js';

const now = new Date('2026-12-04T17:00:00.000Z');
function makeAuthenticator() {
  return createPrincipalContextAuthenticator({
    verifyCredential: async token => ({
      iss: 'https://identity.example.test',
      sub: token.split('.')[0],
      aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 600
    }),
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(now)
  });
}

test('creates a distinct MCP server bound to each verified request principal', async () => {
  const seen = [];
  const authenticator = makeAuthenticator();
  const registerTools = (_server, context) => { seen.push(context.principalContext); };

  const first = await createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator,
    registerTools,
    clock: () => new Date(now)
  });
  const second = await createRequestScopedMcpServer({
    authorization: 'Bearer bob-account.signature',
    authenticator,
    registerTools,
    clock: () => new Date(now)
  });

  assert.notEqual(first, second);
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
  assert.notEqual(seen[0].id, seen[1].id);
});

test('rejects missing authentication before registering any tools', async () => {
  let invoked = false;
  await assert.rejects(createRequestScopedMcpServer({
    authorization: undefined,
    authenticator: makeAuthenticator(),
    registerTools: () => { invoked = true; },
    clock: () => new Date(now)
  }), /bearer_credential_required/);
  assert.equal(invoked, false);
});

test('does not accept caller-supplied principal contexts as identity', async () => {
  let invoked = false;
  await assert.rejects(createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    principalContext: { type: 'principal', id: 'attacker-controlled' },
    authenticator: makeAuthenticator(),
    registerTools: () => { invoked = true; },
    clock: () => new Date(now)
  }), /invalid_request_server_configuration/);
  assert.equal(invoked, false);
});

test('closes the request-scoped server when synchronous tool registration throws', async () => {
  await assert.rejects(createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator: makeAuthenticator(),
    registerTools: () => { throw new Error('registration_failed'); },
    clock: () => new Date(now)
  }), /registration_failed/);
});

test('rejects asynchronous tool registration and observes its rejected promise', async () => {
  await assert.rejects(createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator: makeAuthenticator(),
    registerTools: () => Promise.reject(new Error('async_registration_failed')),
    clock: () => new Date(now)
  }), /mcp_tool_registration_must_be_synchronous/);
  await new Promise(resolve => setImmediate(resolve));
});


test('aborts pending trusted tenant selection when the request signal is cancelled', async () => {
  const controller = new AbortController();
  let callbackSignal;
  const pending = createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator: makeAuthenticator(),
    tenantSelectionForRequest: (_principal, { signal }) => {
      callbackSignal = signal;
      return new Promise(() => {});
    },
    registerTools: () => assert.fail('aborted tenant selection must not register tools'),
    clock: () => new Date(now),
    signal: controller.signal
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbackSignal, controller.signal);
  controller.abort();
  await assert.rejects(pending, /mcp_request_aborted/);
});


test('binds a selected tenant only after checking current authenticated membership', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-request-scope-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const authenticator = makeAuthenticator();
  const clock = () => new Date(now);
  const owner = await authenticator.authenticateAuthorizationHeader('Bearer alice-account.signature');
  const outsider = await authenticator.authenticateAuthorizationHeader('Bearer bob-account.signature');
  const access = new TenantAccessControl({
    eventStore,
    clock,
    requireAuthenticatedPrincipalContext: true
  });
  const tenant = await access.createTenant(owner, 'Request scoped tenant');
  let captured;
  await createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator,
    tenantSelection: { requestedTenantId: tenant.id, minimumRole: 'owner' },
    tenantAccessControl: access,
    registerTools: (_server, context) => { captured = context; },
    clock
  });
  assert.equal(captured.principalContext.id, owner.id);
  assert.equal(captured.tenantContext.tenantId, tenant.id);
  assert.equal(captured.tenantContext.principalId, owner.id);

  await assert.rejects(createRequestScopedMcpServer({
    authorization: 'Bearer bob-account.signature',
    authenticator,
    tenantSelection: { requestedTenantId: tenant.id },
    tenantAccessControl: access,
    registerTools: () => assert.fail('outsider tools must not be registered'),
    clock
  }), /tenant_access_denied/);
  assert.notEqual(outsider.id, owner.id);
});

test('MCP protocol sessions expose tools bound to their own authenticated principal', async t => {
  const calls = [];
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(now),
    verifyCredential: async token => ({
      iss: 'https://identity.example.test',
      sub: token.split('.')[0],
      aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 600
    })
  });
  const services = {
    directory: {
      registerAgent: async (principalContext, input, tenantContext) => {
        calls.push({ principalId: principalContext.id, input, tenantContext });
        return { owner: principalContext.id };
      },
      activateAgent: async () => ({}),
      listAgents: async () => [],
      publishListing: async () => ({}),
      listListings: async () => []
    },
    negotiation: {
      createTask: async () => ({}), listOpenTasks: async () => [],
      submitOffer: async () => ({}), acceptOffer: async () => ({}),
      getTaskForPrincipal: async () => null
    },
    ledger: {
      creditSimulatedBalance: async () => ({}), fundContract: async () => ({}),
      settleAcceptedContract: async () => ({}), getAvailableBalance: async () => 0
    },
    delivery: {
      submitDelivery: async () => ({}), requestRevision: async () => ({}),
      acceptDelivery: async () => ({}), openDispute: async () => ({}),
      resolveDispute: async () => ({}), getTaskForPrincipal: async () => null
    },
    eventStore: { read: async () => [] }
  };

  async function connectSession(token) {
    const server = await createRequestScopedMcpServer({
      authorization: 'Bearer ' + token,
      authenticator,
      registerTools: (mcpServer, context) =>
        registerEconomyTools(mcpServer, { ...context, ...services }),
      clock: () => new Date(now)
    });
    const client = new Client({ name: 'dark-ritual-isolation-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    t.after(async () => {
      await client.close();
      await server.close();
    });
    const tools = await client.listTools();
    assert.ok(tools.tools.some(tool => tool.name === 'dark_ritual_register_agent'));
    return client;
  }

  const alice = await connectSession('alice-session-token.signature');
  const bob = await connectSession('bob-session-token.signature');
  await alice.callTool({
    name: 'dark_ritual_register_agent',
    arguments: {
      name: 'alice-agent', description: 'alice', capabilities: ['research'],
      idempotencyKey: 'alice-registration-0001'
    }
  });
  await bob.callTool({
    name: 'dark_ritual_register_agent',
    arguments: {
      name: 'bob-agent', description: 'bob', capabilities: ['research'],
      idempotencyKey: 'bob-registration-0000001'
    }
  });
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].principalId, calls[1].principalId);
  assert.equal(calls[0].input.name, 'alice-agent');
  assert.equal(calls[1].input.name, 'bob-agent');
});


test('stops awaiting credential verification when the request is aborted', async () => {
  const controller = new AbortController();
  let verifierSignal;
  const authenticator = {
    authenticateAuthorizationHeader(_authorization, { signal }) {
      verifierSignal = signal;
      // Simulate a provider adapter that has not yet completed its I/O.
      // The adapter receives the signal, but this test proves the factory
      // itself does not remain stuck awaiting the provider promise.
      return new Promise(() => {});
    }
  };
  const pending = createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator,
    registerTools: () => assert.fail('aborted authentication must not register tools'),
    clock: () => new Date(now),
    signal: controller.signal
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(verifierSignal, controller.signal);
  controller.abort();
  await assert.rejects(
    Promise.race([
      pending,
      new Promise((_, reject) => setTimeout(() => reject(new Error('abort_wait_timeout')), 50))
    ]),
    /mcp_request_aborted/
  );
});
