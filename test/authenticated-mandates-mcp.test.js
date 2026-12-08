// DARK RITUAL TEST MODULE: authenticated commercial mandate MCP integration.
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

test('authenticated MCP tools create, reserve, commit, read and revoke commercial mandates', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mandate-mcp-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const now = new Date();
  const clock = () => new Date(now);
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock,
    verifyCredential: async token => ({
      iss: 'https://identity.example.test',
      sub: token,
      aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 3600
    })
  });
  const principalContext = await authenticator.authenticateAuthorizationHeader(
    'Bearer mandate-tool-owner-credential'
  );
  const services = createAuthenticatedEconomyServices({
    eventStore,
    clock,
    admissionVerifier: (_agent, proof) => proof === 'TEST_ADMISSION'
  });
  const tenant = await services.tenantAccessControl.createTenant(principalContext, 'Mandate MCP tenant');
  const tenantContext = await services.tenantAccessControl.getTenantContext(principalContext, tenant.id);
  const agent = await services.directory.registerAgent(principalContext, {
    name: 'Mandate integration agent',
    description: 'Synthetic agent for authenticated mandate tool integration',
    capabilities: ['research']
  }, tenantContext);
  await services.directory.activateAgent(principalContext, agent.id, 'TEST_ADMISSION', tenantContext);

  const server = new McpServer({ name: 'dark-ritual-mandate-integration', version: '1.0.0' });
  registerAuthenticatedEconomyTools(server, { principalContext, tenantContext }, services);
  const client = new Client({ name: 'dark-ritual-mandate-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const listed = await client.listTools();
  const names = new Set(listed.tools.map(tool => tool.name));
  for (const name of [
    'dark_ritual_create_mandate',
    'dark_ritual_get_mandate',
    'dark_ritual_revoke_mandate',
    'dark_ritual_authorize_mandate_action',
    'dark_ritual_commit_mandate_usage',
    'dark_ritual_release_mandate_reservation'
  ]) assert.ok(names.has(name), name);

  const createResult = await client.callTool({
    name: 'dark_ritual_create_mandate',
    arguments: {
      agentId: agent.id,
      objective: 'Perform approved research tasks for this tenant.',
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      allowedOperationClasses: ['research'],
      allowedCounterpartyIds: ['agent-counterparty-01'],
      budgetMinor: 1000,
      maxPerActionMinor: 600,
      maxPerTaskMinor: 1000,
      currency: 'USD',
      delegationDepth: 0,
      requiredEvidence: ['delivery-proof']
    }
  });
  assert.equal(createResult.isError, undefined);
  const mandate = JSON.parse(createResult.content[0].text);
  assert.equal(mandate.status, 'active');
  assert.equal(mandate.agentId, agent.id);

  const reserveResult = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      actionId: 'research-action-001',
      taskId: 'commercial-task-001',
      counterpartyId: 'agent-counterparty-01',
      operationClass: 'research',
      amountMinor: 250,
      currency: 'USD'
    }
  });
  assert.equal(reserveResult.isError, undefined);
  const reservation = JSON.parse(reserveResult.content[0].text);
  assert.equal(reservation.status, 'reserved');
  assert.equal(reservation.amountMinor, 250);

  const missingEvidence = await client.callTool({
    name: 'dark_ritual_commit_mandate_usage',
    arguments: { reservationId: reservation.id }
  });
  assert.equal(missingEvidence.isError, true);

  const commitResult = await client.callTool({
    name: 'dark_ritual_commit_mandate_usage',
    arguments: {
      reservationId: reservation.id,
      evidenceTypes: ['delivery-proof']
    }
  });
  assert.equal(commitResult.isError, undefined);
  assert.equal(JSON.parse(commitResult.content[0].text).status, 'committed');

  const readResult = await client.callTool({
    name: 'dark_ritual_get_mandate',
    arguments: { mandateId: mandate.id }
  });
  assert.equal(JSON.parse(readResult.content[0].text).id, mandate.id);

  const revokeResult = await client.callTool({
    name: 'dark_ritual_revoke_mandate',
    arguments: { mandateId: mandate.id }
  });
  assert.equal(JSON.parse(revokeResult.content[0].text).status, 'revoked');

  const deniedReservation = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      actionId: 'research-action-002',
      taskId: 'commercial-task-002',
      counterpartyId: 'agent-counterparty-01',
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  });
  assert.equal(deniedReservation.isError, true);
});

test('omits mandate tools from authenticated sessions without tenant scope', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mandate-no-tenant-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const services = createAuthenticatedEconomyServices({ eventStore });
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    verifyCredential: async token => ({
      iss: 'https://identity.example.test',
      sub: token,
      aud: 'dark-ritual-api',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600
    })
  });
  const principalContext = await authenticator.authenticateAuthorizationHeader('Bearer no-tenant-mandate-user');
  const server = new McpServer({ name: 'dark-ritual-no-tenant', version: '1.0.0' });
  registerAuthenticatedEconomyTools(server, { principalContext }, services);
  const client = new Client({ name: 'dark-ritual-no-tenant-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = await client.listTools();
  assert.equal(tools.tools.some(tool => tool.name.includes('mandate')), false);
  await client.close();
  await server.close();
});
test('does not expose authenticated commercial mandate tools on the local stdio adapter', async () => {
  const { registerEconomyTools } = await import('../src/mcp/economy-tools.js');
  const server = new McpServer({ name: 'dark-ritual-local-tool-boundary', version: '1.0.0' });
  registerEconomyTools(server, {
    principalContext: { type: 'principal', id: 'local-operator' },
    directory: {},
    negotiation: {},
    ledger: {},
    delivery: {},
    eventStore: { read: async () => [] },
    localStdioAdapter: true
  });
  const client = new Client({ name: 'dark-ritual-local-tool-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const tools = await client.listTools();
  assert.equal(tools.tools.some(tool => tool.name.startsWith('dark_ritual_') && tool.name.includes('mandate')), false);
  await client.close();
  await server.close();
});
