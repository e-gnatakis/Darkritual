import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createOidcBrowserSession } from '../src/web/oidc-browser-session.js';

const issuer = 'https://identity.example.test/';
const clientId = 'dark-ritual-browser';
const redirectUri = 'https://app.example.test/auth/callback';
const now = new Date();
function principalIdForSubject(subject) {
  return 'prn_' + createHash('sha256').update(issuer, 'utf8')
    .update(Buffer.from([0])).update(subject, 'utf8').digest('hex');
}

async function fixture(sessionStore) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  Object.assign(jwk, { kid: 'oidc-test-key', alg: 'RS256', use: 'sig' });
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const calls = [];
  let nonce = null;
  let expectedChallenge = null;
  let accessSubject = 'operator-1';
  async function signedIdToken(value = nonce, {
    subject = 'operator-1',
    includeExpiry = true,
    expiresAt = Math.floor(now.getTime() / 1000) + 300
  } = {}) {
    const token = new SignJWT({ nonce: value })
      .setProtectedHeader({ alg: 'RS256', kid: 'oidc-test-key' })
      .setIssuer(issuer).setAudience(clientId).setSubject(subject)
      .setIssuedAt(Math.floor(now.getTime() / 1000));
    if (includeExpiry) token.setExpirationTime(expiresAt);
    return token.sign(privateKey);
  }
  let idToken = await signedIdToken('unused-nonce-placeholder');
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === 'https://identity.example.test/.well-known/openid-configuration') {
      return { ok: true, json: async () => ({
        issuer, authorization_endpoint: 'https://identity.example.test/authorize',
        token_endpoint: 'https://identity.example.test/token', jwks_uri: 'https://identity.example.test/jwks'
      }) };
    }
    if (String(url) === 'https://identity.example.test/token') {
      const body = new URLSearchParams(options.body);
      expectedChallenge = createHash('sha256').update(body.get('code_verifier')).digest('base64url');
      assert.equal(body.get('code'), 'one-time-code');
      assert.equal(body.get('client_id'), clientId);
      assert.equal(body.get('redirect_uri'), redirectUri);
      return { ok: true, json: async () => ({
        access_token: 'a'.repeat(48), token_type: 'Bearer', expires_in: 600, id_token: idToken
      }) };
    }
    throw new Error('unexpected_test_fetch');
  };
  const authenticatorCalls = [];
  const authenticator = {
    async authenticateAuthorizationHeader(value) {
      authenticatorCalls.push(value);
      assert.equal(value, 'Bearer ' + 'a'.repeat(48));
      return { id: principalIdForSubject(accessSubject) };
    }
  };
  const sessions = createOidcBrowserSession({
    issuer, clientId, redirectUri, authenticator, fetchImpl,
    jwksResolver: () => jwks, clock: () => new Date(now), secureCookies: true,
    ...(sessionStore ? { sessionStore } : {})
  });
  return {
    sessions, calls, authenticatorCalls,
    setNonce(value) { nonce = value; },
    setIdToken(value) { idToken = value; },
    setAccessSubject(value) { accessSubject = value; },
    getChallenge() { return expectedChallenge; },
    signedIdToken
  };
}

test('uses browser-bound state, nonce and S256 PKCE before creating an opaque HttpOnly session', async () => {
  const f = await fixture();
  const login = await f.sessions.startLogin();
  const authorizationUrl = new URL(login.url);
  assert.equal(authorizationUrl.origin, 'https://identity.example.test');
  assert.equal(authorizationUrl.pathname, '/authorize');
  assert.equal(authorizationUrl.searchParams.get('response_type'), 'code');
  assert.equal(authorizationUrl.searchParams.get('client_id'), clientId);
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authorizationUrl.searchParams.get('state'), /^[A-Za-z0-9_-]{40,}$/);
  assert.match(authorizationUrl.searchParams.get('nonce'), /^[A-Za-z0-9_-]{40,}$/);
  assert.match(login.cookie, /^dr_oidc_state=[A-Za-z0-9_-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  f.setNonce(authorizationUrl.searchParams.get('nonce'));
  f.setIdToken(await f.signedIdToken());

  const result = await f.sessions.completeCallback({
    url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state'),
    cookieHeader: login.cookie.split(';')[0]
  });
  assert.equal(result.redirect, '/');
  assert.equal(result.principalId, principalIdForSubject('operator-1'));
  assert.match(result.cookies[0], /^dr_session=[A-Za-z0-9_-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  assert.match(result.cookies[1], /^dr_oidc_state=;.*Max-Age=0/);
  assert.equal(await f.sessions.authorizationHeaderFromCookie('other=x; ' + result.cookies[0].split(';')[0]), 'Bearer ' + 'a'.repeat(48));
  assert.equal(f.authenticatorCalls.length, 1);
  assert.equal(f.getChallenge(), authorizationUrl.searchParams.get('code_challenge'));
  assert.equal(f.calls[1].options.redirect, 'error');
  assert.equal(f.calls[1].options.method, 'POST');
  assert.equal((await f.sessions.endSession(result.cookies[0].split(';')[0])).every(value => value.includes('Max-Age=0')), true);
  assert.equal(await f.sessions.authorizationHeaderFromCookie(result.cookies[0].split(';')[0]), null);
});

test('rejects unknown, replayed and browser-unbound callback state before exchanging a code', async () => {
  const f = await fixture();
  const login = await f.sessions.startLogin();
  const authorizationUrl = new URL(login.url);
  const callback = redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state');
  await assert.rejects(f.sessions.completeCallback({ url: redirectUri + '?code=one-time-code&state=unknown' }), /oidc_state_invalid_or_expired/);
  await assert.rejects(f.sessions.completeCallback({ url: callback, cookieHeader: 'dr_oidc_state=attacker-controlled' }), /oidc_state_invalid_or_expired/);
  f.setNonce(authorizationUrl.searchParams.get('nonce'));
  f.setIdToken(await f.signedIdToken());
  await f.sessions.completeCallback({ url: callback, cookieHeader: login.cookie.split(';')[0] });
  await assert.rejects(f.sessions.completeCallback({ url: callback, cookieHeader: login.cookie.split(';')[0] }), /oidc_state_invalid_or_expired/);
});

test('rejects an ID token with a mismatched nonce and does not create a session', async () => {
  const f = await fixture();
  const login = await f.sessions.startLogin();
  const authorizationUrl = new URL(login.url);
  f.setIdToken(await f.signedIdToken('wrong-nonce'));
  await assert.rejects(f.sessions.completeCallback({
    url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state'),
    cookieHeader: login.cookie.split(';')[0]
  }));
  assert.equal(await f.sessions.authorizationHeaderFromCookie('dr_session=not-a-valid-session-id'), null);
});

test('rejects ID tokens with a missing or expired exp claim', async () => {
  for (const tokenOptions of [
    { includeExpiry: false },
    { includeExpiry: true, expiresAt: Math.floor(now.getTime() / 1000) - 120 }
  ]) {
    const f = await fixture();
    const login = await f.sessions.startLogin();
    const authorizationUrl = new URL(login.url);
    f.setIdToken(await f.signedIdToken(authorizationUrl.searchParams.get('nonce'), tokenOptions));
    await assert.rejects(f.sessions.completeCallback({
      url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state'),
      cookieHeader: login.cookie.split(';')[0]
    }));
    assert.equal(await f.sessions.authorizationHeaderFromCookie('dr_session=not-a-valid-session-id'), null);
  }
});

test('rejects an ID token whose issuer-subject identity differs from the access-token principal', async () => {
  const f = await fixture();
  const login = await f.sessions.startLogin();
  const authorizationUrl = new URL(login.url);
  f.setAccessSubject('different-access-token-subject');
  f.setIdToken(await f.signedIdToken(authorizationUrl.searchParams.get('nonce')));
  await assert.rejects(f.sessions.completeCallback({
    url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state'),
    cookieHeader: login.cookie.split(';')[0]
  }), /oidc_token_subject_mismatch/);
  assert.equal(await f.sessions.authorizationHeaderFromCookie('dr_session=not-a-valid-session-id'), null);
});

test('rejects callback origin/path substitution and OAuth error callbacks', async () => {
  const f = await fixture();
  const login = await f.sessions.startLogin();
  const authorizationUrl = new URL(login.url);
  const state = authorizationUrl.searchParams.get('state');
  await assert.rejects(f.sessions.completeCallback({ url: 'https://attacker.example/auth/callback?code=x&state=' + state }), /oidc_callback_rejected/);
  await assert.rejects(f.sessions.completeCallback({ url: redirectUri + '?error=access_denied&state=' + state }), /oidc_callback_rejected/);
});

test('refuses insecure endpoints and malformed configuration', async () => {
  const authenticator = { authenticateAuthorizationHeader: async () => ({ id: 'prn_test' }) };
  assert.throws(() => createOidcBrowserSession({
    issuer: 'http://identity.example.test/', clientId, redirectUri, authenticator
  }), /invalid_oidc_browser_session_configuration/);
  assert.throws(() => createOidcBrowserSession({
    issuer, clientId, redirectUri: 'http://app.example.test/auth/callback', authenticator
  }), /invalid_oidc_browser_session_configuration/);
});

test('supports an injected shared store across browser-session handler restarts', async () => {
  const pending = new Map();
  const sessions = new Map();
  const sharedStore = {
    async putPending(id, record) { pending.set(id, structuredClone(record)); },
    async getPending(id, now) { const value = pending.get(id); return value && value.expiresAt > now ? structuredClone(value) : null; },
    async consumePending(id, now) { const value = pending.get(id); pending.delete(id); return value && value.expiresAt > now ? structuredClone(value) : null; },
    async putSession(id, record) { sessions.set(id, structuredClone(record)); },
    async getSession(id, now) { const value = sessions.get(id); return value && value.expiresAt > now ? structuredClone(value) : null; },
    async deleteSession(id) { sessions.delete(id); },
    async countPending(now) { return [...pending.values()].filter(value => value.expiresAt > now).length; },
    async countSessions(now) { return [...sessions.values()].filter(value => value.expiresAt > now).length; },
    async pruneExpired(now) {
      for (const [id, value] of pending) if (value.expiresAt <= now) pending.delete(id);
      for (const [id, value] of sessions) if (value.expiresAt <= now) sessions.delete(id);
    }
  };
  const firstProcess = await fixture(sharedStore);
  const login = await firstProcess.sessions.startLogin();
  const authorizationUrl = new URL(login.url);
  firstProcess.setNonce(authorizationUrl.searchParams.get('nonce'));
  firstProcess.setIdToken(await firstProcess.signedIdToken());
  const callback = await firstProcess.sessions.completeCallback({
    url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state'),
    cookieHeader: login.cookie.split(';')[0]
  });

  const restartedProcess = await fixture(sharedStore);
  assert.equal(
    await restartedProcess.sessions.authorizationHeaderFromCookie(callback.cookies[0].split(';')[0]),
    'Bearer ' + 'a'.repeat(48)
  );
  await restartedProcess.sessions.endSession(callback.cookies[0].split(';')[0]);
  assert.equal(await firstProcess.sessions.authorizationHeaderFromCookie(callback.cookies[0].split(';')[0]), null);
});
