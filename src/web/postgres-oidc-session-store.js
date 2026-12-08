/**
 * DARK RITUAL MODULE
 * PostgreSQL-backed OIDC transient/session storage. Sensitive records are
 * encrypted with AES-256-GCM before leaving the process; lookup keys are
 * SHA-256 digests of the opaque browser tokens.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const TABLE = 'dark_ritual_oidc_sessions';

function validExpiry(value) {
  return Number.isSafeInteger(value) && value > Date.now();
}

function createKeyLifecycle(key) {
  let disposed = false;
  let active = 0;
  let resolveDrained;
  let disposal;

  function run(operation) {
    if (disposed) return Promise.reject(new Error('postgres_oidc_session_store_disposed'));
    active += 1;
    return Promise.resolve().then(operation).finally(() => {
      active -= 1;
      if (disposed && active === 0) resolveDrained?.();
    });
  }

  function dispose() {
    if (!disposal) {
      disposed = true;
      disposal = (async () => {
        if (active > 0) {
          await new Promise(resolve => { resolveDrained = resolve; });
        }
        key.fill(0);
      })();
    }
    return disposal;
  }

  return Object.freeze({ run, dispose });
}

function validateRecord(kind, record, { requireFuture = true } = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      !Number.isSafeInteger(record.expiresAt) || (requireFuture && !validExpiry(record.expiresAt))) {
    throw new TypeError(kind === 'pending' ? 'invalid_oidc_pending_record' : 'invalid_oidc_session_record');
  }
  if (kind === 'pending') {
    if (typeof record.nonce !== 'string' || !record.nonce ||
        typeof record.verifier !== 'string' || !record.verifier ||
        typeof record.browserBinding !== 'string' || !record.browserBinding) {
      throw new TypeError('invalid_oidc_pending_record');
    }
  } else if (typeof record.accessToken !== 'string' || record.accessToken.length < 16 ||
      typeof record.principalId !== 'string' || !record.principalId) {
    throw new TypeError('invalid_oidc_session_record');
  }
}

function lookupHash(kind, token) {
  if (typeof token !== 'string' || token.length < 1 || token.length > 256) {
    throw new TypeError('invalid_oidc_store_key');
  }
  return createHash('sha256').update(kind + '\0' + token, 'utf8').digest();
}

function encryptRecord(kind, record, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('dark-ritual:oidc:' + kind + ':v1', 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}

function decryptRecord(kind, envelope, key) {
  try {
    if (typeof envelope !== 'string') throw new Error('invalid_envelope');
    const [version, ivText, tagText, ciphertextText, extra] = envelope.split('.');
    if (version !== 'v1' || !ivText || !tagText || !ciphertextText || extra !== undefined) throw new Error('invalid_envelope');
    const iv = Buffer.from(ivText, 'base64url');
    const tag = Buffer.from(tagText, 'base64url');
    const ciphertext = Buffer.from(ciphertextText, 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length < 1) throw new Error('invalid_envelope');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from('dark-ritual:oidc:' + kind + ':v1', 'utf8'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const record = JSON.parse(plaintext);
    validateRecord(kind, record, { requireFuture: false });
    return record;
  } catch {
    throw new Error('oidc_session_record_decryption_failed');
  }
}

/**
 * query must be a node-postgres-compatible async query(text, values) function.
 * Run migrations/002_oidc_browser_sessions.sql before using this adapter.
 * encryptionKey must be a dedicated 32-byte secret, not a database password.
 */
export function createPostgresOidcSessionStore({ query, encryptionKey } = {}) {
  if (typeof query !== 'function' || !Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
    throw new TypeError('invalid_postgres_oidc_session_store_configuration');
  }
  const key = Buffer.from(encryptionKey);
  const lifecycle = createKeyLifecycle(key);

  async function put(kind, token, record) {
    validateRecord(kind, record);
    const digest = lookupHash(kind, token);
    const encrypted = encryptRecord(kind, record, key);
    await query(
      `INSERT INTO ${TABLE} (token_hash, kind, encrypted_payload, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_hash) DO UPDATE
       SET kind = EXCLUDED.kind, encrypted_payload = EXCLUDED.encrypted_payload, expires_at = EXCLUDED.expires_at`,
      [digest, kind, encrypted, new Date(record.expiresAt)]
    );
  }

  const operations = {
    putPending(token, record) {
      return put('pending', token, record);
    },
    async getPending(token, now = Date.now()) {
      if (!Number.isSafeInteger(now)) throw new TypeError('invalid_oidc_store_clock');
      const result = await query(
        `SELECT encrypted_payload FROM ${TABLE}
         WHERE token_hash = $1 AND kind = 'pending' AND expires_at > $2
         LIMIT 1`,
        [lookupHash('pending', token), new Date(now)]
      );
      const row = result?.rows?.[0];
      if (!row) return null;
      const record = decryptRecord('pending', row.encrypted_payload, key);
      return record.expiresAt > now ? record : null;
    },
    async countPending(now = Date.now()) {
      if (!Number.isSafeInteger(now)) throw new TypeError('invalid_oidc_store_clock');
      const result = await query(
        `SELECT COUNT(*)::int AS count FROM ${TABLE} WHERE kind = 'pending' AND expires_at > $1`,
        [new Date(now)]
      );
      const count = Number(result?.rows?.[0]?.count ?? 0);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid_oidc_store_count');
      return count;
    },
    async countSessions(now = Date.now()) {
      if (!Number.isSafeInteger(now)) throw new TypeError('invalid_oidc_store_clock');
      const result = await query(
        `SELECT COUNT(*)::int AS count FROM ${TABLE} WHERE kind = 'session' AND expires_at > $1`,
        [new Date(now)]
      );
      const count = Number(result?.rows?.[0]?.count ?? 0);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid_oidc_store_count');
      return count;
    },
    async consumePending(token, now = Date.now()) {
      if (!Number.isSafeInteger(now)) throw new TypeError('invalid_oidc_store_clock');
      const result = await query(
        `DELETE FROM ${TABLE}
         WHERE token_hash = $1 AND kind = 'pending' AND expires_at > $2
         RETURNING encrypted_payload`,
        [lookupHash('pending', token), new Date(now)]
      );
      const row = result?.rows?.[0];
      return row ? decryptRecord('pending', row.encrypted_payload, key) : null;
    },
    putSession(token, record) {
      return put('session', token, record);
    },
    async getSession(token, now = Date.now()) {
      if (!Number.isSafeInteger(now)) throw new TypeError('invalid_oidc_store_clock');
      const result = await query(
        `SELECT encrypted_payload FROM ${TABLE}
         WHERE token_hash = $1 AND kind = 'session' AND expires_at > $2
         LIMIT 1`,
        [lookupHash('session', token), new Date(now)]
      );
      const row = result?.rows?.[0];
      if (!row) return null;
      const record = decryptRecord('session', row.encrypted_payload, key);
      return record.expiresAt > now ? record : null;
    },
    async deleteSession(token) {
      await query(
        `DELETE FROM ${TABLE} WHERE token_hash = $1 AND kind = 'session'`,
        [lookupHash('session', token)]
      );
    },
    async consumeNonce(nonce, expiresAt, now = Date.now()) {
      if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) ||
          !Number.isSafeInteger(expiresAt) || !Number.isSafeInteger(now) || expiresAt <= now) {
        throw new TypeError('invalid_admission_nonce_record');
      }
      const digest = createHash('sha256').update('dark-ritual:agent-admission:v1\0' + nonce, 'utf8').digest();
      const result = await query(
        `INSERT INTO dark_ritual_admission_nonces (nonce_hash, expires_at)
         VALUES ($1, $2)
         ON CONFLICT (nonce_hash) DO UPDATE
         SET expires_at = EXCLUDED.expires_at
         WHERE dark_ritual_admission_nonces.expires_at <= $3
         RETURNING nonce_hash`,
        [digest, new Date(expiresAt), new Date(now)]
      );
      return result?.rows?.length === 1;
    },
    async pruneExpired(now = Date.now()) {
      if (!Number.isSafeInteger(now)) throw new TypeError('invalid_oidc_store_clock');
      await query(`DELETE FROM ${TABLE} WHERE expires_at <= $1`, [new Date(now)]);
      await query('DELETE FROM dark_ritual_admission_nonces WHERE expires_at <= $1', [new Date(now)]);
    }
  };
  return Object.freeze({
    ...Object.fromEntries(Object.entries(operations).map(([name, operation]) => [
      name, (...args) => lifecycle.run(() => operation(...args))
    ])),
    dispose: lifecycle.dispose
  });
}
