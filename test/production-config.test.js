import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  decodeProductionEncryptionKey,
  readProductionWebConfig
} from '../src/web/production-config.js';

function validEnv() {
  return {
    DATABASE_URL: 'postgresql://darkritual:secret@db.example.test:5432/darkritual?sslmode=verify-full',
    DARK_RITUAL_OIDC_ISSUER: 'https://identity.example.test/',
    DARK_RITUAL_OIDC_AUDIENCE: 'dark-ritual-api',
    DARK_RITUAL_OIDC_JWKS_URI: 'https://identity.example.test/.well-known/jwks.json',
    DARK_RITUAL_OIDC_CLIENT_ID: 'dark-ritual-web',
    DARK_RITUAL_OIDC_REDIRECT_URI: 'https://app.example.test/auth/callback',
    DARK_RITUAL_SESSION_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
    DARK_RITUAL_EVENT_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
    PORT: '4173'
  };
}

test('production config accepts complete secure settings without returning decoded secrets', () => {
  const env = validEnv();
  const config = readProductionWebConfig(env);
  assert.equal(config.port, 4173);
  assert.equal(config.browserOrigin, 'https://app.example.test');
  assert.equal(config.sessionEncryptionKeyBase64Url, env.DARK_RITUAL_SESSION_ENCRYPTION_KEY);
  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.hasOwn(config, 'sessionEncryptionKey'), false);
});

test('production config rejects every missing required setting', () => {
  for (const name of [
    'DATABASE_URL',
    'DARK_RITUAL_OIDC_ISSUER',
    'DARK_RITUAL_OIDC_AUDIENCE',
    'DARK_RITUAL_OIDC_JWKS_URI',
    'DARK_RITUAL_OIDC_CLIENT_ID',
    'DARK_RITUAL_OIDC_REDIRECT_URI',
    'DARK_RITUAL_SESSION_ENCRYPTION_KEY',
    'DARK_RITUAL_EVENT_ENCRYPTION_KEY'
  ]) {
    const env = validEnv();
    delete env[name];
    assert.throws(() => readProductionWebConfig(env), new RegExp(name));
  }
});

test('production config rejects non-TLS or credential-free database URLs', () => {
  for (const databaseUrl of [
    'postgresql://user:pass@db.example.test:5432/app',
    'postgresql://user:pass@db.example.test:5432/app?sslmode=disable',
    'postgresql://user:pass@db.example.test:5432/app?sslmode=require',
    'postgresql://user:pass@db.example.test:5432/app?sslmode=verify-ca',
    'postgresql://user:pass@db.example.test:5432/app?sslmode=require&sslmode=disable',
    'https://user:pass@db.example.test/app',
    'postgresql://db.example.test:5432/app?sslmode=require'
  ]) {
    const env = validEnv();
    env.DATABASE_URL = databaseUrl;
    assert.throws(() => readProductionWebConfig(env), /invalid_production_database_url/);
  }
});

test('production config rejects insecure OIDC endpoints and malformed browser callback', () => {
  for (const [name, value, code] of [
    ['DARK_RITUAL_OIDC_ISSUER', 'http://identity.example.test/', /invalid_production_oidc_issuer/],
    ['DARK_RITUAL_OIDC_ISSUER', 'https://identity.example.test/?tenant=attacker', /invalid_production_oidc_issuer/],
    ['DARK_RITUAL_OIDC_JWKS_URI', 'http://identity.example.test/keys', /invalid_production_oidc_jwks_uri/],
    ['DARK_RITUAL_OIDC_REDIRECT_URI', 'http://app.example.test/callback', /invalid_production_oidc_redirect_uri/],
    ['DARK_RITUAL_OIDC_REDIRECT_URI', 'https://app.example.test/callback?next=/admin', /invalid_production_oidc_redirect_uri/]
  ]) {
    const env = validEnv();
    env[name] = value;
    assert.throws(() => readProductionWebConfig(env), code);
  }
});

test('production config requires distinct canonical 32-byte encryption keys', () => {
  const env = validEnv();
  env.DARK_RITUAL_EVENT_ENCRYPTION_KEY = env.DARK_RITUAL_SESSION_ENCRYPTION_KEY;
  assert.throws(() => readProductionWebConfig(env), /production_encryption_keys_must_be_distinct/);
  env.DARK_RITUAL_EVENT_ENCRYPTION_KEY = 'not-a-key';
  assert.throws(() => readProductionWebConfig(env), /invalid_production_encryption_key:event/);
});

test('encryption key decoder accepts exactly 32 bytes and rejects malformed encodings', () => {
  const source = randomBytes(32);
  const encoded = source.toString('base64url');
  const decoded = decodeProductionEncryptionKey(encoded, 'test');
  assert.deepEqual(decoded, source);
  decoded.fill(0);
  for (const invalid of ['', 'a'.repeat(43), Buffer.alloc(31).toString('base64url'), encoded + '=']) {
    assert.throws(() => decodeProductionEncryptionKey(invalid, 'test'), /invalid_production_encryption_key/);
  }
});

test('production config rejects invalid port values', () => {
  for (const port of ['0', '65536', '1.5', 'not-a-port']) {
    const env = validEnv();
    env.PORT = port;
    assert.throws(() => readProductionWebConfig(env), /invalid_production_port/);
  }
});
