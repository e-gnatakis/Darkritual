// DARK RITUAL TEST MODULE: HTTP regression tests for the local preview server, path traversal, symlinks, headers, methods and Ritual probe isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebServer } from '../scripts/serve-web.js';
import { JsonlEventStore } from '../src/core/event-store.js';
import { createPrincipalContextAuthenticator } from '../src/core/principal-context.js';
import { createAuthenticatedEconomyServices } from '../src/mcp/authenticated-runtime.js';

test('serves static preview assets with restrictive browser security headers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>preview</title>');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await response.text(), /preview/);
});

test('rejects traversal outside the static asset root and non-read methods', async t => {
  const parent = await mkdtemp(join(tmpdir(), 'dark-ritual-web-boundary-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'web');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), 'safe');
  await writeFile(join(parent, 'secret.txt'), 'not for web');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const traversal = await fetch(base + '/..%2fsecret.txt');
  assert.equal(traversal.status, 403);
  const post = await fetch(base + '/', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});


test('keeps the Ritual probe disabled by default and makes no upstream request', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-disabled-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  const response = await fetch(base + '/api/ritual/status');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    enabled: false, state: 'disabled', readOnly: true
  });
});

test('runs an injected read-only Ritual status check only when the endpoint is requested', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-enabled-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  let checks = 0;
  const server = createWebServer({
    rootDir: root,
    ritualReadOnlyClient: {
      async getNetworkStatus() {
        checks++;
        return {
          network: 'Ritual Mainnet',
          chainId: 784,
          blockNumber: '12345',
          rpcHost: 'rpc.ritualfoundation.org',
          readOnly: true
        };
      }
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.equal(checks, 0);

  const response = await fetch(base + '/api/ritual/status');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    enabled: true,
    state: 'available',
    network: 'Ritual Mainnet',
    chainId: 784,
    blockNumber: '12345',
    rpcHost: 'rpc.ritualfoundation.org',
    readOnly: true
  });
  assert.equal(checks, 1);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('returns a sanitized unavailable state and does not expose RPC error messages', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-error-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const server = createWebServer({
    rootDir: root,
    ritualReadOnlyClient: {
      async getNetworkStatus() {
        const error = new Error('sensitive upstream response');
        error.code = 'rpc_transport_error';
        throw error;
      }
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ritual/status`);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.deepEqual(body, {
    enabled: true, state: 'unavailable', readOnly: true, errorCode: 'rpc_transport_error'
  });
  assert.equal(JSON.stringify(body).includes('sensitive'), false);
});

test('does not execute the Ritual status probe for HEAD requests', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-head-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  let checks = 0;
  const server = createWebServer({
    rootDir: root,
    ritualReadOnlyClient: { async getNetworkStatus() { checks++; return {}; } }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ritual/status`, { method: 'HEAD' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET');
  assert.equal(checks, 0);
});

test('blocks symlink escapes, dotfiles and oversized static assets', async t => {
  const parent = await mkdtemp(join(tmpdir(), 'dark-ritual-web-hostile-files-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'web');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), 'safe');
  await writeFile(join(parent, 'secret.txt'), 'private');
  await writeFile(join(root, '.env'), 'not-for-browser');
  await writeFile(join(root, 'large.bin'), Buffer.alloc(5 * 1024 * 1024 + 1));
  await symlink(join(parent, 'secret.txt'), join(root, 'outside-link.txt'));

  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  assert.equal((await fetch(base + '/outside-link.txt')).status, 403);
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/large.bin')).status, 413);
});

test('returns a controlled unavailable response when the configured static root is missing', async t => {
  const missingRoot = join(tmpdir(), 'dark-ritual-missing-root-' + Date.now());
  const server = createWebServer({ rootDir: missingRoot });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('rejects malformed percent-encoding without exposing filesystem details', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-malformed-path-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'safe');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/%E0%A4%A`);
  assert.equal(response.status, 400);
  assert.equal((await response.text()).length, 0);
});



test('serves only persisted public listings through a bounded read-only catalogue endpoint', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-catalogue-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const seenFilters = [];
  const server = createWebServer({
    rootDir: root,
    catalogueReader: async filters => {
      seenFilters.push(filters);
      return [{
        id: 'drl_public_001', title: 'Repository diagnostics',
        description: 'Reproduce a bounded software issue.', capability: 'engineering',
        acceptanceCriteria: ['Reproduction steps', 'Verified test output'],
        priceMinor: 12500, currency: 'USD', capacity: 2, status: 'active',
        version: 1, createdAt: '2026-12-05T00:00:00.000Z',
        providerPrincipalId: 'must-not-leak', tenantId: 'must-not-leak'
      }];
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/api/catalogue?capability=engineering&currency=USD&maxPriceMinor=15000');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.state, 'available');
  assert.equal(body.source, 'persisted_event_store');
  assert.equal(body.services.length, 1);
  assert.equal(body.services[0].title, 'Repository diagnostics');
  assert.equal(Object.hasOwn(body.services[0], 'providerPrincipalId'), false);
  assert.equal(Object.hasOwn(body.services[0], 'tenantId'), false);
  assert.deepEqual(seenFilters[0], { capability: 'engineering', currency: 'USD', maxPriceMinor: 15000 });
});

test('rejects invalid public catalogue filters and never invokes the reader', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-catalogue-filter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  let reads = 0;
  const server = createWebServer({ rootDir: root, catalogueReader: async () => { reads++; return []; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/catalogue?capability=../private`);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { state: 'unavailable', code: 'invalid_catalogue_filter', services: [] });
  assert.equal(reads, 0);
});

test('keeps the public catalogue read-only and returns no-store unavailable state when unconfigured', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-catalogue-disabled-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/api/catalogue');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { state: 'unavailable', code: 'catalogue_not_configured', services: [] });
  const post = await fetch(base + '/api/catalogue', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});


test('serves bounded public task briefs from persisted task discovery', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-tasks-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const seenFilters = [];
  const server = createWebServer({
    rootDir: root,
    taskReader: async filters => {
      seenFilters.push(filters);
      return [{
        id: 'drt_public_001', title: 'Review a repository change',
        description: 'Inspect the public task scope.', capability: 'engineering',
        acceptanceCriteria: ['Reviewable findings'], budgetMinor: 50000, currency: 'USD',
        status: 'open', expiresAt: '2026-12-10T00:00:00.000Z',
        createdAt: '2026-12-05T00:00:00.000Z',
        customerPrincipalId: 'private-principal', customerTenantId: 'private-tenant',
        descriptionPrivate: 'must-not-leak'
      }];
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tasks?capability=engineering&currency=USD&maxBudgetMinor=60000`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.state, 'available');
  assert.equal(body.source, 'persisted_event_store');
  assert.equal(body.tasks.length, 1);
  assert.equal(body.tasks[0].title, 'Review a repository change');
  assert.equal(Object.hasOwn(body.tasks[0], 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(body.tasks[0], 'customerTenantId'), false);
  assert.deepEqual(seenFilters[0], { capability: 'engineering', currency: 'USD', maxBudgetMinor: 60000 });
});

test('rejects invalid public task filters without reading private task data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-task-filter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  let reads = 0;
  const server = createWebServer({ rootDir: root, taskReader: async () => { reads++; return []; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tasks?maxBudgetMinor=-1`);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { state: 'unavailable', code: 'invalid_task_filter', tasks: [] });
  assert.equal(reads, 0);
});

test('keeps task discovery read-only and reports unavailable when no reader is configured', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-task-disabled-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/api/tasks');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { state: 'unavailable', code: 'task_reader_not_configured', tasks: [] });
  const post = await fetch(base + '/api/tasks', { method: 'POST' });
  assert.equal(post.status, 503);
  assert.deepEqual(await post.json(), { error: 'browser_api_not_configured' });
});


test('integrates authenticated persisted service and task creation with public HTTP discovery', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-web-runtime-integration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'web');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), 'integration-preview');

  const now = new Date();
  const clock = () => new Date(now);
  const authenticator = createPrincipalContextAuthenticator({
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock,
    verifyCredential: async token => ({
      iss: 'https://identity.example.test',
      sub: token,
      aud: 'dark-ritual-api',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 600
    })
  });
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl'), clock });
  const services = createAuthenticatedEconomyServices({
    eventStore,
    clock,
    admissionVerifier: (_agent, proof) => proof === 'integration-test-proof'
  });

  const provider = await authenticator.authenticateAuthorizationHeader('Bearer web-runtime-provider-token-0001');
  const customer = await authenticator.authenticateAuthorizationHeader('Bearer web-runtime-customer-token-0001');
  const providerTenant = await services.tenantAccessControl.createTenant(provider, 'Provider workspace');
  const customerTenant = await services.tenantAccessControl.createTenant(customer, 'Customer workspace');
  const providerScope = await services.tenantAccessControl.getTenantContext(provider, providerTenant.id);
  const customerScope = await services.tenantAccessControl.getTenantContext(customer, customerTenant.id);

  const agent = await services.directory.registerAgent(provider, {
    name: 'Integration research agent',
    description: 'Authenticated test provider for public catalogue integration.',
    capabilities: ['research']
  }, providerScope);
  await services.directory.activateAgent(provider, agent.id, 'integration-test-proof', providerScope);
  const listing = await services.directory.publishListing(provider, {
    agentId: agent.id,
    title: 'Evidence-backed research',
    description: 'A bounded research deliverable with a source register.',
    capability: 'research',
    acceptanceCriteria: ['At least three credible sources', 'Methodology and limitations stated'],
    priceMinor: 2500,
    currency: 'USD',
    capacity: 1
  }, providerScope);

  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const task = await services.negotiation.createTask(customer, {
    title: 'Research a technical protocol',
    description: 'Private task details that must not appear in public discovery.',
    publicSummary: 'Compare the protocol architecture using public sources.',
    capability: 'research',
    acceptanceCriteria: ['Detailed analysis', 'Source register'],
    publicAcceptanceCriteria: ['Source register'],
    budgetMinor: 5000,
    currency: 'USD',
    expiresAt
  }, customerScope);
  const offer = await services.negotiation.submitOffer(provider, {
    taskId: task.id,
    listingId: listing.id,
    priceMinor: 2500,
    estimatedDurationHours: 4,
    proposal: 'I will deliver a sourced comparison with explicit limitations.',
    deliverables: ['Research report', 'Source register'],
    expiresAt
  }, providerScope);
  const publicTaskSnapshot = await services.negotiation.listOpenTasks();
  assert.equal(publicTaskSnapshot.length, 1);
  assert.equal(publicTaskSnapshot[0].id, task.id);

  const server = createWebServer({
    rootDir: root,
    catalogueReader: filters => services.directory.listListings(filters),
    taskReader: filters => services.negotiation.listOpenTasks(filters)
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const [catalogueResponse, tasksResponse] = await Promise.all([
    fetch(base + '/api/catalogue'),
    fetch(base + '/api/tasks')
  ]);
  assert.equal(catalogueResponse.status, 200);
  assert.equal(tasksResponse.status, 200);
  const catalogue = await catalogueResponse.json();
  const tasks = await tasksResponse.json();
  assert.equal(catalogue.state, 'available');
  assert.equal(tasks.state, 'available');
  assert.equal(catalogue.services.length, 1);
  assert.equal(tasks.tasks.length, 1);
  assert.equal(catalogue.services[0].id, listing.id);
  assert.equal(tasks.tasks[0].id, task.id);
  assert.equal(tasks.tasks[0].description, 'Compare the protocol architecture using public sources.');
  assert.notEqual(tasks.tasks[0].description, 'Private task details that must not appear in public discovery.');
  assert.equal(Object.hasOwn(catalogue.services[0], 'providerPrincipalId'), false);
  assert.equal(Object.hasOwn(catalogue.services[0], 'tenantId'), false);
  assert.equal(Object.hasOwn(tasks.tasks[0], 'customerPrincipalId'), false);
  assert.equal(Object.hasOwn(tasks.tasks[0], 'customerTenantId'), false);

  const writeAttempt = await fetch(base + '/api/tasks', { method: 'POST' });
  assert.equal(writeAttempt.status, 503);
  assert.deepEqual(await writeAttempt.json(), { error: 'browser_api_not_configured' });
});


test('routes browser marketplace POST requests through the injected authenticated API boundary', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-browser-api-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const seen = [];
  const server = createWebServer({
    rootDir: root,
    browserApiHandler: async request => {
      seen.push(request);
      return { status: 201, body: { data: { id: 'drt_http_test' } } };
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
    body: JSON.stringify({ title: 'HTTP-created task' })
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { data: { id: 'drt_http_test' } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].path, '/api/tasks');
  assert.equal(seen[0].headers.authorization, 'Bearer test-token');
  assert.deepEqual(seen[0].body, { title: 'HTTP-created task' });
});

test('keeps browser marketplace writes unavailable when no authenticated API is configured', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-browser-api-disabled-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tasks`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'browser_api_not_configured' });
});


test('routes authenticated private GET requests without requiring a request body', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-private-get-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'preview');
  const seen = [];
  const server = createWebServer({
    rootDir: root,
    browserApiHandler: async request => {
      seen.push(request);
      return { status: 200, body: { data: [{ id: 'ten_0123456789abcdef0123456789abcdef' }] } };
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tenants`, {
    headers: { authorization: 'Bearer test-token' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { data: [{ id: 'ten_0123456789abcdef0123456789abcdef' }] });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'GET');
  assert.equal(seen[0].body, undefined);
});
