// DARK RITUAL TEST MODULE: Strict authenticated service composition.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createAuthenticatedEconomyServices, registerAuthenticatedEconomyTools } from '../src/mcp/authenticated-runtime.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// Use a fresh test-run clock so synthetic credentials do not expire as the calendar advances.
const now = new Date();

function makeAuthenticator() {
  return createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(now),
    verifyCredential: async token => ({
      iss: 'https://identity.example.test',
      sub: token,
      aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 600
    })
  });
}

async function makeRuntime(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-auth-runtime-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  return createAuthenticatedEconomyServices({ eventStore, clock: () => new Date(now) });
}

test('composes all economy services with strict authenticated principals and no simulated credits', async t => {
  const services = await makeRuntime(t);
  const authenticator = makeAuthenticator();
  const principal = await authenticator.authenticateAuthorizationHeader('Bearer runtime-owner-token-0001');

  const tenant = await services.tenantAccessControl.createTenant(principal, 'Authenticated runtime tenant');
  const tenantContext = await services.tenantAccessControl.getTenantContext(principal, tenant.id);
  const agent = await services.directory.registerAgent(principal, {
    name: 'Runtime QA agent',
    description: 'Synthetic authenticated runtime test agent',
    capabilities: ['research']
  }, tenantContext);

  assert.equal(agent.status, 'pending');
  assert.equal(agent.tenantId, tenant.id);
  await assert.rejects(
    services.directory.registerAgent(
      { type: 'principal', id: principal.id },
      { name: 'Forged agent', description: 'Must fail', capabilities: ['research'] },
      tenantContext
    ),
    /authenticated_principal_context_required/
  );
  await assert.rejects(
    services.ledger.creditSimulatedBalance(principal, 'TEST', 1000, 'synthetic-runtime-credit', tenantContext),
    /simulated_credit_disabled/
  );
});


test('integrates strict economy composition with stateless HTTP and tenant isolation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-auth-http-e2e-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const authenticator = makeAuthenticator();
  const services = createAuthenticatedEconomyServices({
    eventStore,
    clock: () => new Date(now)
  });
  const authenticate = token => authenticator.authenticateAuthorizationHeader(`Bearer ${token}`);
  const owner = await authenticate('runtime-http-owner-token-0001');
  const member = await authenticate('runtime-http-member-token-0001');
  const outsider = await authenticate('runtime-http-outsider-token-0001');
  const tenant = await services.tenantAccessControl.createTenant(owner, 'HTTP runtime tenant');
  await services.tenantAccessControl.grantMembership(owner, tenant.id, member.id, 'member');

  let registrations = 0;
  let handler;
  const httpServer = (await import('node:http')).createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  handler = (await import('../src/mcp/stateless-http.js')).createStatelessAuthenticatedMcpHttpHandler({
    authenticator,
    tenantAccessControl: services.tenantAccessControl,
    tenantSelectionForRequest: request => ({
      requestedTenantId: request.headers['x-tenant-id'],
      minimumRole: 'member'
    }),
    allowedHosts: [`127.0.0.1:${address.port}`],
    registerTools: (server, context) => {
      registrations += 1;
      registerAuthenticatedEconomyTools(server, context, services);
    }
  });
  const url = `http://127.0.0.1:${address.port}/mcp`;
  t.after(() => new Promise(resolve => httpServer.close(resolve)));

  const memberResponse = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer runtime-http-member-token-0001',
      'x-tenant-id': tenant.id,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 71, method: 'tools/list', params: {} })
  });
  assert.equal(memberResponse.status, 200);
  const memberPayload = await memberResponse.json();
  assert.ok(memberPayload.result.tools.some(tool => tool.name === 'dark_ritual_register_agent'));
  assert.equal(registrations, 1);

  const outsiderResponse = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer runtime-http-outsider-token-0001',
      'x-tenant-id': tenant.id,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 72, method: 'tools/list', params: {} })
  });
  assert.equal(outsiderResponse.status, 403);
  assert.equal((await outsiderResponse.json()).error.message, 'Tenant access denied');
  assert.equal(registrations, 1);
  assert.notEqual(owner.id, member.id);
  assert.notEqual(member.id, outsider.id);
});


test('rejects untrusted or ambiguous runtime configuration', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-auth-runtime-config-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });

  assert.throws(() => createAuthenticatedEconomyServices({
    eventStore,
    unexpectedIdentity: { type: 'principal', id: 'attacker' }
  }), /invalid_authenticated_runtime_configuration/);

  const hostile = { eventStore };
  Object.defineProperty(hostile, 'clock', {
    enumerable: true,
    get() { throw new Error('getter_must_not_execute'); }
  });
  assert.throws(() => createAuthenticatedEconomyServices(hostile), /invalid_authenticated_runtime_configuration/);
});

test('registers the existing economy catalogue only with a module-minted principal context', async t => {
  const services = await makeRuntime(t);
  const authenticator = makeAuthenticator();
  const principalContext = await authenticator.authenticateAuthorizationHeader('Bearer runtime-tool-owner-token-0001');
  const tenant = await services.tenantAccessControl.createTenant(principalContext, 'Tool registration tenant');
  const tenantContext = await services.tenantAccessControl.getTenantContext(principalContext, tenant.id);
  const server = new McpServer({ name: 'dark-ritual-runtime-test', version: '1.0.0' });

  registerAuthenticatedEconomyTools(server, { principalContext, tenantContext }, services);
  const client = new Client({ name: 'dark-ritual-runtime-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = await client.listTools();
  assert.ok(tools.tools.some(tool => tool.name === 'dark_ritual_register_agent'));
  await client.close();
  await server.close();

  const forgedServer = new McpServer({ name: 'dark-ritual-forged-test', version: '1.0.0' });
  assert.throws(() => registerAuthenticatedEconomyTools(
    forgedServer,
    { principalContext: { type: 'principal', id: principalContext.id }, tenantContext },
    services
  ), /invalid_authenticated_economy_tool_context/);
  await forgedServer.close();
});
