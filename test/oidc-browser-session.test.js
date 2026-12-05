import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createOidcBrowserSession } from '../src/web/oidc-browser-session.js';

const issuer = 'https://identity.example.test/';
const clientId = 'dark-ritual-browser';
const redirectUri = 'https://app.example.test/auth/callback';
const now = new Date('2026-12-05T12:00:00.000Z');

async function fixture() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'oidc-test-key';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const calls = [];
  let nonce = null;
  let expectedChallenge = null;
  async function signedIdToken(value = nonce) {
    return new SignJWT({ nonce: value })
      .setProtectedHeader({ alg: 'RS256', kid: 'oidc-test-key' })
      .setIssuer(issuer).setAudience(clientId).setSubject('operator-1')
      .setIssuedAt(Math.floor(now.getTime() / 1000))
      .setExpirationTime(Math.floor(now.getTime() / 1000) + 300)
      .sign(privateKey);
  }
  let idToken = await signedIdToken('unused-nonce-placeholder');
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === 'https://identity.example.test/.well-known/openid-configuration') {
      return { ok: true, json: async () => ({
        issuer,
        authorization_endpoint: 'https://identity.example.test/authorize',
        token_endpoint: 'https://identity.example.test/token',
        jwks_uri: 'https://identity.example.test/jwks'
      }) };
    }
    if (String(url) === 'https://identity.example.test/token') {
      const body = new URLSearchParams(options.body);
      const verifier = body.get('code_verifier');
      expectedChallenge = createHash('sha256').update(verifier).digest('base64url');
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
      return { id: 'prn_test_operator' };
    }
  };
  const sessions = createOidcBrowserSession({
    issuer, clientId, redirectUri, authenticator, fetchImpl,
    jwksResolver: () => jwks,
    clock: () => new Date(now),
    secureCookies: true
  });
  return {
    sessions, calls, authenticatorCalls,
    setNonce(value) { nonce = value; },
    setIdToken(value) { idToken = value; },
    getChallenge() { return expectedChallenge; },
    signedIdToken
  };
}

test('uses state, nonce and S256 PKCE, then creates an opaque HttpOnly session cookie', async () => {
  const f = await fixture();
  const authorizationUrl = new URL(await f.sessions.startLogin());
  assert.equal(authorizationUrl.origin, 'https://identity.example.test');
  assert.equal(authorizationUrl.pathname, '/authorize');
  assert.equal(authorizationUrl.searchParams.get('response_type'), 'code');
  assert.equal(authorizationUrl.searchParams.get('client_id'), clientId);
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authorizationUrl.searchParams.get('state'), /^[A-Za-z0-9_-]{40,}$/);
  assert.match(authorizationUrl.searchParams.get('nonce'), /^[A-Za-z0-9_-]{40,}$/);
  f.setNonce(authorizationUrl.searchParams.get('nonce'));
  f.setIdToken(await f.signedIdToken());

  const result = await f.sessions.completeCallback({
    url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state')
  });
  assert.equal(result.redirect, '/');
  assert.equal(result.principalId, 'prn_test_operator');
  assert.match(result.cookie, /^dr_session=[A-Za-z0-9_-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  assert.equal(f.sessions.authorizationHeaderFromCookie('other=x; ' + result.cookie.split(';')[0]), 'Bearer ' + 'a'.repeat(48));
  assert.equal(f.authenticatorCalls.length, 1);
  assert.equal(f.getChallenge(), authorizationUrl.searchParams.get('code_challenge'));
  assert.equal(f.calls[1].options.redirect, 'error');
  assert.equal(f.calls[1].options.method, 'POST');
  assert.equal(f.sessions.endSession(result.cookie.split(';')[0]).includes('Max-Age=0'), true);
  assert.equal(f.sessions.authorizationHeaderFromCookie(result.cookie.split(';')[0]), null);
});

test('rejects callback state replay and unknown state before exchanging a code', async () => {
  const f = await fixture();
  const authorizationUrl = new URL(await f.sessions.startLogin());
  const callback = redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state');
  await assert.rejects(f.sessions.completeCallback({ url: redirectUri + '?code=one-time-code&state=unknown' }), /oidc_state_invalid_or_expired/);
  f.setNonce(authorizationUrl.searchParams.get('nonce'));
  f.setIdToken(await f.signedIdToken());
  await f.sessions.completeCallback({ url: callback });
  await assert.rejects(f.sessions.completeCallback({ url: callback }), /oidc_state_invalid_or_expired/);
});

test('rejects an ID token with a mismatched nonce and does not create a session', async () => {
  const f = await fixture();
  const authorizationUrl = new URL(await f.sessions.startLogin());
  f.setIdToken(await f.signedIdToken('wrong-nonce'));
  await assert.rejects(f.sessions.completeCallback({
    url: redirectUri + '?code=one-time-code&state=' + authorizationUrl.searchParams.get('state')
  }));
  assert.equal(f.sessions.authorizationHeaderFromCookie('dr_session=not-a-valid-session-id'), null);
});

test('rejects callback origin/path substitution and OAuth error callbacks', async () => {
  const f = await fixture();
  const authorizationUrl = new URL(await f.sessions.startLogin());
  const state = authorizationUrl.searchParams.get('state');
  await assert.rejects(f.sessions.completeCallback({ url: 'https://attacker.example/auth/callback?code=x&state=' + state }), /oidc_callback_rejected/);
  await assert.rejects(f.sessions.completeCallback({ url: redirectUri + '?error=access_denied&state=' + state }), /oidc_callback_rejected/);
});

test('refuses insecure endpoints, malformed configuration and non-HTTPS cookies in production defaults', async () => {
  const authenticator = { authenticateAuthorizationHeader: async () => ({ id: 'prn_test' }) };
  assert.throws(() => createOidcBrowserSession({
    issuer: 'http://identity.example.test/', clientId, redirectUri, authenticator
  }), /invalid_oidc_browser_session_configuration/);
  assert.throws(() => createOidcBrowserSession({
    issuer, clientId, redirectUri: 'http://app.example.test/auth/callback', authenticator
  }), /invalid_oidc_browser_session_configuration/);
});
