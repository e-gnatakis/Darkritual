/**
 * DARK RITUAL MODULE
 * OIDC/JWT credential verification using a pinned issuer, audience and remote
 * JWKS endpoint. Only asymmetric RS256/ES256 signatures are accepted.
 */
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createPrincipalContextAuthenticator } from '../core/principal-context.js';

const MAX_JWKS_URL_LENGTH = 2048;

export function createOidcPrincipalAuthenticator({
  issuer,
  audience,
  jwksUri,
  jwksResolver,
  clock = () => new Date(),
  maxTokenLifetimeSeconds = 3600
} = {}) {
  if (typeof issuer !== 'string' || issuer.length < 8 || issuer.length > 512 ||
      typeof audience !== 'string' || audience.length < 1 || audience.length > 255 ||
      typeof clock !== 'function') {
    throw new TypeError('invalid_oidc_authenticator_configuration');
  }
  let issuerUrl;
  try {
    issuerUrl = new URL(issuer);
  } catch {
    throw new TypeError('invalid_oidc_authenticator_configuration');
  }
  if (issuerUrl.protocol !== 'https:' || issuerUrl.username || issuerUrl.password ||
      issuerUrl.search || issuerUrl.hash) {
    throw new TypeError('invalid_oidc_authenticator_configuration');
  }

  let trustedJwks;
  if (jwksResolver !== undefined) {
    // Injection is intended for deterministic tests and controlled host adapters.
    if (typeof jwksResolver !== 'function') throw new TypeError('invalid_oidc_jwks_resolver');
    trustedJwks = jwksResolver;
  } else {
    if (typeof jwksUri !== 'string' || jwksUri.length > MAX_JWKS_URL_LENGTH) {
      throw new TypeError('invalid_oidc_jwks_uri');
    }
    let url;
    try {
      url = new URL(jwksUri);
    } catch {
      throw new TypeError('invalid_oidc_jwks_uri');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
      throw new TypeError('invalid_oidc_jwks_uri');
    }
    trustedJwks = createRemoteJWKSet(url, {
      timeoutDuration: 5000,
      cooldownDuration: 30000,
      cacheMaxAge: 300000
    });
  }

  return createPrincipalContextAuthenticator({
    expectedIssuer: issuer,
    expectedAudience: audience,
    clock,
    maxTokenLifetimeSeconds,
    verifyCredential: async (token, { signal } = {}) => {
      if (signal?.aborted) throw new Error('mcp_request_aborted');
      const verified = await jwtVerify(token, trustedJwks, {
        issuer,
        audience,
        algorithms: ['RS256', 'ES256'],
        clockTolerance: 60
      });
      if (signal?.aborted) throw new Error('mcp_request_aborted');
      return verified.payload;
    }
  });
}
