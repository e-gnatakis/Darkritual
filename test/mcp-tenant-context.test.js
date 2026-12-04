// DARK RITUAL TEST MODULE: Authenticated MCP tenant selection is only a membership-checked hint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl, isTenantContext } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { resolveMcpTenantContext } from '../src/mcp/tenant-context.js';

const ISSUER = 'https://identity.example.test';
const AUDIENCE = 'dark-ritual-service';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mcp-tenant-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  let now = new Date('2026-12-04T12:00:00.000Z');
  const clock = () => new Date(now);
  const credentials = new Map([
    ['owner-credential-00000001', 'owner-subject'],
    ['member-credential-00000001', 'member-subject'],
    ['outsider-credential-000001', 'outsider-subject']
  ]);
  const auth = createPrincipalContextAuthenticator({
    expectedIssuer: ISSUER,
    expectedAudience: AUDIENCE,
    clock,
    verifyCredential: async token => {
      const sub = credentials.get(token);
      if (!sub) throw new Error('unknown_test_credential');
      const iat = Math.floor(clock().getTime() / 1000);
      return { iss: ISSUER, sub, aud: AUDIENCE, iat, exp: iat + 600 };
    }
  });
  const access = new TenantAccessControl({
    eventStore,
    clock,
    requireAuthenticatedPrincipalContext: true
  });
  const authenticate = token => auth.authenticateAuthorizationHeader('Bearer ' + token);
  const owner = await authenticate('owner-credential-00000001');
  const member = await authenticate('member-credential-00000001');
  const outsider = await authenticate('outsider-credential-000001');
  const tenant = await access.createTenant(owner, 'MCP test tenant');
  await access.grantMembership(owner, tenant.id, member.id, 'member');
  return {
    access, owner, member, outsider, tenant, clock,
    advance: milliseconds => { now = new Date(now.getTime() + milliseconds); }
  };
}

test('resolves a tenant selector into a fresh capability for a current authenticated member', async t => {
  const f = await fixture(t);
  const scope = await resolveMcpTenantContext({
    principalContext: f.member,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    clock: f.clock
  });
  assert.equal(isTenantContext(scope), true);
  assert.equal(scope.tenantId, f.tenant.id);
  assert.equal(scope.principalId, f.member.id);
  assert.equal(scope.role, 'member');
});

test('rejects a forged principal object even when its visible fields match an authenticated context', async t => {
  const f = await fixture(t);
  const forged = { ...f.member };
  await assert.rejects(resolveMcpTenantContext({
    principalContext: forged,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    clock: f.clock
  }), /authenticated_principal_context_required/);
});

test('rejects an expired authenticated principal before tenant resolution', async t => {
  const f = await fixture(t);
  f.advance(601_000);
  await assert.rejects(resolveMcpTenantContext({
    principalContext: f.member,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    clock: f.clock
  }), /principal_context_expired/);
});

test('rejects missing and malformed tenant selection hints', async t => {
  const f = await fixture(t);
  for (const requestedTenantId of [undefined, null, '', 'ten_not-valid', 'x'.repeat(129)]) {
    await assert.rejects(resolveMcpTenantContext({
      principalContext: f.member,
      requestedTenantId,
      tenantAccessControl: f.access,
      clock: f.clock
    }), /invalid_tenant_selector/);
  }
});

test('a valid principal cannot select a tenant where it has no active membership', async t => {
  const f = await fixture(t);
  await assert.rejects(resolveMcpTenantContext({
    principalContext: f.outsider,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    clock: f.clock
  }), /tenant_access_denied/);
});

test('rechecks membership on every resolution and rejects a revoked member', async t => {
  const f = await fixture(t);
  const first = await resolveMcpTenantContext({
    principalContext: f.member,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    clock: f.clock
  });
  assert.equal(isTenantContext(first), true);
  await f.access.revokeMembership(f.owner, f.tenant.id, f.member.id);
  await assert.rejects(resolveMcpTenantContext({
    principalContext: f.member,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    clock: f.clock
  }), /tenant_access_denied/);
});

test('enforces the requested minimum role after membership is resolved', async t => {
  const f = await fixture(t);
  await assert.rejects(resolveMcpTenantContext({
    principalContext: f.member,
    requestedTenantId: f.tenant.id,
    tenantAccessControl: f.access,
    minimumRole: 'admin',
    clock: f.clock
  }), /tenant_role_insufficient/);
});
