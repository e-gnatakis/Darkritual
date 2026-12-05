/**
 * DARK RITUAL MODULE
 * Verifies operator-signed agent runtime admission attestations.
 * The signing key stays offline; the service receives only the Ed25519 public key.
 */
import { createPublicKey, verify as verifySignature } from 'node:crypto';

const PROOF_PATTERN = /^v1\.([A-Za-z0-9_-]{1,1800})\.([A-Za-z0-9_-]{80,100})$/;
const CAPABILITY_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const MAX_PROOF_LIFETIME_MS = 5 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 30 * 1000;
const REQUIRED_FIELDS = [
  'version', 'agentId', 'operatorPrincipalId', 'tenantId', 'runtime',
  'capabilities', 'issuedAt', 'expiresAt', 'nonce'
];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function safeHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 512) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      !url.search && !url.hash;
  } catch {
    return false;
  }
}

/**
 * Proof wire format:
 * v1.<base64url(UTF-8 JSON payload)>.<base64url(Ed25519 signature over encoded payload)>
 * Payload binds agentId, operatorPrincipalId, tenantId, capabilities and runtime.
 */
export function createEd25519AgentAdmissionVerifier({ publicKey, clock = () => new Date(), nonceStore } = {}) {
  if (typeof clock !== 'function' || (nonceStore !== undefined && typeof nonceStore.consumeNonce !== 'function')) {
    throw new TypeError('invalid_agent_admission_verifier_configuration');
  }
  let key;
  try {
    key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey);
  } catch {
    throw new TypeError('invalid_agent_admission_verifier_configuration');
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('invalid_agent_admission_verifier_configuration');
  }

  const consumedNonces = new Map();
  return async function verifyAgentAdmission(agent, proofReference) {
    try {
      if (!isRecord(agent) || typeof proofReference !== 'string' ||
          proofReference.length > 2048) return false;
      const match = PROOF_PATTERN.exec(proofReference);
      if (!match) return false;
      const [, encodedPayload, encodedSignature] = match;
      const payloadBytes = Buffer.from(encodedPayload, 'base64url');
      const signature = Buffer.from(encodedSignature, 'base64url');
      if (payloadBytes.toString('base64url') !== encodedPayload ||
          signature.toString('base64url') !== encodedSignature || signature.length !== 64) return false;
      if (!verifySignature(null, Buffer.from(encodedPayload, 'ascii'), key, signature)) return false;

      const payload = JSON.parse(payloadBytes.toString('utf8'));
      if (!isRecord(payload) ||
          Object.keys(payload).length !== REQUIRED_FIELDS.length ||
          REQUIRED_FIELDS.some(field => !Object.hasOwn(payload, field)) ||
          payload.version !== 1 ||
          payload.agentId !== agent.id ||
          payload.operatorPrincipalId !== agent.operatorPrincipalId ||
          payload.tenantId !== (agent.tenantId ?? null) ||
          !Array.isArray(payload.capabilities) ||
          !Array.isArray(agent.capabilities) ||
          payload.capabilities.length !== agent.capabilities.length ||
          payload.capabilities.some(value => typeof value !== 'string' || !CAPABILITY_PATTERN.test(value)) ||
          new Set(payload.capabilities).size !== payload.capabilities.length ||
          [...payload.capabilities].sort().join('\0') !== [...agent.capabilities].sort().join('\0') ||
          !safeHttpsUrl(payload.runtime) ||
          typeof payload.nonce !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(payload.nonce)) {
        return false;
      }

      const issuedAt = Date.parse(payload.issuedAt);
      const expiresAt = Date.parse(payload.expiresAt);
      const now = clock();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
          !Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) ||
          issuedAt > now.getTime() + MAX_FUTURE_SKEW_MS ||
          expiresAt <= now.getTime() ||
          expiresAt <= issuedAt ||
          expiresAt - issuedAt > MAX_PROOF_LIFETIME_MS) return false;
      if (nonceStore) {
        return await nonceStore.consumeNonce(payload.nonce, expiresAt, now.getTime()) === true;
      }
      for (const [nonce, expiry] of consumedNonces) {
        if (expiry <= now.getTime()) consumedNonces.delete(nonce);
      }
      if (consumedNonces.has(payload.nonce) || consumedNonces.size >= 50_000) return false;
      consumedNonces.set(payload.nonce, expiresAt);
      return true;
    } catch {
      return false;
    }
  };
}
