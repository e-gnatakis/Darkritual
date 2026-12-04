// DARK RITUAL TEST MODULE: Tenant-authorized Work Passport export and cross-tenant privacy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createTenantWorkPassport } from '../src/core/tenant-work-passport.js';

const ISSUER = 'https://identity.example.test';
const AUDIENCE = 'dark-ritual-service';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-passport-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const credentials = new Map([
    ['customer-credential-0001', 'customer-principal'],
    ['provider-credential-0001', 'provider-principal']
  ]);
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: ISSUER,
    expectedAudience: AUDIENCE,
    verifyCredential: async token => {
      const sub = credentials.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      const now = Math.floor(Date.now() / 1000);
      return { iss: ISSUER, sub, aud: AUDIENCE, iat: now, exp: now + 600 };
    }
  });
  const authenticate = token => auth.authenticateAuthorizationHeader('Bearer ' + token);
  const access = new TenantAccessControl({
    eventStore,
    requireAuthenticatedPrincipalContext: true
  });
  const customer = await authenticate('customer-credential-0001');
  const provider = await authenticate('provider-credential-0001');
  const customerTenant = await access.createTenant(customer, 'Customer team');
  const providerTenant = await access.createTenant(provider, 'Provider team');
  const unrelatedTenant = await access.createTenant(customer, 'Unrelated team');
  const customerScope = await access.getTenantContext(customer, customerTenant.id);
  const providerScope = await access.getTenantContext(provider, providerTenant.id);
  const unrelatedScope = await access.getTenantContext(customer, unrelatedTenant.id);

  const taskView = {
    id: 'drt_task_123456',
    createdAt: '2026-12-04T10:00:00.000Z',
    expiresAt: '2026-12-11T10:00:00.000Z',
    contract: {
      id: 'drc_contract_123456',
      taskId: 'drt_task_123456',
      customerPrincipalId: customer.id,
      providerPrincipalId: provider.id,
      customerTenantId: customerTenant.id,
      providerTenantId: providerTenant.id,
      providerAgentId: 'dra_agent_123456',
      acceptedAt: '2026-12-04T10:05:00.000Z',
      terms: {
        title: 'Private protocol review',
        description: 'Customer-only contract scope.',
        capability: 'research',
        acceptanceCriteria: ['Cite primary sources'],
        deliverables: ['Research report'],
        priceMinor: 2500,
        currency: 'USD',
        estimatedDurationHours: 8,
        platformFeeBps: 0
      }
    }
  };
  const deliveryView = {
    id: taskView.id,
    status: 'accepted',
    delivery: {
      id: 'drd_delivery_123456',
      status: 'accepted',
      revision: 1,
      summary: 'Private delivery summary.',
      evidenceRefs: ['https://private.example/report.pdf'],
      submittedAt: '2026-12-04T14:00:00.000Z',
      acceptedAt: '2026-12-04T15:00:00.000Z'
    }
  };
  const events = [
    {
      id: 'evt-task-created',
      type: 'task.created',
      at: '2026-12-04T10:00:00.000Z',
      actor: { id: customer.id },
      payload: { task: { id: taskView.id, customerTenantId: customerTenant.id } }
    },
    {
      id: 'evt-contract-formed',
      type: 'task.contract_formed',
      at: '2026-12-04T10:05:00.000Z',
      actor: { id: customer.id },
      payload: { taskId: taskView.id, contract: taskView.contract }
    },
    {
      id: 'evt-delivery-submitted',
      type: 'task.delivery_submitted',
      at: '2026-12-04T14:00:00.000Z',
      actor: { id: provider.id },
      payload: {
        taskId: taskView.id,
        delivery: { taskId: taskView.id, providerTenantId: providerTenant.id }
      }
    }
  ];
  const negotiation = {
    async getTaskForPrincipal(principalContext, taskId, tenantContext) {
      assert.equal(principalContext.id, tenantContext.principalId);
      assert.equal(taskId, taskView.id);
      return structuredClone(taskView);
    }
  };
  const delivery = {
    async getTaskForPrincipal(principalContext, taskId, tenantContext) {
      assert.equal(principalContext.id, tenantContext.principalId);
      assert.equal(taskId, taskView.id);
      return structuredClone(deliveryView);
    }
  };
  const passportEventStore = {
    async read({ streamId }) {
      assert.equal(streamId, 'economy:global');
      return structuredClone(events);
    }
  };
  const build = (principalContext, tenantContext, extra = {}) => createTenantWorkPassport({
    tenantAccessControl: access,
    tenantContext,
    principalContext,
    taskId: taskView.id,
    negotiation,
    delivery,
    eventStore: passportEventStore,
    ...extra
  });

  return {
    eventStore, access, customer, provider, customerScope, providerScope, unrelatedScope,
    customerTenant, providerTenant, taskView, deliveryView, events, negotiation, delivery, build
  };
}

test('customer and provider tenant members receive only their tenant-visible passport timeline', async t => {
  const f = await fixture(t);
  const customerPassport = await f.build(f.customer, f.customerScope, {
    generatedAt: '2026-12-04T16:00:00.000Z'
  });
  const providerPassport = await f.build(f.provider, f.providerScope, {
    generatedAt: '2026-12-04T16:00:00.000Z'
  });

  assert.equal(customerPassport.timeline.length, 3);
  assert.equal(providerPassport.timeline.length, 2);
  assert.equal(customerPassport.integrity.algorithm, 'SHA-256');
  assert.equal(providerPassport.integrity.algorithm, 'SHA-256');
  assert.equal(JSON.stringify(providerPassport).includes('evt-task-created'), false);
});

test('tenant passport rejects a principal that differs from the capability owner before service reads', async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.build(f.provider, f.customerScope),
    /tenant_principal_mismatch/
  );
});

test('tenant passport rejects a reconstructed principal even when its ID matches the capability', async t => {
  const f = await fixture(t);
  const reconstructedPrincipal = { ...f.customer };

  await assert.rejects(
    f.build(reconstructedPrincipal, f.customerScope),
    /authenticated_principal_context_required/
  );
});

test('same principal cannot export a contract through an unrelated tenant scope', async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.build(f.customer, f.unrelatedScope),
    /work_passport_tenant_access_denied/
  );
});

test('revoked tenant membership invalidates an already-issued passport scope', async t => {
  const f = await fixture(t);
  await f.access.grantMembership(f.provider, f.providerTenant.id, f.customer.id, 'member');
  const memberScope = await f.access.getTenantContext(f.customer, f.providerTenant.id);
  await f.access.revokeMembership(f.provider, f.providerTenant.id, f.customer.id);

  await assert.rejects(
    f.build(f.customer, memberScope),
    /tenant_access_denied/
  );
});


test('tenant passport denies history export when membership is revoked before its event snapshot', async t => {
  const f = await fixture(t);
  await f.access.grantMembership(f.provider, f.providerTenant.id, f.customer.id, 'member');
  const memberScope = await f.access.getTenantContext(f.customer, f.providerTenant.id);
  let revokedAtHistoryRead = false;
  const guardedStore = {
    read: async options => {
      if (options.streamId === 'economy:global' && options.guard && !revokedAtHistoryRead) {
        revokedAtHistoryRead = true;
        await f.access.revokeMembership(f.provider, f.providerTenant.id, f.customer.id);
      }
      return f.eventStore.read(options);
    }
  };

  await assert.rejects(
    createTenantWorkPassport({
      tenantAccessControl: f.access,
      tenantContext: memberScope,
      principalContext: f.customer,
      taskId: f.taskView.id,
      negotiation: f.negotiation,
      delivery: f.delivery,
      eventStore: guardedStore
    }),
    /tenant_access_denied/
  );
  assert.equal(revokedAtHistoryRead, true);
});
