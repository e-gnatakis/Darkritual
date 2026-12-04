/**
 * DARK RITUAL MODULE
 * Provider-neutral composition boundary for one authenticated MCP session.
 *
 * A transport adapter must extract the Authorization header and call this
 * factory for each new request/session. It must never reuse the returned
 * McpServer across principals. This module does not implement HTTP, OAuth,
 * credential verification, or a public network listener.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { assertAuthenticatedPrincipalContext } from '../core/principal-context.js';
import { resolveMcpTenantContext } from './tenant-context.js';

// Economy tool schemas accept small, bounded payloads; keep protocol-level
// argument traversal bounded even if a future schema becomes more permissive.
const MAX_TOOL_INPUT_ELEMENTS = 1024;

const ALLOWED_OPTIONS = new Set([
  'authorization',
  'authenticator',
  'registerTools',
  'serverInfo',
  'clock',
  'tenantSelection',
  'tenantSelectionForRequest',
  'tenantAccessControl',
  'signal'
]);

function awaitWithAbort(promise, signal) {
  if (!signal) return Promise.resolve(promise);
  if (signal.aborted) return Promise.reject(new Error('mcp_request_aborted'));
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      cleanup();
      reject(new Error('mcp_request_aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      value => { cleanup(); resolve(value); },
      error => { cleanup(); reject(error); }
    );
  });
}

function readOptions(value) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('invalid_request_server_configuration');
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('invalid_request_server_configuration');
    }
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(descriptors).some(key =>
      typeof key !== 'string' || !ALLOWED_OPTIONS.has(key) ||
      !Object.hasOwn(descriptors[key], 'value') || !descriptors[key].enumerable
    )) {
      throw new Error('unexpected_request_identity_input');
    }
    return Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => [
      key, descriptor.value
    ]));
  } catch (error) {
    if (error instanceof TypeError && error.message === 'invalid_request_server_configuration') {
      throw error;
    }
    throw new Error('invalid_request_server_configuration');
  }
}

/**
 * Authenticate one incoming MCP request/session and construct an isolated
 * server. The credential verifier remains injected so the caller can select
 * its identity provider without coupling this composition layer to it.
 *
 * registerTools is trusted application code and receives only the
 * module-minted principal and, when selected, freshly resolved tenant scope.
 */
export async function createRequestScopedMcpServer(options) {
  const config = readOptions(options);
  const {
    authorization,
    authenticator,
    registerTools,
    serverInfo = { name: 'dark-ritual-economy', version: '0.2.0' },
    clock = () => new Date(),
    tenantSelection,
    tenantSelectionForRequest,
    tenantAccessControl,
    signal
  } = config;

  if (!authenticator || typeof authenticator.authenticateAuthorizationHeader !== 'function' ||
      typeof registerTools !== 'function' || typeof clock !== 'function' ||
      (tenantSelectionForRequest !== undefined && typeof tenantSelectionForRequest !== 'function') ||
      (tenantSelection !== undefined && tenantSelectionForRequest !== undefined) ||
      (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function')) ||
      !serverInfo || typeof serverInfo !== 'object' || Array.isArray(serverInfo) ||
      typeof serverInfo.name !== 'string' || !serverInfo.name.trim() ||
      typeof serverInfo.version !== 'string' || !serverInfo.version.trim()) {
    throw new TypeError('invalid_request_server_configuration');
  }

  const assertRequestActive = () => {
    if (signal?.aborted) throw new Error('mcp_request_aborted');
  };
  assertRequestActive();
  // Stop awaiting provider verification immediately when the client disconnects.
  // The verifier still receives the signal and must honor it to cancel its own I/O.
  const principalContext = await awaitWithAbort(
    authenticator.authenticateAuthorizationHeader(authorization, { signal }), signal
  );
  assertRequestActive();
  assertAuthenticatedPrincipalContext(principalContext, { clock });

  // Resolve request-derived tenant hints only after authenticating the bearer.
  // Callback failures are application/integration failures, not proof of an
  // authorization denial. Do not let callback text impersonate protocol errors.
  let selectedTenant = tenantSelection;
  if (tenantSelectionForRequest) {
    try {
      selectedTenant = await awaitWithAbort(
        tenantSelectionForRequest(principalContext, { signal }), signal
      );
    } catch (error) {
      if (signal?.aborted || error?.message === 'mcp_request_aborted') {
        throw new Error('mcp_request_aborted');
      }
      throw new Error('tenant_selection_callback_failed');
    }
  }
  assertRequestActive();

  let tenantContext;
  if (selectedTenant !== undefined) {
    if (!selectedTenant || typeof selectedTenant !== 'object' ||
        Array.isArray(selectedTenant) ||
        Object.getPrototypeOf(selectedTenant) !== Object.prototype ||
        Object.keys(selectedTenant).some(key =>
          !['requestedTenantId', 'minimumRole'].includes(key)
        ) ||
        !Object.hasOwn(selectedTenant, 'requestedTenantId')) {
      throw new Error('invalid_tenant_selection');
    }
    tenantContext = await awaitWithAbort(resolveMcpTenantContext({
      principalContext,
      requestedTenantId: selectedTenant.requestedTenantId,
      minimumRole: selectedTenant.minimumRole ?? 'member',
      tenantAccessControl,
      clock
    }), signal);
    assertRequestActive();
  }

  // Construct here, not in the transport singleton: each authenticated
  // session gets a new protocol server and an immutable trusted context.
  assertRequestActive();
  const server = new McpServer(serverInfo, { maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS });
  const context = Object.freeze({ principalContext, tenantContext });
  try {
    const registration = registerTools(server, context);
    if (registration && typeof registration.then === 'function') {
      // Observe a rejected thenable so a deliberately invalid async registrar
      // cannot create an unhandled rejection after this factory fails closed.
      Promise.resolve(registration).catch(() => {});
      throw new Error('mcp_tool_registration_must_be_synchronous');
    }
    return server;
  } catch (error) {
    // The transport adapter never receives this partially initialized server,
    // so it cannot own cleanup. Close it here before propagating the failure.
    try { await server.close(); } catch { /* preserve the registration failure */ }
    throw error;
  }
}
