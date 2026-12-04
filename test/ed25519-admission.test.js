// DARK RITUAL TEST MODULE: Ed25519 admission, expiry, ownership binding and one-time challenge consumption.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlEventStore } from '../src/core/event-store.js';
import { AgentEconomyDirectory } from '../src/core/agent-economy.js';
import { createEd25519AdmissionVerifier } from '../src/core/ed25519-admission.js';

const owner = { type: 'principal', id: 'human-owner-1' };
const other = { type: 'principal', id: 'human-owner-2' };

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-admission-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventStore = new JsonlEventStore({ journalPath: join(directory, 'events.jsonl') });
  const admission = createEd25519AdmissionVerifier({ eventStore, ...options });
  const economy = new AgentEconomyDirectory({
    eventStore,
    admissionVerifier: admission.verifyAndConsume
  });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const agent = await economy.registerAgent(owner, {
    name: 'Independent worker',
    description: 'A test agent with a key-bound admission challenge',
    capabilities: ['research']
  });
  return { eventStore, admission, economy, agent, privateKey, publicKeyPem };
}

function signedProof(challenge, privateKey) {
  const signature = sign(null, Buffer.from(challenge.message), privateKey).toString('base64url');
  return JSON.stringify({ challengeId: challenge.challengeId, signature });
}

test('admits a pending agent only after its owner proves Ed25519 key control', async t => {
  const { admission, economy, agent, privateKey, publicKeyPem } = await fixture(t);
  const challenge = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  const proof = signedProof(challenge, privateKey);
  const active = await economy.activateAgent(owner, agent.id, proof);
  assert.equal(active.status, 'active');
  assert.equal((await economy.listAgents()).length, 1);
});

test('rejects a signature from a different key and a challenge for another principal', async t => {
  const { admission, agent, publicKeyPem } = await fixture(t);
  const challenge = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  const attacker = generateKeyPairSync('ed25519');
  const forged = signedProof(challenge, attacker.privateKey);
  assert.equal(await admission.verifyAndConsume(agent, forged), false);
  await assert.rejects(
    admission.issueChallenge({ principalContext: other, agent, publicKeyPem }),
    /pending_owned_agent_required/
  );
});

test('expires challenges and rejects malformed or tampered proofs', async t => {
  let now = new Date('2026-12-04T00:00:00.000Z');
  const { admission, agent, privateKey, publicKeyPem } = await fixture(t, {
    clock: () => new Date(now),
    ttlMs: 1000
  });
  const challenge = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  assert.equal(await admission.verifyAndConsume(agent, '{not-json'), false);
  const valid = signedProof(challenge, privateKey);
  const tampered = JSON.stringify({
    challengeId: challenge.challengeId,
    signature: 'A'.repeat(86)
  });
  assert.equal(await admission.verifyAndConsume(agent, tampered), false);
  now = new Date(now.getTime() + 1000);
  assert.equal(await admission.verifyAndConsume(agent, valid), false);
});


test('a replacement challenge invalidates the earlier outstanding proof', async t => {
  const { admission, agent, privateKey, publicKeyPem } = await fixture(t);
  const first = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  const second = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  assert.equal(await admission.verifyAndConsume(agent, signedProof(first, privateKey)), false);
  assert.equal(await admission.verifyAndConsume(agent, signedProof(second, privateKey)), true);
});

test('rejects private-key PEM instead of persisting credential material', async t => {
  const { admission, agent, privateKey, publicKeyPem } = await fixture(t);
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  await assert.rejects(
    admission.issueChallenge({
      principalContext: owner,
      agent,
      publicKeyPem: privateKeyPem
    }),
    /invalid_admission_public_key/
  );
  const challenge = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  assert.equal(typeof challenge.publicKeyFingerprint, 'string');
});

test('concurrent valid proof replays consume a challenge exactly once', async t => {
  const { admission, agent, privateKey, publicKeyPem } = await fixture(t);
  const challenge = await admission.issueChallenge({
    principalContext: owner,
    agent,
    publicKeyPem
  });
  const proof = signedProof(challenge, privateKey);
  const outcomes = await Promise.allSettled([
    admission.verifyAndConsume(agent, proof),
    admission.verifyAndConsume(agent, proof)
  ]);
  // The local journal rejects lock contention rather than waiting. A competing
  // request may therefore fail closed with event_store_locked; it must never
  // produce a second successful consumption.
  assert.equal(outcomes.filter(result =>
    result.status === 'fulfilled' && result.value === true).length, 1);
  for (const result of outcomes.filter(item => item.status === 'rejected')) {
    assert.equal(result.reason.message, 'event_store_locked');
  }
  assert.equal(await admission.verifyAndConsume(agent, proof), false);
});
