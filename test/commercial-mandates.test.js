// DARK RITUAL TEST MODULE: Commercial mandate authorization, revocation and atomic budget reservation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { CommercialMandateService } from '../src/core/commercial-mandates.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mandates-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'economy.jsonl') });
  let now = new Date('2026-12-08T00:00:00.000Z');
  const clock = () => new Date(now);
  const issuer = 'https://identity.example.test';
  const audience = 'dark-ritual-service';
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: issuer,
    expectedAudience: audience,
    clock,
    maxTokenLifetimeSeconds: 86400,
    verifyCredential: async token => {
      if (token !== 'mandate-owner-credential') throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: issuer, sub: 'mandate-owner-subject', aud: audience, iat, exp: iat + 86400 };
    }
  });
  const principal = await auth.authenticateAuthorizationHeader('Bearer mandate-owner-credential');
  const tenantAccess = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  const tenant = await tenantAccess.createTenant(principal, 'Mandate Team');
  const tenantContext = await tenantAccess.getTenantContext(principal, tenant.id);
  const agentDirectory = new AgentEconomyDirectory({
    eventStore, clock, admissionVerifier: (_agent, proof) => proof === 'test-proof',
    requireAuthenticatedPrincipalContext: true, tenantAccessControl: tenantAccess
  });
  const agent = await agentDirectory.registerAgent(principal, {
    name: 'Mandate Agent', description: 'Agent used by commercial mandate tests',
    capabilities: ['research', 'summarize']
  }, tenantContext);
  await agentDirectory.activateAgent(principal, agent.id, 'test-proof', tenantContext);
  const service = new CommercialMandateService({
    eventStore, tenantAccessControl: tenantAccess, clock
  });
  return {
    service, agentDirectory, agent, eventStore, principal, tenantAccess, tenant, tenantContext, clock,
    setNow(value) { now = new Date(value); }
  };
}

function mandateInput(overrides = {}) {
  return {
    agentId: 'agent-12345678',
    objective: 'Perform approved research tasks for this tenant.',
    validFrom: '2026-12-08T00:00:00.000Z',
    expiresAt: '2026-12-09T00:00:00.000Z',
    allowedOperationClasses: ['research', 'summarize'],
    allowedCounterpartyIds: ['agent-seller-001'],
    budgetMinor: 100,
    maxPerActionMinor: 60,
    maxPerTaskMinor: 100,
    currency: 'USD',
    delegationDepth: 1,
    subcontractorAllowlist: ['sub-agent-0001'],
    requiredEvidence: ['source-report'],
    ...overrides
  };
}

function reservationInput(mandateId, overrides = {}) {
  return {
    mandateId,
    actionId: 'action-0001',
    taskId: 'task-000001',
    counterpartyId: 'agent-seller-001',
    operationClass: 'research',
    amountMinor: 40,
    currency: 'USD',
    ...overrides
  };
}

test('creates a tenant-bound commercial mandate and reserves budget idempotently', async t => {
  const f = await fixture(t);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({ agentId: f.agent.id }));
  assert.equal(mandate.status, 'active');
  assert.equal(mandate.policyVersion, 1);
  assert.equal(mandate.budgetMinor, 100);
  const first = await f.service.authorizeAndReserve(
    f.principal, f.tenantContext, reservationInput(mandate.id)
  );
  const retry = await f.service.authorizeAndReserve(
    f.principal, f.tenantContext, reservationInput(mandate.id)
  );
  assert.equal(first.status, 'reserved');
  assert.equal(retry.id, first.id);
  await assert.rejects(
    f.service.commitUsage(f.principal, f.tenantContext, first.id),
    /mandate_required_evidence_missing/
  );
  const committed = await f.service.commitUsage(f.principal, f.tenantContext, first.id, {
    evidenceTypes: ['source-report']
  });
  assert.equal(committed.status, 'committed');
  assert.equal((await f.service.getMandate(f.principal, f.tenantContext, mandate.id)).status, 'active');
});

test('serializes concurrent reservations so the aggregate commercial budget cannot be exceeded', async t => {
  const f = await fixture(t);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({
    agentId: f.agent.id,
    maxPerActionMinor: 60,
    maxPerTaskMinor: 100
  }));
  const outcomes = await Promise.allSettled([
    f.service.authorizeAndReserve(f.principal, f.tenantContext,
      reservationInput(mandate.id, { actionId: 'action-0001', amountMinor: 60 })),
    f.service.authorizeAndReserve(f.principal, f.tenantContext,
      reservationInput(mandate.id, { actionId: 'action-0002', amountMinor: 60 }))
  ]);
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter(item => item.status === 'rejected').length, 1);
  assert.match(outcomes.find(item => item.status === 'rejected').reason.message, /mandate_budget_exceeded/);
});

test('enforces operation, counterparty, currency and per-action limits', async t => {
  const f = await fixture(t);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({ agentId: f.agent.id }));
  const cases = [
    { operationClass: 'withdraw' },
    { counterpartyId: 'unknown-counterparty' },
    { currency: 'EUR' },
    { amountMinor: 61 }
  ];
  const expected = [
    /mandate_operation_denied/,
    /mandate_counterparty_denied/,
    /mandate_currency_mismatch/,
    /mandate_action_limit_exceeded/
  ];
  for (let i = 0; i < cases.length; i++) {
    await assert.rejects(
      f.service.authorizeAndReserve(f.principal, f.tenantContext,
        reservationInput(mandate.id, { actionId: 'action-' + String(i + 1).padStart(4, '0'), ...cases[i] })),
      expected[i]
    );
  }
});

test('enforces one-level subcontractor allowlist and parent task budget aggregation', async t => {
  const f = await fixture(t);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({
    agentId: f.agent.id,
    maxPerActionMinor: 60,
    maxPerTaskMinor: 70
  }));
  await assert.rejects(
    f.service.authorizeAndReserve(f.principal, f.tenantContext,
      reservationInput(mandate.id, {
        parentTaskId: 'task-parent-0001',
        subcontractorAgentId: 'unapproved-agent'
      })),
    /mandate_delegation_denied/
  );
  await f.service.authorizeAndReserve(f.principal, f.tenantContext,
    reservationInput(mandate.id, {
      actionId: 'child-action-0001',
      taskId: 'child-task-0001',
      parentTaskId: 'task-parent-0001',
      subcontractorAgentId: 'sub-agent-0001',
      amountMinor: 40
    }));
  await assert.rejects(
    f.service.authorizeAndReserve(f.principal, f.tenantContext,
      reservationInput(mandate.id, {
        actionId: 'child-action-0002',
        taskId: 'child-task-0002',
        parentTaskId: 'task-parent-0001',
        subcontractorAgentId: 'sub-agent-0001',
        amountMinor: 40
      })),
    /mandate_task_limit_exceeded/
  );
});

test('revocation blocks new reservations and usage commitment but permits release', async t => {
  const f = await fixture(t);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({ agentId: f.agent.id }));
  const reservation = await f.service.authorizeAndReserve(
    f.principal, f.tenantContext, reservationInput(mandate.id)
  );
  await f.service.revokeMandate(f.principal, f.tenantContext, mandate.id);
  await assert.rejects(
    f.service.authorizeAndReserve(f.principal, f.tenantContext,
      reservationInput(mandate.id, { actionId: 'action-0002' })),
    /mandate_not_active/
  );
  await assert.rejects(
    f.service.commitUsage(f.principal, f.tenantContext, reservation.id),
    /mandate_not_active/
  );
  assert.equal((await f.service.releaseReservation(
    f.principal, f.tenantContext, reservation.id
  )).status, 'released');
  assert.equal((await f.service.getMandate(
    f.principal, f.tenantContext, mandate.id
  )).status, 'revoked');
});

test('rejects tenant capability mismatch and malformed budget hierarchies', async t => {
  const f = await fixture(t);
  const otherTenant = await f.tenantAccess.createTenant(f.principal, 'Other Mandate Team');
  const otherScope = await f.tenantAccess.getTenantContext(f.principal, otherTenant.id);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({ agentId: f.agent.id }));
  await assert.rejects(
    f.service.getMandate(f.principal, otherScope, mandate.id),
    /mandate_not_found/
  );
  await assert.rejects(
    f.service.createMandate(f.principal, f.tenantContext,
      mandateInput({ agentId: f.agent.id, maxPerActionMinor: 110 })),
    /budget_hierarchy/
  );
});

test('rejects expired mandates before reserving commercial budget', async t => {
  const f = await fixture(t);
  const mandate = await f.service.createMandate(f.principal, f.tenantContext, mandateInput({
    agentId: f.agent.id,
    expiresAt: '2026-12-08T01:00:00.000Z'
  }));
  f.setNow('2026-12-08T01:00:00.000Z');
  await assert.rejects(
    f.service.authorizeAndReserve(f.principal, f.tenantContext,
      reservationInput(mandate.id)),
    /expired_or_not_yet_valid/
  );
});

test('refuses mandates for unknown, cross-tenant or inactive agents', async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.service.createMandate(f.principal, f.tenantContext,
      mandateInput({ agentId: 'unknown-agent-123' })),
    /mandate_agent_not_owned_or_active/
  );

  const otherTenant = await f.tenantAccess.createTenant(f.principal, 'Separate Agent Team');
  const otherScope = await f.tenantAccess.getTenantContext(f.principal, otherTenant.id);
  const otherAgent = await f.agentDirectory.registerAgent(f.principal, {
    name: 'Other Team Agent', description: 'Belongs to a different tenant',
    capabilities: ['research']
  }, otherScope);
  await f.agentDirectory.activateAgent(f.principal, otherAgent.id, 'test-proof', otherScope);
  await assert.rejects(
    f.service.createMandate(f.principal, f.tenantContext,
      mandateInput({ agentId: otherAgent.id })),
    /mandate_agent_not_owned_or_active/
  );

  await f.agentDirectory.setAgentStatus(f.principal, f.agent.id, 'suspended', f.tenantContext);
  await assert.rejects(
    f.service.createMandate(f.principal, f.tenantContext,
      mandateInput({ agentId: f.agent.id })),
    /mandate_agent_not_owned_or_active/
  );
});
