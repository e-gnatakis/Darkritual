// DARK RITUAL TEST MODULE: Tenant membership, role hierarchy and forged-scope resistance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl, assertTenantContext, createTenantMutationGuard } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';

const ISSUER = 'https://identity.example.test';
const AUDIENCE = 'dark-ritual-service';
const CREDENTIALS = new Map([
  ['owner-credential-000001', 'owner-subject'],
  ['owner-credential-000002', 'second-owner-subject'],
  ['admin-credential-000001', 'admin-subject'],
  ['member-credential-000001', 'member-subject'],
  ['viewer-credential-000001', 'viewer-subject'],
  ['outsider-credential-0001', 'outsider-subject']
]);

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-tenant-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: ISSUER, expectedAudience: AUDIENCE, clock,
    verifyCredential: async token => {
      const sub = CREDENTIALS.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: ISSUER, sub, aud: AUDIENCE, iat, exp: iat + 600 };
    }
  });
  const authenticate = token => auth.authenticateAuthorizationHeader('Bearer ' + token);
  const access = new TenantAccessControl({
    eventStore, clock, requireAuthenticatedPrincipalContext: true
  });
  return { access, authenticate, clock, eventStore };
}

test('creates tenant and issues scoped contexts only to active members', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Research Operations');
  const ownerScope = await f.access.getTenantContext(owner, tenant.id);
  assert.equal(ownerScope.role, 'owner');
  assert.equal(ownerScope.tenantId, tenant.id);
  await assert.rejects(
    f.access.getTenantContext(await f.authenticate('outsider-credential-0001'), tenant.id),
    /tenant_access_denied/
  );
});

test('enforces role hierarchy and prevents admins from granting admin or owner', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const admin = await f.authenticate('admin-credential-000001');
  const member = await f.authenticate('member-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Engineering');
  await f.access.grantMembership(owner, tenant.id, admin.id, 'admin');
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  await assert.rejects(
    f.access.grantMembership(admin, tenant.id, 'prn_new-admin-123456', 'admin'),
    /tenant_owner_authorization_required/
  );
  await assert.rejects(
    f.access.grantMembership(member, tenant.id, 'prn_new-viewer-123456', 'viewer'),
    /tenant_membership_admin_required/
  );
  const memberScope = await f.access.getTenantContext(member, tenant.id);
  assertTenantContext(memberScope, { tenantId: tenant.id, minimumRole: 'member', clock: f.clock });
  assert.throws(
    () => assertTenantContext(memberScope, { tenantId: tenant.id, minimumRole: 'admin', clock: f.clock }),
    /tenant_role_insufficient/
  );
});

test('revocation invalidates future context issuance and cannot remove the last owner', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const member = await f.authenticate('member-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Operations');
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  const issuedScope = await f.access.getTenantContext(member, tenant.id);
  await assert.rejects(
    f.access.revokeMembership(owner, tenant.id, owner.id),
    /cannot_revoke_last_tenant_owner/
  );
  await f.access.revokeMembership(owner, tenant.id, member.id);
  await assert.rejects(f.access.getTenantContext(member, tenant.id), /tenant_access_denied/);
  await assert.rejects(
    f.access.assertCurrentTenantContext(issuedScope, { tenantId: tenant.id }),
    /tenant_access_denied/
  );
});

test('rejects reconstructed and cross-tenant contexts even when fields look valid', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const first = await f.access.createTenant(owner, 'Tenant One');
  const second = await f.access.createTenant(owner, 'Tenant Two');
  const scope = await f.access.getTenantContext(owner, first.id);
  assert.throws(
    () => assertTenantContext({ ...scope }, { tenantId: first.id }),
    /tenant_context_required/
  );
  assert.throws(
    () => assertTenantContext(scope, { tenantId: second.id }),
    /tenant_scope_mismatch/
  );
});

test('tenant access service rejects structural principal forgery in strict mode', async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.access.createTenant({ type: 'principal', id: 'forged-owner' }, 'Forged tenant'),
    /authenticated_principal_context_required/
  );
});

test('concurrent owner revocations cannot remove every active owner', async t => {
  const f = await fixture(t);
  const firstOwner = await f.authenticate('owner-credential-000001');
  const secondOwner = await f.authenticate('owner-credential-000002');
  const tenant = await f.access.createTenant(firstOwner, 'Shared Ownership');
  await f.access.grantMembership(firstOwner, tenant.id, secondOwner.id, 'owner');

  // Both owners race to revoke the other. The atomic transaction must allow
  // at most one revocation, leaving one active owner in every outcome.
  await Promise.allSettled([
    f.access.revokeMembership(firstOwner, tenant.id, secondOwner.id),
    f.access.revokeMembership(secondOwner, tenant.id, firstOwner.id)
  ]);

  // Read sequentially: the prototype event store intentionally rejects
  // simultaneous readers while its single-host lock is held.
  const accessResults = [];
  for (const owner of [firstOwner, secondOwner]) {
    accessResults.push(await Promise.resolve()
      .then(() => f.access.getTenantContext(owner, tenant.id))
      .then(() => 'active', error => error.message));
  }
  assert.equal(accessResults.filter(result => result === 'active').length, 1);
  assert.equal(accessResults.filter(result => result === 'tenant_access_denied').length, 1);
});


test('role changes invalidate previously issued tenant contexts', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const member = await f.authenticate('member-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Role Changes');
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  const oldScope = await f.access.getTenantContext(member, tenant.id);
  await f.access.grantMembership(owner, tenant.id, member.id, 'viewer');
  await assert.rejects(
    f.access.assertCurrentTenantContext(oldScope, { tenantId: tenant.id }),
    /tenant_context_stale/
  );
  const newScope = await f.access.getTenantContext(member, tenant.id);
  assert.equal(newScope.role, 'viewer');
});


test('regranting the same role does not revive a revoked tenant context', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const member = await f.authenticate('member-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Membership Generations');
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  const oldScope = await f.access.getTenantContext(member, tenant.id);
  await f.access.revokeMembership(owner, tenant.id, member.id);
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  await assert.rejects(
    f.access.assertCurrentTenantContext(oldScope, { tenantId: tenant.id }),
    /tenant_context_stale/
  );
  const newScope = await f.access.getTenantContext(member, tenant.id);
  assert.notEqual(newScope.membershipVersion, oldScope.membershipVersion);
});


test('atomic mutation guard accepts current membership and rejects a revoked snapshot', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const member = await f.authenticate('member-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Atomic Operations');
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  const scope = await f.access.getTenantContext(member, tenant.id);
  const guard = createTenantMutationGuard(scope, {
    principalId: member.id, minimumRole: 'member', clock: f.clock
  });

  const activeSnapshot = { 'tenancy:global': await f.eventStore.read({ streamId: 'tenancy:global' }) };
  assert.equal(guard(activeSnapshot), true);

  await f.access.revokeMembership(owner, tenant.id, member.id);
  const revokedSnapshot = { 'tenancy:global': await f.eventStore.read({ streamId: 'tenancy:global' }) };
  assert.throws(() => guard(revokedSnapshot), /tenant_access_denied/);
});


test('serializes a guarded economy append with concurrent tenant membership revocation', async t => {
  const f = await fixture(t);
  const owner = await f.authenticate('owner-credential-000001');
  const member = await f.authenticate('member-credential-000001');
  const tenant = await f.access.createTenant(owner, 'Concurrent Guarded Write');
  await f.access.grantMembership(owner, tenant.id, member.id, 'member');
  const scope = await f.access.getTenantContext(member, tenant.id);
  const guard = createTenantMutationGuard(scope, {
    principalId: member.id, minimumRole: 'member', clock: f.clock
  });

  const [writeResult, revokeResult] = await Promise.allSettled([
    f.eventStore.append({
      streamId: 'economy:global',
      expectedVersion: 0,
      type: 'economy.protected_write',
      actor: { type: 'principal', id: member.id },
      payload: { tenantId: tenant.id },
      guard,
      guardStreams: ['tenancy:global']
    }),
    f.access.revokeMembership(owner, tenant.id, member.id)
  ]);
  assert.equal(revokeResult.status, 'fulfilled');

  const journal = await f.eventStore.read();
  const revokeIndex = journal.findIndex(event => event.type === 'tenant.member_revoked');
  const protectedWriteIndex = journal.findIndex(event => event.type === 'economy.protected_write');
  assert.ok(revokeIndex >= 0);
  if (protectedWriteIndex >= 0) {
    assert.ok(protectedWriteIndex < revokeIndex);
    assert.equal(writeResult.status, 'fulfilled');
  } else {
    assert.equal(writeResult.status, 'rejected');
    assert.match(writeResult.reason.message, /tenant_access_denied/);
  }

  await assert.rejects(
    f.eventStore.read({
      streamId: 'economy:global',
      guard,
      guardStreams: ['tenancy:global']
    }),
    /tenant_access_denied/
  );
});
