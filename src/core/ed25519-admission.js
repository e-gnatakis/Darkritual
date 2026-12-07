/** DARK RITUAL MODULE
 * Ed25519 proof-of-control challenges for quarantined agents.
 *
 * This proves possession of a registered public key for one agent/principal
 * binding. It does not authenticate the transport principal, establish legal
 * identity, prove agent quality, or replace Ritual identity/TEE attestation.
 */
import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  verify as verifySignature
} from 'node:crypto';

const DOMAIN = 'DARK-RITUAL-AGENT-ADMISSION-V1';
const MAX_TTL_MS = 10 * 60 * 1000;
const STREAM_PREFIX = 'admission:';
const ACTOR_TYPE = 'principal';

function requirePrincipal(value) {
  if (!value || value.type !== ACTOR_TYPE ||
      typeof value.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,127}$/.test(value.id)) {
    throw new Error('authenticated_principal_required');
  }
  return { type: ACTOR_TYPE, id: value.id };
}

function requireAgent(agent, principal) {
  if (!agent || typeof agent.id !== 'string' || !/^dra_[0-9a-f-]{36}$/i.test(agent.id) ||
      agent.operatorPrincipalId !== principal.id || agent.status !== 'pending') {
    throw new Error('pending_owned_agent_required');
  }
}

function publicKeyDetails(pem) {
  if (typeof pem !== 'string' || pem.length > 4096 || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(pem)) {
    throw new Error('invalid_admission_public_key');
  }
  let key;
  try {
    key = createPublicKey(pem);
  } catch {
    throw new Error('invalid_admission_public_key');
  }
  if (key.asymmetricKeyType !== 'ed25519' || key.type !== 'public') {
    throw new Error('ed25519_public_key_required');
  }
  const der = key.export({ type: 'spki', format: 'der' });
  return {
    key,
    fingerprint: createHash('sha256').update(der).digest('hex')
  };
}

function challengeMessage(challenge) {
  // A fixed field order and domain prefix prevent cross-protocol signature reuse.
  return [
    DOMAIN,
    challenge.challengeId,
    challenge.agentId,
    challenge.principalId,
    challenge.nonce,
    challenge.expiresAt,
    challenge.publicKeyFingerprint
  ].join('\n');
}

function parseProof(proofReference) {
  if (typeof proofReference !== 'string' || proofReference.length > 4096) return null;
  try {
    const value = JSON.parse(proofReference);
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).length !== 2 ||
        typeof value.challengeId !== 'string' ||
        !/^[0-9a-f-]{36}$/i.test(value.challengeId) ||
        typeof value.signature !== 'string' ||
        !/^[A-Za-z0-9_-]{86}$/.test(value.signature)) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Create a durable, one-time Ed25519 admission verifier.
 *
 * The caller must obtain the agent record from the authoritative directory and
 * principalContext from an authenticated transport before issuing a challenge.
 * The event store persists public challenge metadata and consumption events;
 * private keys are never accepted or stored.
 */
export function createEd25519AdmissionVerifier({
  eventStore,
  clock = () => new Date(),
  ttlMs = 5 * 60 * 1000
} = {}) {
  if (!eventStore || typeof eventStore.read !== 'function' ||
      typeof eventStore.transact !== 'function') {
    throw new TypeError('transactional_event_store_required');
  }
  if (typeof clock !== 'function' || !Number.isSafeInteger(ttlMs) ||
      ttlMs < 1000 || ttlMs > MAX_TTL_MS) {
    throw new TypeError('invalid_admission_configuration');
  }

  async function issueChallenge({ principalContext, agent, publicKeyPem } = {}) {
    const principal = requirePrincipal(principalContext);
    requireAgent(agent, principal);
    const { key, fingerprint } = publicKeyDetails(publicKeyPem);
    // Persist only canonical SubjectPublicKeyInfo PEM, never caller-supplied key text.
    const canonicalPublicKeyPem = key.export({ type: 'spki', format: 'pem' });
    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new Error('invalid_admission_clock');
    }
    const challenge = {
      challengeId: randomUUID(),
      agentId: agent.id,
      principalId: principal.id,
      nonce: randomBytes(32).toString('base64url'),
      expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
      publicKeyFingerprint: fingerprint,
      publicKeyPem: canonicalPublicKeyPem
    };
    const streamId = STREAM_PREFIX + agent.id;
    const recorded = await eventStore.transact({
      streamId,
      type: 'agent.admission_challenge_issued',
      actor: principal,
      decide: events => {
        const usedIds = new Set(events
          .filter(event => event.type === 'agent.admission_challenge_issued')
          .map(event => event.payload.challenge.challengeId));
        if (usedIds.has(challenge.challengeId)) {
          return { append: false, value: null };
        }
        return {
          append: true,
          payload: { challenge },
          value: true
        };
      }
    });
    if (recorded !== true) throw new Error('admission_challenge_not_recorded');
    return {
      challengeId: challenge.challengeId,
      agentId: challenge.agentId,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt,
      publicKeyFingerprint: challenge.publicKeyFingerprint,
      message: challengeMessage(challenge)
    };
  }

  async function verifyAndConsume(agent, proofReference) {
    const proof = parseProof(proofReference);
    if (!proof || !agent || typeof agent.id !== 'string' ||
        typeof agent.operatorPrincipalId !== 'string') return false;
    const streamId = STREAM_PREFIX + agent.id;
    const events = await eventStore.read({ streamId });
    // Only the most recently issued challenge remains valid. Reissuing a
    // challenge automatically invalidates every earlier outstanding nonce.
    const latestIssued = events.filter(event =>
      event.type === 'agent.admission_challenge_issued').at(-1);
    if (!latestIssued ||
        latestIssued.payload?.challenge?.challengeId !== proof.challengeId) return false;
    const challenge = latestIssued.payload.challenge;
    if (challenge.agentId !== agent.id ||
        challenge.principalId !== agent.operatorPrincipalId) return false;
    if (events.some(event =>
      event.type === 'agent.admission_challenge_consumed' &&
      event.payload?.challengeId === proof.challengeId)) return false;

    const now = clock();
    const expiry = Date.parse(challenge.expiresAt);
    if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
        !Number.isFinite(expiry) || now.getTime() >= expiry) return false;

    const { key, fingerprint } = publicKeyDetailsFromStored(challenge);
    if (!key || fingerprint !== challenge.publicKeyFingerprint) return false;
    const signature = Buffer.from(proof.signature, 'base64url');
    if (signature.length !== 64 ||
        !verifySignature(null, Buffer.from(challengeMessage(challenge)), key, signature)) {
      return false;
    }

    // Consume the nonce under the event-store lock. Concurrent valid replays
    // race here; exactly one can append the consumed event and return true.
    return eventStore.transact({
      streamId,
      type: 'agent.admission_challenge_consumed',
      actor: { type: ACTOR_TYPE, id: agent.operatorPrincipalId },
      decide: current => {
        const stillIssued = current.some(event =>
          event.type === 'agent.admission_challenge_issued' &&
          event.payload?.challenge?.challengeId === proof.challengeId);
        const alreadyConsumed = current.some(event =>
          event.type === 'agent.admission_challenge_consumed' &&
          event.payload?.challengeId === proof.challengeId);
        const currentTime = clock();
        if (!stillIssued || alreadyConsumed || !(currentTime instanceof Date) ||
            !Number.isFinite(currentTime.getTime()) || currentTime.getTime() >= expiry) {
          return { append: false, value: false };
        }
        return {
          append: true,
          payload: { challengeId: proof.challengeId },
          value: true
        };
      }
    });
  }

  return Object.freeze({ issueChallenge, verifyAndConsume });
}

function publicKeyDetailsFromStored(challenge) {
  // An Ed25519 public key is public verification material, not a credential.
  // Persisting it binds the one-time challenge to the exact key being proved.
  try {
    return publicKeyDetails(challenge.publicKeyPem);
  } catch {
    return { key: null, fingerprint: null };
  }
}
