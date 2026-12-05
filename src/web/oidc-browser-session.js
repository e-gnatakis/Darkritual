/**
 * DARK RITUAL MODULE
 * Provider-neutral OIDC Authorization Code + PKCE browser sessions.
 * Tokens and PKCE verifiers remain server-side; the browser receives only
 * an opaque HttpOnly session cookie. The in-memory store is local-beta only.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const PENDING_TTL_MS = 10 * 60 * 1000;
const DEFAULT_SESSION_TTL_MS = 60 * 60 * 1000;
const COOKIE_NAME = 'dr_session';
const STATE_COOKIE_NAME = 'dr_oidc_state';
const SAFE_REDIRECT = '/';

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}
function sha256Base64Url(value) {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}
function parseCookies(header) {
  const result = new Map();
  if (typeof header !== 'string' || header.length > 8192) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (/^[A-Za-z0-9_-]{1,64}$/.test(name) && value.length <= 2048) result.set(name, value);
  }
  return result;
}
function secureHttps(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}
function cookieHeader(name, value, { secure, maxAge }) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function createOidcBrowserSession({
  issuer,
  clientId,
  redirectUri,
  authenticator,
  fetchImpl = globalThis.fetch,
  jwksResolver,
  clock = () => new Date(),
  secureCookies = true,
  sessionTtlMs = DEFAULT_SESSION_TTL_MS
} = {}) {
  if (!secureHttps(issuer) || new URL(issuer).search || typeof clientId !== 'string' || !/^[A-Za-z0-9._~-]{1,255}$/.test(clientId) ||
      !secureHttps(redirectUri) || new URL(redirectUri).search || typeof authenticator?.authenticateAuthorizationHeader !== 'function' ||
      typeof fetchImpl !== 'function' || (jwksResolver !== undefined && typeof jwksResolver !== 'function') || typeof clock !== 'function' ||
      !Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 60_000 || sessionTtlMs > 86_400_000) {
    throw new TypeError('invalid_oidc_browser_session_configuration');
  }

  const pending = new Map();
  const sessions = new Map();
  let metadataPromise;
  let jwks;
  async function metadata() {
    if (!metadataPromise) {
      metadataPromise = (async () => {
        const discoveryUrl = new URL('.well-known/openid-configuration', issuer.endsWith('/') ? issuer : issuer + '/');
        const response = await fetchImpl(discoveryUrl, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('oidc_discovery_failed');
        const data = await response.json();
        if (!data || data.issuer !== issuer || !secureHttps(data.authorization_endpoint) ||
            !secureHttps(data.token_endpoint) || !secureHttps(data.jwks_uri)) {
          throw new Error('oidc_discovery_rejected');
        }
        return data;
      })().catch(error => {
        metadataPromise = null;
        throw error;
      });
    }
    return metadataPromise;
  }
  async function startLogin() {
    const provider = await metadata();
    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('invalid_session_clock');
    for (const [key, value] of pending) if (value.expiresAt <= now.getTime()) pending.delete(key);
    if (pending.size >= 1000) throw new Error('oidc_login_capacity_reached');
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken(48);
    const browserBinding = randomToken();
    pending.set(state, {
      nonce, verifier, browserBinding, expiresAt: now.getTime() + PENDING_TTL_MS
    });
    const url = new URL(provider.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', 'openid profile');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', sha256Base64Url(verifier));
    url.searchParams.set('code_challenge_method', 'S256');
    return Object.freeze({
      url: url.toString(),
      cookie: cookieHeader(STATE_COOKIE_NAME, browserBinding, { secure: secureCookies, maxAge: Math.floor(PENDING_TTL_MS / 1000) })
    });
  }

  async function completeCallback({ url, cookieHeader: requestCookieHeader } = {}) {
    const callback = new URL(url, redirectUri);
    const state = callback.searchParams.get('state');
    const code = callback.searchParams.get('code');
    if (callback.origin !== new URL(redirectUri).origin ||
        callback.pathname !== new URL(redirectUri).pathname ||
        !state || state.length > 256 || !code || code.length > 4096 ||
        callback.searchParams.has('error')) throw new Error('oidc_callback_rejected');
    const challenge = pending.get(state);
    const browserBinding = parseCookies(requestCookieHeader).get(STATE_COOKIE_NAME);
    if (!challenge || !browserBinding || browserBinding.length !== challenge.browserBinding.length ||
        !timingSafeEqual(Buffer.from(browserBinding), Buffer.from(challenge.browserBinding))) {
      throw new Error('oidc_state_invalid_or_expired');
    }
    pending.delete(state);
    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || challenge.expiresAt <= now.getTime()) throw new Error('oidc_state_invalid_or_expired');

    const provider = await metadata();
    const tokenBody = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: challenge.verifier
    });
    const tokenResponse = await fetchImpl(provider.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: tokenBody,
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    });
    if (!tokenResponse.ok) throw new Error('oidc_token_exchange_failed');
    const tokens = await tokenResponse.json();
    if (!tokens || typeof tokens.access_token !== 'string' || tokens.access_token.length < 16 ||
        tokens.access_token.length > 8192 || typeof tokens.id_token !== 'string' || tokens.id_token.length > 8192 ||
        !Number.isFinite(tokens.expires_in) || tokens.expires_in < 1 ||
        tokens.expires_in > 86_400 || (tokens.token_type !== undefined &&
          (typeof tokens.token_type !== 'string' || tokens.token_type.toLowerCase() !== 'bearer'))) {
      throw new Error('oidc_token_response_rejected');
    }
    if (!jwks) jwks = jwksResolver ? jwksResolver(provider) : createRemoteJWKSet(new URL(provider.jwks_uri), {
      timeoutDuration: 5000, cooldownDuration: 30_000, cacheMaxAge: 300_000
    });
    const idClaims = (await jwtVerify(tokens.id_token, jwks, {
      issuer, audience: clientId, algorithms: ['RS256', 'ES256'],
      clockTolerance: 60, nonce: challenge.nonce
    })).payload;
    const idTokenNow = clock();
    if (!(idTokenNow instanceof Date) || !Number.isFinite(idTokenNow.getTime()) ||
        idClaims.nonce !== challenge.nonce || typeof idClaims.sub !== 'string' ||
        !idClaims.sub || idClaims.sub.length > 255 ||
        !Number.isSafeInteger(idClaims.iat) || idClaims.iat > Math.floor(idTokenNow.getTime() / 1000) + 60 ||
        (idClaims.azp !== undefined && idClaims.azp !== clientId) ||
        (Array.isArray(idClaims.aud) && idClaims.aud.length > 1 && idClaims.azp !== clientId)) {
      throw new Error('oidc_id_token_claims_rejected');
    }
    const principal = await authenticator.authenticateAuthorizationHeader('Bearer ' + tokens.access_token);
    if (!principal || typeof principal.id !== 'string') throw new Error('oidc_access_token_principal_rejected');
    const sessionNow = clock();
    if (!(sessionNow instanceof Date) || !Number.isFinite(sessionNow.getTime())) throw new Error('invalid_session_clock');
    const sessionId = randomToken();
    const tokenExpiry = sessionNow.getTime() + Math.min(tokens.expires_in * 1000, sessionTtlMs);
    for (const [id, session] of sessions) if (session.expiresAt <= sessionNow.getTime()) sessions.delete(id);
    if (sessions.size >= 10_000) throw new Error('oidc_session_capacity_reached');
    sessions.set(sessionId, {
      accessToken: tokens.access_token,
      principalId: principal.id,
      expiresAt: tokenExpiry
    });
    return Object.freeze({
      cookies: [
        cookieHeader(COOKIE_NAME, sessionId, { secure: secureCookies, maxAge: Math.floor((tokenExpiry - sessionNow.getTime()) / 1000) }),
        cookieHeader(STATE_COOKIE_NAME, '', { secure: secureCookies, maxAge: 0 })
      ],
      redirect: SAFE_REDIRECT,
      principalId: principal.id
    });
  }

  function authorizationHeaderFromCookie(header) {
    const sessionId = parseCookies(header).get(COOKIE_NAME);
    if (!sessionId || !/^[A-Za-z0-9_-]{40,64}$/.test(sessionId)) return null;
    const session = sessions.get(sessionId);
    const now = clock();
    if (!session || !(now instanceof Date) || !Number.isFinite(now.getTime()) || session.expiresAt <= now.getTime()) {
      sessions.delete(sessionId);
      return null;
    }
    return 'Bearer ' + session.accessToken;
  }

  function endSession(header) {
    const cookies = parseCookies(header);
    const sessionId = cookies.get(COOKIE_NAME);
    if (sessionId) sessions.delete(sessionId);
    return [
      cookieHeader(COOKIE_NAME, '', { secure: secureCookies, maxAge: 0 }),
      cookieHeader(STATE_COOKIE_NAME, '', { secure: secureCookies, maxAge: 0 })
    ];
  }

  return Object.freeze({ startLogin, completeCallback, authorizationHeaderFromCookie, endSession });
}
