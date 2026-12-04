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

test('rejects asynchronous tool registration rather than returning a partially initialized server', async () => {
  await assert.rejects(createRequestScopedMcpServer({
    authorization: 'Bearer alice-account.signature',
    authenticator: makeAuthenticator(),
    registerTools: async () => {},
    clock: () => new Date(now)
  }), /mcp_tool_registration_must_be_synchronous/);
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
