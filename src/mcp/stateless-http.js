/**
 * DARK RITUAL MODULE
 * Provider-neutral stateless Streamable HTTP adapter.
 *
 * Every POST is independently authenticated and receives a fresh McpServer
 * and StreamableHTTPServerTransport. No MCP session or principal is cached.
 * This module exports a handler only; it does not bind a socket or deploy.
 */
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createRequestScopedMcpServer } from './create-server.js';

const MAX_ALLOWED_HOSTS = 32;
// Current tool schemas need far less than this; 256 KiB leaves room for
// legitimate evidence references while limiting per-request memory pressure.
const MAX_HTTP_REQUEST_BODY_BYTES = 256 * 1024;

function readConfiguration(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('invalid_authenticated_mcp_http_configuration');
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const allowed = new Set([
    'authenticator', 'registerTools', 'serverInfo', 'clock',
    'tenantSelectionForRequest', 'tenantAccessControl', 'allowedHosts',
    'allowedOrigins'
  ]);
  if (Reflect.ownKeys(descriptors).some(key =>
    typeof key !== 'string' || !allowed.has(key) ||
    !Object.hasOwn(descriptors[key], 'value') || !descriptors[key].enumerable
  )) {
    throw new TypeError('invalid_authenticated_mcp_http_configuration');
  }
  return Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => [
    key, descriptor.value
  ]));
}

function writeJsonError(response, statusCode, code, message) {
  if (response.headersSent || response.destroyed) return;
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  };
  if (statusCode === 401) headers['www-authenticate'] = 'Bearer';
  response.writeHead(statusCode, headers);
  response.end(JSON.stringify({
    jsonrpc: '2.0',
    error: { code, message },
    id: null
  }));
}

/**
 * Create a handler suitable for mounting on a Node.js HTTP server/router.
 *
 * allowedHosts is mandatory to keep SDK DNS-rebinding protection enabled.
 * The application supplies trusted tool registration and credential
 * verification. No identity-provider or web-framework dependency is added.
 */
export function createStatelessAuthenticatedMcpHttpHandler(options) {
  const config = readConfiguration(options);
  const {
    authenticator,
    registerTools,
    serverInfo,
    clock,
    tenantSelectionForRequest,
    tenantAccessControl,
    allowedHosts,
    allowedOrigins = []
  } = config;

  if (!authenticator || typeof authenticator.authenticateAuthorizationHeader !== 'function' ||
      typeof registerTools !== 'function' ||
      (clock !== undefined && typeof clock !== 'function') ||
      (tenantSelectionForRequest !== undefined && typeof tenantSelectionForRequest !== 'function') ||
      !Array.isArray(allowedHosts) || allowedHosts.length < 1 ||
      allowedHosts.length > MAX_ALLOWED_HOSTS ||
      allowedHosts.some(host => typeof host !== 'string' || !host.trim() || host.length > 255 || host === '*') ||
      new Set(allowedHosts).size !== allowedHosts.length ||
      !Array.isArray(allowedOrigins) ||
      allowedOrigins.some(origin => typeof origin !== 'string' || !origin.trim() || origin.length > 512)) {
    throw new TypeError('invalid_authenticated_mcp_http_configuration');
  }

  const trustedConfig = Object.freeze({
    authenticator,
    registerTools,
    ...(serverInfo === undefined ? {} : { serverInfo }),
    ...(clock === undefined ? {} : { clock }),
    ...(tenantSelectionForRequest === undefined ? {} : { tenantSelectionForRequest }),
    ...(tenantAccessControl === undefined ? {} : { tenantAccessControl }),
    allowedHosts: Object.freeze([...allowedHosts]),
    allowedOrigins: Object.freeze([...allowedOrigins])
  });

  return async function handleAuthenticatedMcpRequest(request, response) {
    if (!request || !response || typeof request !== 'object' || typeof response !== 'object') {
      throw new TypeError('invalid_http_request_context');
    }
    if (request.method !== 'POST') {
      response.setHeader('allow', 'POST');
      writeJsonError(response, 405, -32000, 'Method not allowed');
      return;
    }

    // Enforce Host/Origin at the Node HTTP boundary as defense in depth.
    // Do not rely solely on transport-level checks after request adaptation.
    const hostHeader = request.headers?.host;
    const allowedHosts = trustedConfig.allowedHosts.map(host => host.toLowerCase());
    if (typeof hostHeader !== 'string' ||
        !allowedHosts.includes(hostHeader.toLowerCase())) {
      writeJsonError(response, 403, -32003, 'Request host not allowed');
      return;
    }
    const originHeader = request.headers?.origin;
    if (originHeader !== undefined &&
        (typeof originHeader !== 'string' ||
         !trustedConfig.allowedOrigins.includes(originHeader))) {
      writeJsonError(response, 403, -32003, 'Request origin not allowed');
      return;
    }

    let server;
    let transport;
    let serverClosed = false;
    let transportClosed = false;
    const controller = new AbortController();
    const abortRequest = () => controller.abort();
    const cleanup = async () => {
      // Do not latch cleanup before resources exist: the client can disconnect
      // while authentication is pending and the server may resolve afterward.
      if (transport && !transportClosed) {
        transportClosed = true;
        try { await transport.close(); } catch { /* cleanup must not mask request result */ }
      }
      if (server && !serverClosed) {
        serverClosed = true;
        try { await server.close(); } catch { /* cleanup must not mask request result */ }
      }
    };

    request.once('aborted', abortRequest);
    response.once('finish', cleanup);
    response.once('close', () => {
      if (!response.writableEnded) abortRequest();
      void cleanup();
    });

    try {
      const authorization = request.headers?.authorization;
      server = await createRequestScopedMcpServer({
        authorization,
        authenticator: trustedConfig.authenticator,
        registerTools: trustedConfig.registerTools,
        ...(trustedConfig.serverInfo === undefined ? {} : { serverInfo: trustedConfig.serverInfo }),
        ...(trustedConfig.clock === undefined ? {} : { clock: trustedConfig.clock }),
        signal: controller.signal,
        ...(trustedConfig.tenantSelectionForRequest === undefined
          ? {}
          : {
              tenantSelectionForRequest: (principalContext, { signal } = {}) =>
                trustedConfig.tenantSelectionForRequest(request, principalContext, { signal })
            }),
        ...(trustedConfig.tenantAccessControl === undefined
          ? {}
          : { tenantAccessControl: trustedConfig.tenantAccessControl })
      });
      if (controller.signal.aborted) {
        await cleanup();
        return;
      }

      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        enableDnsRebindingProtection: true,
        maxRequestBodySize: MAX_HTTP_REQUEST_BODY_BYTES,
        allowedHosts: [...trustedConfig.allowedHosts],
        ...(trustedConfig.allowedOrigins.length
          ? { allowedOrigins: [...trustedConfig.allowedOrigins] }
          : {})
      });
      await server.connect(transport);
      if (controller.signal.aborted) {
        await cleanup();
        return;
      }
      await transport.handleRequest(request, response);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (controller.signal.aborted || message === 'mcp_request_aborted') {
        await cleanup();
        return;
      }
      // Match only exact internal error identifiers. Substring matching lets
      // arbitrary provider/callback error text accidentally select a public
      // status class (and can leak classification behavior).
      const authenticationErrors = new Set([
        'bearer_credential_required',
        'invalid_bearer_authorization',
        'credential_verification_failed',
        'credential_claims_rejected',
        'invalid_verified_credential_claims',
        'authenticated_principal_context_required',
        'principal_context_expired'
      ]);
      const tenantAccessErrors = new Set([
        'tenant_access_denied',
        'tenant_role_insufficient',
        'tenant_principal_mismatch',
        'tenant_context_stale',
        'tenant_scope_mismatch',
        'tenant_context_expired'
      ]);
      const tenantInputErrors = new Set([
        'invalid_tenant_selector',
        'invalid_tenant_selection',
        'invalid_tenant_role'
      ]);
      if (authenticationErrors.has(message)) {
        writeJsonError(response, 401, -32001, 'Authentication required');
      } else if (tenantAccessErrors.has(message)) {
        writeJsonError(response, 403, -32003, 'Tenant access denied');
      } else if (tenantInputErrors.has(message)) {
        writeJsonError(response, 400, -32600, 'Invalid tenant selection');
      } else {
        writeJsonError(response, 500, -32603, 'Internal server error');
      }
      await cleanup();
    }
  };
}
