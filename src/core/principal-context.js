/** DARK RITUAL MODULE
 * Adapter-neutral boundary for converting a cryptographically verified
 * bearer credential into an opaque, short-lived principal context.
 *
 * The credential verifier is responsible for signature/algorithm/key-rotation
 * checks. This module independently enforces issuer, audience and time bounds.
 * Never pass caller-supplied body fields as a principal context.
 */
import { createHash } from 'node:crypto';

const AUTHENTICATED_CONTEXTS = new WeakSet();
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i;
const SUBJECT_PATTERN = /^[^\u0000-\u001f\u007f]{1,255}$/;
const MAX_ISSUER_LENGTH = 512;
const MAX_CLOCK_SKEW_SECONDS = 60;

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

function readVerifiedClaims(value) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== 'string')) return null;
    const claims = Object.create(null);
    for (const key of keys) {
      const descriptor = descriptors[key];
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) return null;
      claims[key] = descriptor.value;
    }
    return claims;
  } catch {
    // A verifier returning a proxy or hostile claim object fails closed.
    return null;
  }
}

function audienceIncludes(audience, expected) {
  if (typeof audience === 'string') return audience === expected;
  if (!Array.isArray(audience) || audience.length < 1 || audience.length > 16) return false;
  try {
    return audience.every(item => typeof item === 'string') && audience.includes(expected);
  } catch {
    return false;
  }
}

function principalId(issuer, subject) {
  const digest = createHash('sha256')
    .update(issuer, 'utf8')
    .update('\0', 'utf8')
    .update(subject, 'utf8')
    .digest('hex');
  return 'prn_' + digest;
}

/**
 * Create a principal authenticator around a provider-specific cryptographic
 * credential verifier. The verifier must reject invalid signatures, disallowed
 * algorithms, unknown/retired keys, revoked credentials and malformed tokens.
 *
 * Expected verifier result is a verified claims object with standard JWT fields:
 * iss, sub, aud, iat and exp. It must not merely decode an unverified token.
 */
export function createPrincipalContextAuthenticator({
  verifyCredential,
  expectedIssuer,
  expectedAudience,
  clock = () => new Date(),
  maxTokenLifetimeSeconds = 3600
} = {}) {
  if (typeof verifyCredential !== 'function' ||
      typeof expectedIssuer !== 'string' || expectedIssuer.length < 1 ||
      expectedIssuer.length > MAX_ISSUER_LENGTH ||
      typeof expectedAudience !== 'string' || expectedAudience.length < 1 ||
      expectedAudience.length > 255 ||
      typeof clock !== 'function' ||
      !Number.isSafeInteger(maxTokenLifetimeSeconds) ||
      maxTokenLifetimeSeconds < 60 || maxTokenLifetimeSeconds > 86400) {
    throw new TypeError('invalid_principal_authenticator_configuration');
  }

  async function authenticateAuthorizationHeader(authorization, { signal } = {}) {
    if (typeof authorization !== 'string' || authorization.length > 8192) {
      throw new Error('bearer_credential_required');
    }
    const match = BEARER_PATTERN.exec(authorization);
    if (!match || match[1].length < 16 || match[1].length > 4096) {
      throw new Error('invalid_bearer_authorization');
    }

    if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
      throw new TypeError('invalid_authentication_abort_signal');
    }
    if (signal?.aborted) throw new Error('mcp_request_aborted');
    let verified;
    try {
      // Pass the signal to provider adapters that can cancel network/key work,
      // and stop awaiting promptly even when a provider cannot cancel it.
      verified = await awaitWithAbort(verifyCredential(match[1], { signal }), signal);
    } catch (error) {
      if (signal?.aborted || error?.message === 'mcp_request_aborted') {
        throw new Error('mcp_request_aborted');
      }
      throw new Error('credential_verification_failed');
    }
    const claims = readVerifiedClaims(verified);
    if (!claims) throw new Error('invalid_verified_credential_claims');

    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new Error('invalid_authentication_clock');
    }
    const nowSeconds = Math.floor(now.getTime() / 1000);
    if (claims.iss !== expectedIssuer ||
        typeof claims.sub !== 'string' || !SUBJECT_PATTERN.test(claims.sub) ||
        !audienceIncludes(claims.aud, expectedAudience) ||
        !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
        claims.iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS ||
        claims.exp <= nowSeconds ||
        claims.exp <= claims.iat ||
        claims.exp - claims.iat > maxTokenLifetimeSeconds ||
        (claims.nbf !== undefined &&
          (!Number.isSafeInteger(claims.nbf) || claims.nbf > nowSeconds + MAX_CLOCK_SKEW_SECONDS))) {
      throw new Error('credential_claims_rejected');
    }

    const context = Object.freeze({
      type: 'principal',
      id: principalId(claims.iss, claims.sub),
      authenticatedAt: now.toISOString(),
      expiresAt: new Date(claims.exp * 1000).toISOString()
    });
    AUTHENTICATED_CONTEXTS.add(context);
    return context;
  }

  return Object.freeze({ authenticateAuthorizationHeader });
}

/**
 * Validate that a context was minted by this module, not reconstructed from
 * request JSON. Call at each trusted service boundary; contexts expire.
 */
export function assertAuthenticatedPrincipalContext(context, {
  clock = () => new Date()
} = {}) {
  if (!context || typeof context !== 'object' ||
      !AUTHENTICATED_CONTEXTS.has(context)) {
    throw new Error('authenticated_principal_context_required');
  }
  const now = clock();
  const expiresAt = Date.parse(context.expiresAt);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      !Number.isFinite(expiresAt) || now.getTime() >= expiresAt) {
    throw new Error('principal_context_expired');
  }
  return context;
}

export function isAuthenticatedPrincipalContext(context) {
  return Boolean(context && typeof context === 'object' &&
    AUTHENTICATED_CONTEXTS.has(context));
}


/**
 * Resolve a service actor from a principal context. Local prototype mode
 * accepts legacy structural principals; remotely exposed services must enable
 * authenticatedOnly so caller-created objects cannot impersonate a principal.
 */
export function requirePrincipalContext(context, {
  authenticatedOnly = false,
  clock = () => new Date()
} = {}) {
  if (authenticatedOnly) assertAuthenticatedPrincipalContext(context, { clock });
  if (!context || context.type !== 'principal' ||
      typeof context.id !== 'string' || context.id.trim().length < 3) {
    throw new Error('authenticated_principal_required');
  }
  return { type: 'principal', id: context.id };
}
