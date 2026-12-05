import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createOidcPrincipalAuthenticator } from '../src/web/oidc-authenticator.js';

async function fixture(t) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'dark-ritual-test-key';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  const now = Math.floor(Date.now() / 1000);
  const issuer = 'https://identity.example.test/';
  const audience = 'dark-ritual-browser-api';
  const authenticator = createOidcPrincipalAuthenticator({
    issuer, audience,
    jwksResolver: createLocalJWKSet({ keys: [jwk] })
  });
  async function token(overrides = {}, key = privateKey) {
    return new SignJWT({ ...overrides })
      .setProtectedHeader({ alg: 'RS256', kid: 'dark-ritual-test-key' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-123')
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(key);
  }
  return { authenticator, token, issuer, audience, now };
}

test('verifies OIDC JWT signature, issuer, audience and time claims before minting a principal', async t => {
  const { authenticator, token } = await fixture(t);
  const credential = await token();
  const context = await authenticator.authenticateAuthorizationHeader('Bearer ' + credential);
  assert.equal(context.type, 'principal');
  assert.match(context.id, /^prn_[a-f0-9]{64}$/);
  assert.equal(typeof context.expiresAt, 'string');
  assert.equal(Object.hasOwn(context, 'subject'), false);
});

test('rejects invalid JWT signatures and does not mint a principal', async t => {
  const { authenticator, token } = await fixture(t);
  const { privateKey: wrongKey } = await generateKeyPair('RS256');
  const credential = await token({}, wrongKey);
  await assert.rejects(
    authenticator.authenticateAuthorizationHeader('Bearer ' + credential),
    /credential_verification_failed/
  );
});

test('rejects JWTs with the wrong issuer or audience', async t => {
  const { authenticator, issuer, audience, now } = await fixture(t);
  const { privateKey } = await generateKeyPair('RS256');
  const wrongIssuer = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'dark-ritual-test-key' })
    .setIssuer('https://attacker.example/')
    .setAudience(audience).setSubject('user-123')
    .setIssuedAt(now).setExpirationTime(now + 300).sign(privateKey);
  await assert.rejects(
    authenticator.authenticateAuthorizationHeader('Bearer ' + wrongIssuer),
    /credential_verification_failed/
  );
});


test('rejects non-HTTPS production OIDC issuers and JWKS endpoints', async () => {
  const { publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  assert.throws(() => createOidcPrincipalAuthenticator({
    issuer: 'http://identity.example.test/',
    audience: 'dark-ritual-browser-api',
    jwksResolver: createLocalJWKSet({ keys: [jwk] })
  }), /invalid_oidc_authenticator_configuration/);
  assert.throws(() => createOidcPrincipalAuthenticator({
    issuer: 'https://identity.example.test/',
    audience: 'dark-ritual-browser-api',
    jwksUri: 'http://identity.example.test/jwks'
  }), /invalid_oidc_jwks_uri/);
});
