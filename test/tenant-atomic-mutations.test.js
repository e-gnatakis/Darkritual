// DARK RITUAL TEST MODULE: End-to-end revocation race protection for tenant-scoped service writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { TaskNegotiation } from '../src/core/task-negotiation.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';

test('task creation is denied when tenant membership is revoked immediately before append', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-write-race-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const clock = () => new Date('2026-12-04T12:00:00.000Z');
  const rawStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl'), clock });
  const issuer = 'https://identity.example.test';
  const audience = 'dark-ritual-service';
  const subjects = new Map([
    ['owner-test-token', 'owner-subject'],
    ['member-test-token', 'member-subject']
  ]);
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: issuer,
    expectedAudience: audience,
    clock,
    verifyCredential: async token => {
      const sub = subjects.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: issuer, sub, aud: audience, iat, exp: iat + 600 };
    }
  });
  const authenticate = token => authenticator.authenticateAuthorizationHeader('Bearer ' + token);
  const owner = await authenticate('owner-test-token');
  const member = await authenticate('member-test-token');
  const access = new TenantAccessControl({
    eventStore: rawStore,
    clock,
    requireAuthenticatedPrincipalContext: true
  });
  const tenant = await access.createTenant(owner, 'Race Test Tenant');
  await access.grantMembership(owner, tenant.id, member.id, 'member');
  const memberScope = await access.getTenantContext(member, tenant.id);

  let revokedAtWriteBoundary = false;
  const guardedStore = {
    read: rawStore.read.bind(rawStore),
    streamVersion: rawStore.streamVersion.bind(rawStore),
    transact: rawStore.transact.bind(rawStore),
    append: async options => {
      if (options.streamId === 'economy:global' && options.type === 'task.created' && !revokedAtWriteBoundary) {
        revokedAtWriteBoundary = true;
        await access.revokeMembership(owner, tenant.id, member.id);
      }
      return rawStore.append(options);
    }
  };
  const agentDirectory = new AgentEconomyDirectory({ eventStore: rawStore, clock });
  const negotiation = new TaskNegotiation({
    eventStore: guardedStore,
    directory: agentDirectory,
    clock,
    requireAuthenticatedPrincipalContext: true,
    tenantAccessControl: access
  });

  await assert.rejects(negotiation.createTask(member, {
    title: 'Atomic authorization test',
    description: 'This write must not survive concurrent membership revocation.',
    capability: 'research',
    acceptanceCriteria: ['No event is appended after revocation'],
    budgetMinor: 1000,
    currency: 'USD',
    expiresAt: '2026-12-10T12:00:00.000Z'
  }, memberScope), /tenant_access_denied/);

  assert.equal(revokedAtWriteBoundary, true);
  assert.equal((await rawStore.read({ streamId: 'economy:global' }))
    .some(event => event.type === 'task.created'), false);
});
