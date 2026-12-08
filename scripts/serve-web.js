/** DARK RITUAL MODULE
 * Local static workbench preview, path confinement, browser headers and optional on-demand read-only Ritual status. It binds to loopback in its executable entry point and is not a production web server.
 */
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep, join } from 'node:path';
import { homedir } from 'node:os';
import { mkdir, chmod } from 'node:fs/promises';
import { JsonlEventStore } from '../src/core/event-store.js';
import { createAuthenticatedEconomyServices } from '../src/mcp/authenticated-runtime.js';
import { fileURLToPath } from 'node:url';
import { RitualReadOnlyClient } from '../src/ritual/read-only-client.js';
import { createAuthenticatedBrowserApi } from '../src/web/authenticated-api.js';
import { createOidcPrincipalAuthenticator } from '../src/web/oidc-authenticator.js';
import { resolveMcpTenantContext } from '../src/mcp/tenant-context.js';
import { createEd25519AgentAdmissionVerifier } from '../src/core/agent-admission-proof.js';
import { createOidcBrowserSession } from '../src/web/oidc-browser-session.js';
import { createPostgresOidcSessionStore } from '../src/web/postgres-oidc-session-store.js';
import { createNodePostgresTransaction, createPostgresEventStore } from '../src/core/postgres-event-store.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultRoot = resolve(projectRoot, 'web');
// Keep the preview server from buffering unexpectedly large files into memory.
const MAX_STATIC_ASSET_BYTES = 5 * 1024 * 1024;
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml']
]);

/**
 * Create a local preview HTTP server with static-root confinement and safe defaults.
 * The caller controls the listening interface; the executable entry point binds only to loopback.
 */
export function createWebServer({ rootDir = defaultRoot, ritualReadOnlyClient = null, catalogueReader = null, taskReader = null, browserApiHandler = null, oidcBrowserSession = null, browserOrigin = null } = {}) {
  if (ritualReadOnlyClient !== null && typeof ritualReadOnlyClient.getNetworkStatus !== 'function') {
    throw new TypeError('invalid_ritual_read_only_client');
  }
  if (catalogueReader !== null && typeof catalogueReader !== 'function') {
    throw new TypeError('invalid_public_catalogue_reader');
  }
  if (taskReader !== null && typeof taskReader !== 'function') {
    throw new TypeError('invalid_public_task_reader');
  }
  if (browserApiHandler !== null && typeof browserApiHandler !== 'function') {
    throw new TypeError('invalid_authenticated_browser_api_handler');
  }
  if (oidcBrowserSession !== null && (typeof oidcBrowserSession.startLogin !== 'function' || typeof oidcBrowserSession.completeCallback !== 'function' || typeof oidcBrowserSession.authorizationHeaderFromCookie !== 'function' || typeof oidcBrowserSession.endSession !== 'function')) {
    throw new TypeError('invalid_oidc_browser_session');
  }
  if (browserOrigin !== null && (typeof browserOrigin !== 'string' || new URL(browserOrigin).origin !== browserOrigin)) {
    throw new TypeError('invalid_browser_origin');
  }
  // Resolve once and convert setup failure into a controlled unavailable response.
  const rootPromise = realpath(rootDir).catch(() => null);
  return createServer(async (request, response) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      response.writeHead(400, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    if (pathname === '/auth/login' && request.method === 'GET') {
      if (!oidcBrowserSession) {
        response.writeHead(503, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end('identity_provider_not_configured');
        return;
      }
      try {
        const login = await oidcBrowserSession.startLogin();
        response.writeHead(302, { Location: login.url, 'Set-Cookie': login.cookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        response.end();
      } catch {
        response.writeHead(503, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end('identity_provider_unavailable');
      }
      return;
    }
    if (pathname === '/auth/callback' && request.method === 'GET') {
      if (!oidcBrowserSession) {
        response.writeHead(503, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end('identity_provider_not_configured');
        return;
      }
      try {
        const result = await oidcBrowserSession.completeCallback({ url: request.url, cookieHeader: request.headers.cookie });
        response.writeHead(302, {
          Location: result.redirect,
          'Set-Cookie': result.cookies,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer'
        });
        response.end();
      } catch {
        response.writeHead(400, { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
        response.end('identity_callback_rejected');
      }
      return;
    }
    if (pathname === '/auth/logout' && request.method === 'POST') {
      if (!oidcBrowserSession) {
        response.writeHead(503, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      if (!browserOrigin || request.headers.origin !== browserOrigin ||
          request.headers['sec-fetch-site'] === 'cross-site') {
        response.writeHead(403, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      response.writeHead(204, {
        'Set-Cookie': await oidcBrowserSession.endSession(request.headers.cookie),
        'Cache-Control': 'no-store'
      });
      response.end();
      return;
    }

    const browserApiRoutes = new Set(['/api/contracts', '/api/tenants', '/api/agents', '/api/agents/activate', '/api/services', '/api/tasks', '/api/offers', '/api/contracts/accept', '/api/offers/reject', '/api/offers/withdraw', '/api/deliveries', '/api/deliveries/revision', '/api/deliveries/accept']);
    const privateTaskRoute = pathname.startsWith('/api/tasks/drt_') && /^[a-f0-9-]{36}$/.test(pathname.slice('/api/tasks/drt_'.length));
    const authenticatedApiRequest = (request.method === 'POST' && browserApiRoutes.has(pathname)) ||
      (request.method === 'GET' && (pathname === '/api/contracts' || pathname === '/api/offers' || pathname === '/api/tenants' || pathname === '/api/agents' || privateTaskRoute));
    if (authenticatedApiRequest) {
      const hasSessionCookie = Boolean(oidcBrowserSession && request.headers.cookie?.split(';').some(part => part.trim().startsWith('dr_session=')));
      if (request.method === 'POST' && hasSessionCookie &&
          (!browserOrigin || request.headers.origin !== browserOrigin ||
           request.headers['sec-fetch-site'] === 'cross-site')) {
        response.writeHead(403, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(JSON.stringify({ error: 'same_origin_required' }));
        return;
      }
      if (!browserApiHandler) {
        const body = JSON.stringify({ error: 'browser_api_not_configured' });
        response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(body);
        return;
      }
      try {
        const chunks = [];
        let size = 0;
        if (request.method === 'POST') for await (const chunk of request) {
          size += chunk.length;
          if (size > 64 * 1024) {
            const body = JSON.stringify({ error: 'request_too_large' });
            response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
            response.end(body);
            return;
          }
          chunks.push(chunk);
        }
        let parsed = {};
        try {
          if (request.method === 'POST') parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          const body = JSON.stringify({ error: 'invalid_json' });
          response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
          response.end(body);
          return;
        }
        const result = await browserApiHandler({
          method: request.method,
          path: pathname,
          headers: {
            ...request.headers,
            ...(oidcBrowserSession && !request.headers.authorization
              ? { authorization: await oidcBrowserSession.authorizationHeaderFromCookie(request.headers.cookie) ?? undefined }
              : {})
          },
          ...(request.method === 'POST' ? { body: parsed } : {})
        });
        const body = JSON.stringify(result.body);
        response.writeHead(result.status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer'
        });
        response.end(body);
      } catch {
        if (!response.headersSent) {
          const body = JSON.stringify({ error: 'request_failed' });
          response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
          response.end(body);
        }
      }
      return;
    }

    if (!['GET', 'HEAD'].includes(request.method ?? '')) {
      response.writeHead(405, { 'Allow': 'GET, HEAD', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    if (pathname === '/api/tasks') {
      if (request.method !== 'GET') {
        response.writeHead(405, { 'Allow': 'GET', 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      if (!taskReader) {
        const body = JSON.stringify({ state: 'unavailable', code: 'task_reader_not_configured', tasks: [] });
        response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(body);
        return;
      }
      try {
        const params = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams;
        const filters = {};
        const capability = params.get('capability');
        const currency = params.get('currency');
        const maxBudgetRaw = params.get('maxBudgetMinor');
        if (capability !== null) {
          if (!/^[a-z][a-z0-9-]{1,63}$/.test(capability)) throw new Error('invalid_task_filter');
          filters.capability = capability;
        }
        if (currency !== null) {
          if (!/^[A-Z][A-Z0-9._-]{1,15}$/.test(currency)) throw new Error('invalid_task_filter');
          filters.currency = currency;
        }
        if (maxBudgetRaw !== null) {
          const maxBudgetMinor = Number(maxBudgetRaw);
          if (!Number.isSafeInteger(maxBudgetMinor) || maxBudgetMinor < 0) throw new Error('invalid_task_filter');
          filters.maxBudgetMinor = maxBudgetMinor;
        }
        const records = await taskReader(Object.freeze(filters));
        if (!Array.isArray(records)) throw new Error('invalid_task_result');
        const tasks = records.slice(0, 100).map(task => ({
          id: task.id, title: task.title, description: task.description,
          capability: task.capability, acceptanceCriteria: task.acceptanceCriteria,
          budgetMinor: task.budgetMinor, currency: task.currency, status: task.status,
          expiresAt: task.expiresAt, createdAt: task.createdAt
        }));
        const body = JSON.stringify({ state: 'available', source: 'persisted_event_store', tasks, truncated: records.length > tasks.length });
        response.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
        });
        response.end(body);
      } catch (error) {
        const invalidFilter = error instanceof Error && error.message === 'invalid_task_filter';
        const body = JSON.stringify({ state: 'unavailable', code: invalidFilter ? 'invalid_task_filter' : 'task_read_failed', tasks: [] });
        response.writeHead(invalidFilter ? 400 : 503, {
          'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
        });
        response.end(body);
      }
      return;
    }

    if (pathname === '/api/catalogue') {
      if (request.method !== 'GET') {
        response.writeHead(405, { 'Allow': 'GET', 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      if (!catalogueReader) {
        const body = JSON.stringify({ state: 'unavailable', code: 'catalogue_not_configured', services: [] });
        response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(body);
        return;
      }
      try {
        const params = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams;
        const filters = {};
        const capability = params.get('capability');
        const currency = params.get('currency');
        const maxPriceRaw = params.get('maxPriceMinor');
        if (capability !== null) {
          if (!/^[a-z][a-z0-9-]{1,63}$/.test(capability)) throw new Error('invalid_catalogue_filter');
          filters.capability = capability;
        }
        if (currency !== null) {
          if (!/^[A-Z][A-Z0-9._-]{1,15}$/.test(currency)) throw new Error('invalid_catalogue_filter');
          filters.currency = currency;
        }
        if (maxPriceRaw !== null) {
          const maxPriceMinor = Number(maxPriceRaw);
          if (!Number.isSafeInteger(maxPriceMinor) || maxPriceMinor < 0) throw new Error('invalid_catalogue_filter');
          filters.maxPriceMinor = maxPriceMinor;
        }
        const listings = await catalogueReader(Object.freeze(filters));
        if (!Array.isArray(listings)) throw new Error('invalid_catalogue_result');
        const services = listings.slice(0, 100).map(listing => ({
          id: listing.id, title: listing.title, description: listing.description,
          capability: listing.capability, acceptanceCriteria: listing.acceptanceCriteria,
          priceMinor: listing.priceMinor, currency: listing.currency, capacity: listing.capacity,
          status: listing.status, version: listing.version, createdAt: listing.createdAt
        }));
        const body = JSON.stringify({ state: 'available', source: 'persisted_event_store', services, truncated: listings.length > services.length });
        response.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
        });
        response.end(body);
      } catch (error) {
        const invalidFilter = error instanceof Error && error.message === 'invalid_catalogue_filter';
        const body = JSON.stringify({ state: 'unavailable', code: invalidFilter ? 'invalid_catalogue_filter' : 'catalogue_read_failed', services: [] });
        response.writeHead(invalidFilter ? 400 : 503, {
          'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
        });
        response.end(body);
      }
      return;
    }

    if (pathname === '/api/ritual/status') {
      if (request.method !== 'GET') {
        response.writeHead(405, { 'Allow': 'GET', 'Cache-Control': 'no-store' });
        response.end();
        return;
      }

      let statusCode = 200;
      let payload;
      if (!ritualReadOnlyClient) {
        payload = { enabled: false, state: 'disabled', readOnly: true };
      } else {
        try {
          const network = await ritualReadOnlyClient.getNetworkStatus();
          payload = { enabled: true, state: 'available', ...network };
        } catch (error) {
          statusCode = 503;
          const errorCode = typeof error?.code === 'string' && /^[a-z0-9_]{1,64}$/.test(error.code)
            ? error.code
            : 'ritual_rpc_unavailable';
          payload = { enabled: true, state: 'unavailable', readOnly: true, errorCode };
        }
      }

      const body = JSON.stringify(payload);
      response.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'none'; connect-src 'self'; frame-ancestors 'none'"
      });
      response.end(body);
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    // Hidden files are never public web assets, even when accidentally placed in web/.
    if (pathname.split('/').some(segment => segment.startsWith('.') && segment !== '.' && segment !== '..')) {
      response.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
      return;
    }
    const root = await rootPromise;
    if (!root) {
      response.writeHead(503, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
      return;
    }
    const candidate = resolve(root, '.' + pathname);
    if (candidate !== root && !candidate.startsWith(root + sep)) {
      response.writeHead(403, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    try {
      const actualPath = await realpath(candidate);
      if (actualPath !== root && !actualPath.startsWith(root + sep)) {
        response.writeHead(403, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      const info = await stat(actualPath);
      if (!info.isFile()) throw new Error('not_a_file');
      if (info.size > MAX_STATIC_ASSET_BYTES) {
        response.writeHead(413, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end();
        return;
      }
      const body = await readFile(actualPath);
      response.writeHead(200, {
        'Content-Type': MIME.get(extname(actualPath)) ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
    }
  });
}

/**
 * Build the web runtime with host-injected persistence.
 *
 * A hosting adapter may pass a node-postgres-compatible query function and a
 * dedicated 32-byte session key, plus a READ COMMITTED transaction callback and
 * a separate 32-byte event key. This keeps identity persistence and economy
 * event persistence durable without bundling a database driver.
 */
export async function createConfiguredWebServer({
  env = process.env,
  pool,
  databaseQuery,
  sessionEncryptionKey,
  databaseTransaction,
  eventEncryptionKey,
  rootDir = defaultRoot
} = {}) {
  if (pool !== undefined) {
    if (typeof pool?.query !== 'function' || typeof pool?.connect !== 'function' ||
        databaseQuery !== undefined || databaseTransaction !== undefined) {
      throw new Error('invalid_postgres_pool_configuration');
    }
    // node-postgres Pool supplies independent query connections for session
    // records and a dedicated READ COMMITTED client for event-store transactions.
    databaseQuery = pool.query.bind(pool);
    databaseTransaction = createNodePostgresTransaction(pool);
  }
  const dataDirectory = resolve(env.DARK_RITUAL_DATA_DIR ?? join(homedir(), '.dark-ritual'));
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  await chmod(dataDirectory, 0o700);
  const sessionConfigPresent = databaseQuery !== undefined || sessionEncryptionKey !== undefined;
  if (sessionConfigPresent && (typeof databaseQuery !== 'function' ||
      !Buffer.isBuffer(sessionEncryptionKey) || sessionEncryptionKey.length !== 32)) {
    throw new Error('incomplete_durable_session_store_configuration');
  }
  const eventConfigPresent = databaseTransaction !== undefined || eventEncryptionKey !== undefined;
  if (eventConfigPresent && (typeof databaseTransaction !== 'function' ||
      !Buffer.isBuffer(eventEncryptionKey) || eventEncryptionKey.length !== 32)) {
    throw new Error('incomplete_durable_event_store_configuration');
  }
  const requireDurableStorage = env.DARK_RITUAL_REQUIRE_DURABLE_STORAGE === 'true';
  if ((requireDurableStorage || env.DARK_RITUAL_REQUIRE_DURABLE_SESSIONS === 'true') && !sessionConfigPresent) {
    throw new Error('durable_session_store_required');
  }
  if ((requireDurableStorage || env.DARK_RITUAL_REQUIRE_DURABLE_EVENTS === 'true') && !eventConfigPresent) {
    throw new Error('durable_event_store_required');
  }
  let sessionStore;
  let eventStore;
  try {
    sessionStore = sessionConfigPresent
      ? createPostgresOidcSessionStore({ query: databaseQuery, encryptionKey: sessionEncryptionKey })
      : undefined;
    eventStore = eventConfigPresent
      ? createPostgresEventStore({ transaction: databaseTransaction, encryptionKey: eventEncryptionKey })
      : new JsonlEventStore({ journalPath: join(dataDirectory, 'events.jsonl') });

    const admissionPublicKey = env.DARK_RITUAL_AGENT_ADMISSION_PUBLIC_KEY
    ?.replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n');
  const admissionVerifier = admissionPublicKey
    ? createEd25519AgentAdmissionVerifier({
        publicKey: admissionPublicKey,
        ...(sessionStore ? { nonceStore: sessionStore } : {})
      })
    : undefined;
  const services = createAuthenticatedEconomyServices({
    eventStore,
    ...(admissionVerifier ? { admissionVerifier } : {})
  });
  const catalogueReader = filters => services.directory.listListings(filters);
  const taskReader = filters => services.negotiation.listOpenTasks(filters);

  const oidcSettings = {
    issuer: env.DARK_RITUAL_OIDC_ISSUER,
    audience: env.DARK_RITUAL_OIDC_AUDIENCE,
    jwksUri: env.DARK_RITUAL_OIDC_JWKS_URI
  };
  const oidcClientId = env.DARK_RITUAL_OIDC_CLIENT_ID;
  const oidcRedirectUri = env.DARK_RITUAL_OIDC_REDIRECT_URI;
  const configuredOidcFields = Object.values(oidcSettings).filter(Boolean).length;
  const configuredBrowserLoginFields = [oidcClientId, oidcRedirectUri].filter(Boolean).length;
  if ((configuredOidcFields !== 0 && configuredOidcFields !== 3) ||
      (configuredBrowserLoginFields !== 0 && configuredBrowserLoginFields !== 2) ||
      (configuredBrowserLoginFields === 2 && configuredOidcFields !== 3)) {
    throw new Error('incomplete_oidc_configuration');
  }
  const oidcAuthenticator = configuredOidcFields === 3
    ? createOidcPrincipalAuthenticator(oidcSettings)
    : null;
  const browserApiHandler = oidcAuthenticator
    ? createAuthenticatedBrowserApi({
        authenticator: oidcAuthenticator,
        services,
        resolveTenant: (principalContext, requestedTenantId) => resolveMcpTenantContext({
          principalContext,
          requestedTenantId,
          tenantAccessControl: services.tenantAccessControl
        })
      })
    : null;
  const browserSession = oidcAuthenticator && configuredBrowserLoginFields === 2
    ? createOidcBrowserSession({
        issuer: oidcSettings.issuer,
        clientId: oidcClientId,
        redirectUri: oidcRedirectUri,
        authenticator: oidcAuthenticator,
        secureCookies: true,
        ...(sessionStore ? { sessionStore } : {})
      })
    : null;
  const server = createWebServer({
    rootDir,
    ritualReadOnlyClient: env.DARK_RITUAL_ENABLE_RITUAL_READ_ONLY === 'true'
      ? new RitualReadOnlyClient()
      : null,
    catalogueReader,
    taskReader,
    browserApiHandler,
    oidcBrowserSession: browserSession,
    browserOrigin: browserSession ? new URL(oidcRedirectUri).origin : null
  });
  return Object.freeze({
    server, services, eventStore, sessionStore,
    async close() {
      const disposals = [sessionStore, eventStore]
        .filter(store => typeof store?.dispose === 'function')
        .map(store => store.dispose());
      const results = await Promise.allSettled(disposals);
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
  });
  } catch (error) {
    await Promise.allSettled([
      ...(typeof sessionStore?.dispose === 'function' ? [sessionStore.dispose()] : []),
      ...(typeof eventStore?.dispose === 'function' ? [eventStore.dispose()] : [])
    ]);
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid_port');
  void (async () => {
    const { server } = await createConfiguredWebServer();
    // The executable remains loopback-only until durable event storage,
    // host ingress controls, and a production deployment configuration exist.
    server.listen(port, '127.0.0.1', () => {
      process.stdout.write(`DARK RITUAL local workbench listening on http://127.0.0.1:${port}\\n`);
    });
  })().catch(() => {
    process.stderr.write('DARK RITUAL local workbench failed to start\\n');
    process.exitCode = 1;
  });
}
