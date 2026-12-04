// DARK RITUAL TEST MODULE: Authenticated stateless MCP HTTP request isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createStatelessAuthenticatedMcpHttpHandler } from '../src/mcp/stateless-http.js';

const now = new Date('2026-12-04T19:00:00.000Z');

function makeAuthenticator() {
  return createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(now),
    verifyCredential: async token => {
      if (!token.startsWith('valid-')) throw new Error('invalid_signature');
      return {
        iss: 'https://identity.example.test',
        sub: token.slice('valid-'.length),
        aud: 'dark-ritual-api',
        iat: Math.floor(now.getTime() / 1000),
        exp: Math.floor(now.getTime() / 1000) + 600
      };
    }
  });
}

async function withHttpHandler(t, createHandler) {
  let handler;
  const httpServer = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  // SDK v1 transport compares the complete Host header, including the port.
  handler = createHandler(`127.0.0.1:${address.port}`);
  const url = `http://127.0.0.1:${address.port}/mcp`;
  t.after(() => new Promise(resolve => httpServer.close(resolve)));
  return url;
}

async function postMcp(url, token, body) {
  return fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify(body)
  });
}

test('each HTTP JSON-RPC request authenticates independently and binds tools to that principal', async t => {
  const seen = [];
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    registerTools: (server, context) => {
      seen.push(context.principalContext.id);
      server.registerTool(
        'whoami',
        { description: 'Return the authenticated principal for this request', inputSchema: {} },
        async () => ({
          content: [{ type: 'text', text: context.principalContext.id }]
        })
      );
    }
  }));

  const alice = await postMcp(url, 'valid-alice-account-token', {
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'whoami', arguments: {} }
  });
  assert.equal(alice.status, 200);
  const aliceBody = await alice.json();
  assert.equal(aliceBody.result.content[0].text, seen[0]);

  const bob = await postMcp(url, 'valid-bob-account-token', {
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'whoami', arguments: {} }
  });
  assert.equal(bob.status, 200);
  const bobBody = await bob.json();
  assert.equal(bobBody.result.content[0].text, seen[1]);

  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
  assert.equal(alice.headers.get('mcp-session-id'), null);
  assert.equal(bob.headers.get('mcp-session-id'), null);
});

test('rejects missing and invalid bearer credentials before tool registration', async t => {
  let registrations = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    registerTools: () => { registrations += 1; }
  }));
  const body = {
    jsonrpc: '2.0', id: 1, method: 'tools/list', params: {}
  };

  const missing = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body)
  });
  assert.equal(missing.status, 401);
  assert.equal((await missing.json()).error.message, 'Authentication required');

  const invalid = await postMcp(url, 'invalid-token', body);
  assert.equal(invalid.status, 401);
  assert.equal((await invalid.json()).error.message, 'Authentication required');
  assert.equal(registrations, 0);
});

test('rejects non-POST methods and invalid host configuration', async t => {
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    registerTools: () => {}
  }));
  const response = await fetch(url, { method: 'GET' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'POST');

  assert.throws(() => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [],
    registerTools: () => {}
  }), /invalid_authenticated_mcp_http_configuration/);
});
