/**
 * DARK RITUAL MODULE
 * Strict environment parsing for the production web host.
 *
 * This module performs validation only: it never opens sockets, reads files,
 * logs secret material, or silently supplies development defaults.
 */

const REQUIRED = Object.freeze([
  'DATABASE_URL',
  'DARK_RITUAL_OIDC_ISSUER',
  'DARK_RITUAL_OIDC_AUDIENCE',
  'DARK_RITUAL_OIDC_JWKS_URI',
  'DARK_RITUAL_OIDC_CLIENT_ID',
  'DARK_RITUAL_OIDC_REDIRECT_URI',
  'DARK_RITUAL_SESSION_ENCRYPTION_KEY',
  'DARK_RITUAL_EVENT_ENCRYPTION_KEY'
]);

function requiredString(env, name) {
  const value = env[name];
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new Error('production_configuration_missing_or_invalid:' + name);
  }
  return value;
}

function httpsUrl(value, errorCode, { allowPath = true } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(errorCode);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      (!allowPath && (url.pathname !== '/' || url.search))) {
    throw new Error(errorCode);
  }
  return url;
}

/**
 * Decode a canonical base64url-encoded AES-256 key.
 * The caller owns the returned Buffer and must not log or persist it.
 */
export function decodeProductionEncryptionKey(value, name) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error('invalid_production_encryption_key:' + name);
  }
  const key = Buffer.from(value, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== value) {
    key.fill(0);
    throw new Error('invalid_production_encryption_key:' + name);
  }
  return key;
}

/**
 * Validate all mandatory settings before a production process creates
 * resources. The returned object contains encoded secrets, not mutable keys.
 */
export function readProductionWebConfig(env = process.env) {
  if (!env || typeof env !== 'object') throw new TypeError('invalid_production_environment');
  for (const name of REQUIRED) requiredString(env, name);

  let databaseUrl;
  try {
    databaseUrl = new URL(env.DATABASE_URL);
  } catch {
    throw new Error('invalid_production_database_url');
  }
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol) ||
      !databaseUrl.hostname || databaseUrl.pathname.length < 2 || databaseUrl.username.length === 0 ||
      databaseUrl.password.length === 0 || databaseUrl.hash ||
      databaseUrl.searchParams.getAll('sslmode').length !== 1 ||
      !['require', 'verify-ca', 'verify-full'].includes(databaseUrl.searchParams.get('sslmode'))) {
    throw new Error('invalid_production_database_url');
  }

  const issuer = env.DARK_RITUAL_OIDC_ISSUER;
  const issuerUrl = httpsUrl(issuer, 'invalid_production_oidc_issuer', { allowPath: true });
  if (issuerUrl.search) throw new Error('invalid_production_oidc_issuer');
  const jwksUri = env.DARK_RITUAL_OIDC_JWKS_URI;
  httpsUrl(jwksUri, 'invalid_production_oidc_jwks_uri', { allowPath: true });
  const redirect = httpsUrl(env.DARK_RITUAL_OIDC_REDIRECT_URI, 'invalid_production_oidc_redirect_uri');
  if (redirect.search || redirect.hash) throw new Error('invalid_production_oidc_redirect_uri');
  if (env.DARK_RITUAL_OIDC_AUDIENCE.length > 255 ||
      env.DARK_RITUAL_OIDC_CLIENT_ID.length > 255 ||
      !/^[A-Za-z0-9._~-]{1,255}$/.test(env.DARK_RITUAL_OIDC_CLIENT_ID)) {
    throw new Error('invalid_production_oidc_client_configuration');
  }

  decodeProductionEncryptionKey(env.DARK_RITUAL_SESSION_ENCRYPTION_KEY, 'session').fill(0);
  decodeProductionEncryptionKey(env.DARK_RITUAL_EVENT_ENCRYPTION_KEY, 'event').fill(0);
  if (env.DARK_RITUAL_SESSION_ENCRYPTION_KEY === env.DARK_RITUAL_EVENT_ENCRYPTION_KEY) {
    throw new Error('production_encryption_keys_must_be_distinct');
  }

  const port = env.PORT === undefined ? 4173 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('invalid_production_port');
  }

  return Object.freeze({
    databaseUrl: env.DATABASE_URL,
    issuer,
    audience: env.DARK_RITUAL_OIDC_AUDIENCE,
    jwksUri,
    clientId: env.DARK_RITUAL_OIDC_CLIENT_ID,
    redirectUri: env.DARK_RITUAL_OIDC_REDIRECT_URI,
    sessionEncryptionKeyBase64Url: env.DARK_RITUAL_SESSION_ENCRYPTION_KEY,
    eventEncryptionKeyBase64Url: env.DARK_RITUAL_EVENT_ENCRYPTION_KEY,
    port,
    browserOrigin: redirect.origin
  });
}
