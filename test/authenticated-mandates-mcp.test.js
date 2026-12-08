// DARK RITUAL TEST MODULE: authenticated commercial mandate MCP integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createAuthenticatedEconomyServices, createAuthenticatedTaskExecutionGate, registerAuthenticatedEconomyTools } from '../src/mcp/authenticated-runtime.js';
import { createTaskCapabilityManifest } from '../src/core/task-capabilities.js';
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
  const providerPrincipal = await authenticator.authenticateAuthorizationHeader(
    'Bearer mandate-tool-provider-credential'
  );
  const childPrincipal = await authenticator.authenticateAuthorizationHeader(
    'Bearer mandate-tool-child-credential'
  );
  const services = createAuthenticatedEconomyServices({
    eventStore,
    clock,
    admissionVerifier: (_agent, proof) => proof === 'TEST_ADMISSION'
  });
  const tenant = await services.tenantAccessControl.createTenant(principalContext, 'Mandate MCP tenant');
  const tenantContext = await services.tenantAccessControl.getTenantContext(principalContext, tenant.id);
  await services.tenantAccessControl.grantMembership(principalContext, tenant.id, providerPrincipal.id, 'member');
  const providerTenantContext = await services.tenantAccessControl.getTenantContext(providerPrincipal, tenant.id);
  const agent = await services.directory.registerAgent(principalContext, {
    name: 'Mandate integration agent',
    description: 'Synthetic agent for authenticated mandate tool integration',
    capabilities: ['research']
  }, tenantContext);
  await services.directory.activateAgent(principalContext, agent.id, 'TEST_ADMISSION', tenantContext);
  const providerAgent = await services.directory.registerAgent(providerPrincipal, {
    name: 'Contract provider agent',
    description: 'Provider for mandate contract-bound reservation test',
    capabilities: ['research']
  }, providerTenantContext);
  await services.directory.activateAgent(providerPrincipal, providerAgent.id, 'TEST_ADMISSION', providerTenantContext);
  const listing = await services.directory.publishListing(providerPrincipal, {
    agentId: providerAgent.id,
    title: 'Research service',
    description: 'A test research service',
    capability: 'research',
    acceptanceCriteria: ['Provide the research result'],
    priceMinor: 300,
    currency: 'USD',
    capacity: 2,
    idempotencyKey: 'provider-listing-key-001'
  }, providerTenantContext);
  const task = await services.negotiation.createTask(principalContext, {
    title: 'Contract-backed research task',
    description: 'Research task used to test mandate contract binding',
    capability: 'research',
    acceptanceCriteria: ['Provide the research result'],
    budgetMinor: 500,
    currency: 'USD',
    expiresAt: new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    idempotencyKey: 'buyer-task-key-0001'
  }, tenantContext);
  const offer = await services.negotiation.submitOffer(providerPrincipal, {
    taskId: task.id,
    listingId: listing.id,
    priceMinor: 300,
    estimatedDurationHours: 1,
    proposal: 'I will deliver the research result.',
    deliverables: ['Research result'],
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    idempotencyKey: 'provider-offer-key-001'
  }, providerTenantContext);
  const contract = await services.negotiation.acceptOffer(
    principalContext, offer.id, 'buyer-accept-key-001', tenantContext
  );

  await services.tenantAccessControl.grantMembership(principalContext, tenant.id, childPrincipal.id, 'member');
  const childTenantContext = await services.tenantAccessControl.getTenantContext(childPrincipal, tenant.id);
  const childAgent = await services.directory.registerAgent(childPrincipal, {
    name: 'Delegated child agent',
    description: 'Child agent for mandate delegation policy test',
    capabilities: ['research']
  }, childTenantContext);
  await services.directory.activateAgent(childPrincipal, childAgent.id, 'TEST_ADMISSION', childTenantContext);

  const delegationMandate = await services.commercialMandates.createMandate(
    providerPrincipal,
    providerTenantContext,
    {
      agentId: providerAgent.id,
      objective: 'Delegate bounded research work to an explicitly approved child agent.',
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      allowedOperationClasses: ['research'],
      allowedCounterpartyIds: [childAgent.id],
      budgetMinor: 400,
      maxPerActionMinor: 200,
      maxPerTaskMinor: 400,
      currency: 'USD',
      delegationDepth: 1,
      subcontractorAllowlist: [childAgent.id],
      requiredEvidence: ['delivery-proof']
    }
  );
  const delegationReservation = await services.commercialMandates.authorizeAndReserve(
    providerPrincipal,
    providerTenantContext,
    {
      mandateId: delegationMandate.id,
      actionId: 'delegation-action-001',
      taskId: 'drt_child_task_planned_001',
      parentTaskId: task.id,
      contractId: contract.id,
      agentId: providerAgent.id,
      subcontractorAgentId: childAgent.id,
      counterpartyId: childAgent.id,
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  );
  assert.equal(delegationReservation.status, 'reserved');
  assert.equal(delegationReservation.parentTaskId, task.id);
  assert.equal(delegationReservation.subcontractorAgentId, childAgent.id);

  await assert.rejects(services.commercialMandates.authorizeAndReserve(
    providerPrincipal,
    providerTenantContext,
    {
      mandateId: delegationMandate.id,
      actionId: 'delegation-action-unauthorized-001',
      taskId: 'drt_child_task_planned_002',
      parentTaskId: task.id,
      contractId: contract.id,
      agentId: providerAgent.id,
      subcontractorAgentId: agent.id,
      counterpartyId: agent.id,
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  ), /mandate_delegation_denied/);
  const delegationRelease = await services.commercialMandates.releaseReservation(
    providerPrincipal, providerTenantContext, delegationReservation.id
  );
  assert.equal(delegationRelease.status, 'released');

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
      allowedCounterpartyIds: [providerAgent.id],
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

  const wrongTask = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: agent.id,
      actionId: 'research-wrong-task',
      taskId: 'unrelated-task-001',
      counterpartyId: providerAgent.id,
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  });
  assert.equal(wrongTask.isError, true);

  const wrongAgent = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: providerAgent.id,
      actionId: 'research-wrong-agent',
      taskId: task.id,
      counterpartyId: providerAgent.id,
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  });
  assert.equal(wrongAgent.isError, true);

  const wrongCounterparty = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: agent.id,
      actionId: 'research-wrong-party',
      taskId: task.id,
      counterpartyId: 'other-provider-agent',
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  });
  assert.equal(wrongCounterparty.isError, true);

  const overContractPrice = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: agent.id,
      actionId: 'research-over-price',
      taskId: task.id,
      counterpartyId: providerAgent.id,
      operationClass: 'research',
      amountMinor: 301,
      currency: 'USD'
    }
  });
  assert.equal(overContractPrice.isError, true);

  const reserveResult = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      agentId: agent.id,
      actionId: 'research-action-001',
      taskId: task.id,
      contractId: contract.id,
      counterpartyId: providerAgent.id,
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

  const releaseReservation = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: agent.id,
      actionId: 'research-action-release',
      taskId: task.id,
      counterpartyId: providerAgent.id,
      operationClass: 'research',
      amountMinor: 100,
      currency: 'USD'
    }
  });
  assert.equal(releaseReservation.isError, undefined);
  const releaseRecord = JSON.parse(releaseReservation.content[0].text);
  const releaseResult = await client.callTool({
    name: 'dark_ritual_release_mandate_reservation',
    arguments: { reservationId: releaseRecord.id }
  });
  assert.equal(JSON.parse(releaseResult.content[0].text).status, 'released');

  // This uses a synthetic executor only to verify authorization composition.
  // It does not launch an agent or perform a real external spend.
  const executionManifest = createTaskCapabilityManifest({
    taskId: task.id,
    contractId: contract.id,
    expiresAt: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
    allowedOperations: ['spend'],
    currency: 'USD',
    maxSpendMinor: 500,
    maxDelegationDepth: 0
  }, { clock });
  const executedActions = [];
  const executionGate = createAuthenticatedTaskExecutionGate({
    services,
    context: { principalContext, tenantContext },
    loadManifest: async requestedTaskId => requestedTaskId === task.id ? executionManifest : null,
    authorizeAgent: async input => input.taskId === task.id && input.agentId === agent.id,
    loadUsage: async () => ({ spentMinor: 250, delegationDepth: 0 }),
    executor: async input => {
      executedActions.push(input);
      return { simulatedExecutorResult: true };
    },
    resolveMandateActionContext: async input => ({
      mandateId: mandate.id,
      counterpartyId: providerAgent.id,
      operationClass: 'research'
    }),
    clock
  });
  const gatedExecution = await executionGate.execute({
    taskId: task.id,
    agentId: agent.id,
    action: {
      taskId: task.id,
      operation: 'spend',
      actionId: 'gate-spend-action-001',
      amountMinor: 75,
      currency: 'USD'
    }
  });
  assert.equal(gatedExecution.status, 'executed');
  assert.equal(gatedExecution.result.simulatedExecutorResult, true);
  assert.equal(executedActions.length, 1);
  assert.equal(executedActions[0].mandateReservationId, gatedExecution.mandateReservationId);
  const gateCommit = await services.commercialMandates.commitUsage(
    principalContext, tenantContext, gatedExecution.mandateReservationId, {
      evidenceTypes: ['delivery-proof']
    }
  );
  assert.equal(gateCommit.status, 'committed');

  const revokeResult = await client.callTool({
    name: 'dark_ritual_revoke_mandate',
    arguments: { mandateId: mandate.id }
  });
  assert.equal(JSON.parse(revokeResult.content[0].text).status, 'revoked');

  const idempotentReplay = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: agent.id,
      actionId: 'gate-spend-action-001',
      taskId: task.id,
      counterpartyId: providerAgent.id,
      operationClass: 'research',
      amountMinor: 75,
      currency: 'USD'
    }
  });
  assert.equal(idempotentReplay.isError, undefined);
  const replayedReservation = JSON.parse(idempotentReplay.content[0].text);
  assert.equal(replayedReservation.id, gatedExecution.mandateReservationId);
  assert.equal(replayedReservation.status, 'committed');

  const conflictingReplay = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      contractId: contract.id,
      agentId: agent.id,
      actionId: 'gate-spend-action-001',
      taskId: task.id,
      counterpartyId: providerAgent.id,
      operationClass: 'research',
      amountMinor: 75,
      currency: 'EUR'
    }
  });
  assert.equal(conflictingReplay.isError, true);

  const deniedReservation = await client.callTool({
    name: 'dark_ritual_authorize_mandate_action',
    arguments: {
      mandateId: mandate.id,
      agentId: agent.id,
      actionId: 'research-action-002',
      taskId: task.id,
      contractId: contract.id,
      counterpartyId: providerAgent.id,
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
