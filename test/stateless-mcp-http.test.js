// DARK RITUAL TEST MODULE: Authenticated stateless MCP HTTP request isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { TenantAccessControl } from '../src/core/tenant-access-control.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createStatelessAuthenticatedMcpHttpHandler } from '../src/mcp/stateless-http.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const now = new Date('2026-12-04T19:00:00.000Z');

function makeAuthenticator() {
  return createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(),
    verifyCredential: async token => {
      if (!token.startsWith('valid-')) throw new Error('invalid_signature');
      return {
        iss: 'https://identity.example.test',
        sub: token.slice('valid-'.length),
        aud: 'dark-ritual-api',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 600
      };
    }
  });
}

async function withHttpHandler(t, createHandler, onResponseClose = () => {}) {
  let handler;
  const httpServer = createServer((request, response) => {
    response.once('close', onResponseClose);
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


function rawPost(url, headers, body) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'POST',
      headers
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode,
        json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8'))
      }));
    });
    request.once('error', reject);
    request.end(body);
  });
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


test('official MCP HTTP client completes handshake and uses independent stateless requests', async t => {
  const registeredPrincipals = [];
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    registerTools: (server, context) => {
      registeredPrincipals.push(context.principalContext.id);
      server.registerTool(
        'authenticated-identity',
        { description: 'Return the principal bound to this HTTP request', inputSchema: {} },
        async () => ({
          content: [{ type: 'text', text: context.principalContext.id }]
        })
      );
    }
  }));

  const client = new Client({ name: 'dark-ritual-http-compatibility-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: 'Bearer valid-official-client-test-token' } }
  });
  try {
    await client.connect(transport);
    assert.equal(transport.sessionId, undefined);
    const tools = await client.listTools();
    assert.ok(tools.tools.some(tool => tool.name === 'authenticated-identity'));
    const result = await client.callTool({ name: 'authenticated-identity', arguments: {} });
    assert.equal(result.content[0].text, registeredPrincipals.at(-1));
    assert.ok(registeredPrincipals.length >= 3, 'initialize, tools/list and tools/call each create a fresh request-scoped server');
    assert.equal(new Set(registeredPrincipals).size, 1);
  } finally {
    await client.close();
  }
});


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

test('rejects missing and invalid bearer credentials before tenant selection or tool registration', async t => {
  let registrations = 0;
  let selectorCalls = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    tenantSelectionForRequest: () => { selectorCalls += 1; return { requestedTenantId: 'ten_00000000000000000000000000000000' }; },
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
  assert.equal(selectorCalls, 0);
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


test('HTTP tenant selection resolves current membership and rejects cross-tenant access before tool registration', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-http-tenant-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const clock = () => new Date(now);
  const authenticator = makeAuthenticator();
  const access = new TenantAccessControl({
    eventStore,
    clock,
    requireAuthenticatedPrincipalContext: true
  });
  const authenticate = token => authenticator.authenticateAuthorizationHeader(`Bearer ${token}`);
  const owner = await authenticate('valid-owner-account-token');
  const member = await authenticate('valid-member-account-token');
  const outsider = await authenticate('valid-outsider-account-token');
  const tenant = await access.createTenant(owner, 'HTTP isolation tenant');
  await access.grantMembership(owner, tenant.id, member.id, 'member');

  let registrations = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator,
    tenantAccessControl: access,
    tenantSelectionForRequest: request => ({
      requestedTenantId: request.headers['x-tenant-id'],
      minimumRole: 'member'
    }),
    allowedHosts: [host],
    registerTools: (server, context) => {
      registrations += 1;
      server.registerTool(
        'selected-tenant',
        { description: 'Return the tenant selected by the authenticated request', inputSchema: {} },
        async () => ({
          content: [{ type: 'text', text: context.tenantContext.tenantId }]
        })
      );
    }
  }));

  const memberResponse = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-member-account-token',
      'x-tenant-id': tenant.id,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 11, method: 'tools/call',
      params: { name: 'selected-tenant', arguments: {} }
    })
  });
  assert.equal(memberResponse.status, 200);
  const memberBody = await memberResponse.json();
  assert.equal(memberBody.result.content[0].text, tenant.id);

  const outsiderResponse = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-outsider-account-token',
      'x-tenant-id': tenant.id,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 12, method: 'tools/call',
      params: { name: 'selected-tenant', arguments: {} }
    })
  });
  assert.equal(outsiderResponse.status, 403);
  assert.equal((await outsiderResponse.json()).error.message, 'Tenant access denied');
  assert.equal(registrations, 1);
});


test('rejects forged Host and unapproved Origin headers before tool registration', async t => {
  let registrations = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    allowedOrigins: ['https://trusted.example.test'],
    registerTools: () => { registrations += 1; }
  }));
  const body = JSON.stringify({
    jsonrpc: '2.0', id: 21, method: 'tools/list', params: {}
  });
  const forgedHost = await rawPost(url, {
    host: 'attacker.example.test',
    authorization: 'Bearer valid-member-account-token',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream'
  }, body);
  assert.equal(forgedHost.status, 403);

  const forgedOrigin = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-member-account-token',
      origin: 'https://attacker.example.test',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body
  });
  assert.equal(forgedOrigin.status, 403);
  assert.equal(registrations, 0);
});


test('rechecks credential revocation independently on every HTTP request', async t => {
  let revoked = false;
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(),
    verifyCredential: async token => {
      if (token !== 'valid-revocable-account-token' || revoked) {
        throw new Error('credential_revoked_or_invalid');
      }
      const issuedAt = Math.floor(Date.now() / 1000);
      return {
        iss: 'https://identity.example.test',
        sub: 'revocable-subject',
        aud: 'dark-ritual-api',
        iat: issuedAt,
        exp: issuedAt + 600
      };
    }
  });

  let registrations = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator,
    allowedHosts: [host],
    registerTools: (server, context) => {
      registrations += 1;
      server.registerTool(
        'revocation-check',
        { description: 'Return the authenticated principal', inputSchema: {} },
        async () => ({ content: [{ type: 'text', text: context.principalContext.id }] })
      );
    }
  }));
  const body = {
    jsonrpc: '2.0', id: 31, method: 'tools/call',
    params: { name: 'revocation-check', arguments: {} }
  };

  const beforeRevocation = await postMcp(url, 'valid-revocable-account-token', body);
  assert.equal(beforeRevocation.status, 200);
  assert.equal(registrations, 1);

  revoked = true;
  const afterRevocation = await postMcp(url, 'valid-revocable-account-token', body);
  assert.equal(afterRevocation.status, 401);
  assert.equal((await afterRevocation.json()).error.message, 'Authentication required');
  assert.equal(registrations, 1);
});


test('client disconnect during authentication aborts tool registration and releases request resources', async t => {
  let releaseVerification;
  let markVerificationStarted;
  let markVerificationAborted;
  let markServerResponseClosed;
  const verificationGate = new Promise(resolve => { releaseVerification = resolve; });
  const verificationStarted = new Promise(resolve => { markVerificationStarted = resolve; });
  const verificationAborted = new Promise(resolve => { markVerificationAborted = resolve; });
  const serverResponseClosed = new Promise(resolve => { markServerResponseClosed = resolve; });
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock: () => new Date(),
    verifyCredential: async (token, { signal }) => {
      markVerificationStarted();
      signal.addEventListener('abort', markVerificationAborted, { once: true });
      await verificationGate;
      return {
        iss: 'https://identity.example.test',
        sub: 'disconnect-test-principal',
        aud: 'dark-ritual-api',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 600
      };
    }
  });

  let registrations = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator,
    allowedHosts: [host],
    registerTools: () => { registrations += 1; }
  }), markServerResponseClosed);
  const target = new URL(url);
  const clientRequest = httpRequest({
    hostname: target.hostname,
    port: target.port,
    path: target.pathname,
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-disconnect-test-account-token',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    }
  });
  clientRequest.on('error', () => {});
  clientRequest.end(JSON.stringify({
    jsonrpc: '2.0', id: 41, method: 'tools/list', params: {}
  }));

  await verificationStarted;
  clientRequest.destroy();
  await serverResponseClosed;
  await verificationAborted;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(registrations, 0);
  // The verifier is deliberately released after the request handler has
  // already rejected the aborted operation; late completion must be harmless.
  releaseVerification();
  await new Promise(resolve => setImmediate(resolve));
});




test('rejects HTTP request bodies larger than the configured protocol limit', async t => {
  let registrations = 0;
  let toolCalls = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    registerTools: server => {
      registrations += 1;
      server.registerTool(
        'bounded-input',
        { description: 'Test request-size guard', inputSchema: {} },
        async () => {
          toolCalls += 1;
          return { content: [{ type: 'text', text: 'unexpected execution' }] };
        }
      );
    }
  }));
  const oversized = JSON.stringify({
    jsonrpc: '2.0', id: 71, method: 'tools/list',
    params: {}, padding: 'x'.repeat(300 * 1024)
  });
  const response = await rawPost(url, {
    authorization: 'Bearer valid-oversized-request-test-token',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'content-length': Buffer.byteLength(oversized)
  }, oversized);
  assert.equal(response.status, 413);
  assert.equal(registrations, 1);
  assert.equal(toolCalls, 0);
});

test('bounds tool argument object traversal before schema or handler execution', async t => {
  let toolCalls = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    registerTools: server => {
      server.registerTool(
        'bounded-input',
        { description: 'Test argument element guard', inputSchema: {} },
        async () => {
          toolCalls += 1;
          return { content: [{ type: 'text', text: 'unexpected execution' }] };
        }
      );
    }
  }));
  const args = Object.fromEntries(Array.from({ length: 1100 }, (_, index) => [
    `field_${index}`, index
  ]));
  const response = await postMcp(url, 'valid-oversized-tool-input-test-token', {
    jsonrpc: '2.0', id: 72, method: 'tools/call',
    params: { name: 'bounded-input', arguments: args }
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.result.isError, true);
  assert.equal(toolCalls, 0);
});


test('provider callback text cannot spoof authentication or tenant HTTP status classification', async t => {
  let registrations = 0;
  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator: makeAuthenticator(),
    allowedHosts: [host],
    tenantSelectionForRequest: () => {
      throw new Error('tenant_access_denied');
    },
    registerTools: () => { registrations += 1; }
  }));
  const response = await postMcp(url, 'valid-status-classification-test-token', {
    jsonrpc: '2.0', id: 61, method: 'tools/list', params: {}
  });
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error.message, 'Internal server error');
  assert.equal(registrations, 0);
});


test('overlapping HTTP requests cannot exchange authenticated principal context', async t => {
  const arrivals = [];
  let releaseBarrier;
  const bothArrived = new Promise(resolve => { releaseBarrier = resolve; });
  const authenticator = makeAuthenticator();
  const expectedAlpha = (await authenticator.authenticateAuthorizationHeader('Bearer valid-alpha-concurrent-account-token')).id;
  const expectedBeta = (await authenticator.authenticateAuthorizationHeader('Bearer valid-beta-concurrent-account-token')).id;

  const url = await withHttpHandler(t, host => createStatelessAuthenticatedMcpHttpHandler({
    authenticator,
    allowedHosts: [host],
    registerTools: (server, context) => {
      server.registerTool(
        'concurrent-whoami',
        { description: 'Return the principal bound to this overlapping request', inputSchema: {} },
        async () => {
          arrivals.push(context.principalContext.id);
          if (arrivals.length === 2) releaseBarrier();
          await bothArrived;
          return { content: [{ type: 'text', text: context.principalContext.id }] };
        }
      );
    }
  }));

  const invoke = async (token, id) => {
    const response = await postMcp(url, token, {
      jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: 'concurrent-whoami', arguments: {} }
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    return payload.result.content[0].text;
  };
  const [alpha, beta] = await Promise.all([
    invoke('valid-alpha-concurrent-account-token', 51),
    invoke('valid-beta-concurrent-account-token', 52)
  ]);

  assert.equal(arrivals.length, 2);
  assert.notEqual(arrivals[0], arrivals[1]);
  assert.equal(alpha, expectedAlpha);
  assert.equal(beta, expectedBeta);
});
