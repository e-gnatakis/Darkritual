// DARK RITUAL TEST MODULE: Request-scoped authenticated MCP server isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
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
    authorization: 'Bearer alice.signature',
    authenticator,
    registerTools,
    clock: () => new Date(now)
  });
  const second = await createRequestScopedMcpServer({
    authorization: 'Bearer bob.signature',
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
    authorization: 'Bearer alice.signature',
    principalContext: { type: 'principal', id: 'attacker-controlled' },
    authenticator: makeAuthenticator(),
    registerTools: () => { invoked = true; },
    clock: () => new Date(now)
  }), /invalid_request_server_configuration/);
  assert.equal(invoked, false);
});

test('rejects asynchronous tool registration rather than returning a partially initialized server', async () => {
  await assert.rejects(createRequestScopedMcpServer({
    authorization: 'Bearer alice.signature',
    authenticator: makeAuthenticator(),
    registerTools: async () => {},
    clock: () => new Date(now)
  }), /mcp_tool_registration_must_be_synchronous/);
});
