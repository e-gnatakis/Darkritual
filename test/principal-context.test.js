// DARK RITUAL TEST MODULE: Verified principal claims, opaque contexts and expiry.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPrincipalContextAuthenticator,
  assertAuthenticatedPrincipalContext,
  isAuthenticatedPrincipalContext
} from '../src/core/principal-context.js';

const now = new Date('2026-12-04T15:00:00.000Z');
const claims = () => ({
  iss: 'https://identity.example.test',
  sub: 'account-123',
  aud: ['dark-ritual-api'],
  iat: Math.floor(now.getTime() / 1000),
  exp: Math.floor(now.getTime() / 1000) + 600
});
const authenticator = (verifyCredential = async () => claims(), clock = () => new Date(now)) =>
  createPrincipalContextAuthenticator({
    verifyCredential,
    expectedIssuer: 'https://identity.example.test',
    expectedAudience: 'dark-ritual-api',
    clock
  });

test('mints opaque principal context only from verified bearer claims', async () => {
  let receivedToken;
  const auth = authenticator(async token => {
    receivedToken = token;
    return claims();
  });
  const context = await auth.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.signature');
  assert.equal(receivedToken, 'abcdefghijklmnop.signature');
  assert.equal(context.type, 'principal');
  assert.match(context.id, /^prn_[a-f0-9]{64}$/);
  assert.equal(isAuthenticatedPrincipalContext(context), true);
  assert.equal(assertAuthenticatedPrincipalContext(context, { clock: () => new Date(now) }), context);
  assert.equal(Object.isFrozen(context), true);
});

test('rejects body-shaped, missing and malformed bearer credentials', async () => {
  const auth = authenticator();
  await assert.rejects(auth.authenticateAuthorizationHeader(undefined), /bearer_credential_required/);
  await assert.rejects(auth.authenticateAuthorizationHeader('Basic abcdefghijklmnop'), /invalid_bearer_authorization/);
  await assert.rejects(auth.authenticateAuthorizationHeader('Bearer short'), /invalid_bearer_authorization/);
  await assert.rejects(auth.authenticateAuthorizationHeader('Bearer ' + 'x'.repeat(5000)), /invalid_bearer_authorization/);
});


test('aborts pending credential verification promptly and forwards the signal to the provider', async () => {
  let verificationStarted;
  let releaseVerification;
  let providerSignal;
  const started = new Promise(resolve => { verificationStarted = resolve; });
  const gate = new Promise(resolve => { releaseVerification = resolve; });
  const auth = authenticator(async (_token, { signal }) => {
    providerSignal = signal;
    verificationStarted();
    await gate;
    return claims();
  });
  const controller = new AbortController();
  const pending = auth.authenticateAuthorizationHeader(
    'Bearer abcdefghijklmnop.signature',
    { signal: controller.signal }
  );
  await started;
  controller.abort();
  await assert.rejects(pending, /mcp_request_aborted/);
  assert.equal(providerSignal, controller.signal);
  releaseVerification();
  await new Promise(resolve => setImmediate(resolve));
});


test('rejects bad issuer, audience, expiry, future issue time and excessive lifetime', async () => {
  const cases = [
    { ...claims(), iss: 'https://attacker.example' },
    { ...claims(), aud: 'other-api' },
    { ...claims(), exp: Math.floor(now.getTime() / 1000) },
    { ...claims(), iat: Math.floor(now.getTime() / 1000) + 120 },
    { ...claims(), exp: Math.floor(now.getTime() / 1000) + 7200 }
  ];
  for (const invalid of cases) {
    const auth = authenticator(async () => invalid);
    await assert.rejects(
      auth.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.signature'),
      /credential_claims_rejected/
    );
  }
});

test('fails closed when verifier rejects or returns accessor-backed claims', async () => {
  const rejected = authenticator(async () => { throw new Error('bad signature'); });
  await assert.rejects(
    rejected.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.signature'),
    /credential_verification_failed/
  );
  const hostile = {};
  Object.defineProperty(hostile, 'iss', { enumerable: true, get() { throw new Error('getter executed'); } });
  const auth = authenticator(async () => hostile);
  await assert.rejects(
    auth.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.signature'),
    /invalid_verified_credential_claims/
  );
});

test('rejects reconstructed contexts and expires previously minted contexts', async () => {
  let current = new Date(now);
  const auth = authenticator(async () => claims(), () => new Date(current));
  const context = await auth.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.signature');
  assert.throws(
    () => assertAuthenticatedPrincipalContext({ ...context }),
    /authenticated_principal_context_required/
  );
  current = new Date(Date.parse(context.expiresAt));
  assert.throws(
    () => assertAuthenticatedPrincipalContext(context, { clock: () => new Date(current) }),
    /principal_context_expired/
  );
});

test('derives stable principal IDs from issuer and subject without exposing subject', async () => {
  const auth = authenticator();
  const first = await auth.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.signature');
  const second = await auth.authenticateAuthorizationHeader('Bearer abcdefghijklmnop.other');
  assert.equal(first.id, second.id);
  assert.equal(JSON.stringify(first).includes('account-123'), false);
});
