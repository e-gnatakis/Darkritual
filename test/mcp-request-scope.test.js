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
  const buildServer = async ({ principalContext }) => {
    seen.push(principalContext);
    return { principalId: principalContext.id };
  };

  const first = await createRequestScopedMcpServer({
    authorization: 'Bearer alice.signature',
    authenticator,
    buildServer,
    clock: () => new Date(now)
  });
  const second = await createRequestScopedMcpServer({
    authorization: 'Bearer bob.signature',
    authenticator,
    buildServer,
    clock: () => new Date(now)
  });

  assert.notEqual(first, second);
  assert.notEqual(first.principalId, second.principalId);
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
});

test('rejects missing authentication before invoking the server builder', async () => {
  let invoked = false;
  await assert.rejects(createRequestScopedMcpServer({
    authorization: undefined,
    authenticator: makeAuthenticator(),
    buildServer: async () => { invoked = true; return {}; },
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
    buildServer: async () => { invoked = true; return {}; },
    clock: () => new Date(now)
  }), /unexpected_request_identity_input/);
  assert.equal(invoked, false);
});
