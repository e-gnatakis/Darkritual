import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, chmod, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createEd25519AgentAdmissionProof, createEd25519AgentAdmissionVerifier } from '../src/core/agent-admission-proof.js';

const now = new Date('2026-12-05T12:00:00.000Z');
const agent = {
  id: 'dra_12345678-1234-1234-1234-123456789abc',
  operatorPrincipalId: 'prn_verified_operator',
  tenantId: 'ten_0123456789abcdef0123456789abcdef',
  capabilities: ['research', 'engineering']
};

function proofFor(privateKey, overrides = {}) {
  const payload = {
    version: 1,
    agentId: agent.id,
    operatorPrincipalId: agent.operatorPrincipalId,
    tenantId: agent.tenantId,
    runtime: 'https://agent.example.test/.well-known/dark-ritual',
    capabilities: ['engineering', 'research'],
    issuedAt: '2026-12-05T11:59:00.000Z',
    expiresAt: '2026-12-05T12:04:00.000Z',
    nonce: 'admission-unique-2026-12-05-0001',
    ...overrides
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(null, Buffer.from(encoded), privateKey).toString('base64url');
  return `v1.${encoded}.${signature}`;
}

test('admits only a signed, unexpired proof bound to the exact agent, operator and tenant', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const verify = createEd25519AgentAdmissionVerifier({ publicKey, clock: () => now });
  assert.equal(await verify(agent, proofFor(privateKey)), true);
  assert.equal(await verify(agent, proofFor(privateKey, { agentId: 'dra_other-agent' })), false);
  assert.equal(await verify(agent, proofFor(privateKey, { operatorPrincipalId: 'prn_other-operator' })), false);
  assert.equal(await verify(agent, proofFor(privateKey, { tenantId: 'ten_other-tenant' })), false);
});

test('rejects altered, malformed, expired and unsigned admission proofs', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const verify = createEd25519AgentAdmissionVerifier({ publicKey, clock: () => now });
  const valid = proofFor(privateKey);
  assert.equal(await verify(agent, valid.slice(0, -2) + 'aa'), false);
  assert.equal(await verify(agent, 'not-a-proof'), false);
  assert.equal(await verify(agent, proofFor(privateKey, {
    expiresAt: '2026-12-05T11:59:59.000Z'
  })), false);
  assert.equal(await verify(agent, proofFor(privateKey, {
    capabilities: ['research']
  })), false);
  assert.equal(await verify(agent, proofFor(privateKey, {
    runtime: 'http://agent.example.test/metadata'
  })), false);
});

test('rejects proofs with an issue time too far in the future or excessive lifetime', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const verify = createEd25519AgentAdmissionVerifier({ publicKey, clock: () => now });
  assert.equal(await verify(agent, proofFor(privateKey, {
    issuedAt: '2026-12-05T12:01:00.000Z'
  })), false);
  assert.equal(await verify(agent, proofFor(privateKey, {
    expiresAt: '2026-12-05T13:00:00.000Z'
  })), false);
});

test('requires a valid Ed25519 public key and clock configuration', async () => {
  assert.throws(() => createEd25519AgentAdmissionVerifier({
    publicKey: 'not a public key'
  }), /invalid_agent_admission_verifier_configuration/);
  const { publicKey } = generateKeyPairSync('ed25519');
  assert.throws(() => createEd25519AgentAdmissionVerifier({
    publicKey, clock: 'not-a-clock'
  }), /invalid_agent_admission_verifier_configuration/);
});

test('consumes each valid admission nonce once and rejects proof replay', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const verify = createEd25519AgentAdmissionVerifier({ publicKey, clock: () => now });
  const proof = proofFor(privateKey, { nonce: 'one-time-admission-nonce-2026-12-05' });
  assert.equal(await verify(agent, proof), true);
  assert.equal(await verify(agent, proof), false);
});

test('delegates one-time nonce consumption to a shared durable store when configured', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const consumed = new Set();
  const nonceStore = {
    async consumeNonce(nonce, expiresAt, issuedAt) {
      assert.ok(expiresAt > issuedAt);
      if (consumed.has(nonce)) return false;
      consumed.add(nonce);
      return true;
    }
  };
  const verify = createEd25519AgentAdmissionVerifier({ publicKey, clock: () => now, nonceStore });
  const proof = proofFor(privateKey, { nonce: 'shared-store-admission-nonce-2026' });
  assert.equal(await verify(agent, proof), true);
  assert.equal(await verify(agent, proof), false);
});

test('creates a short-lived signed admission proof accepted by the independent verifier', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const proof = createEd25519AgentAdmissionProof({
    privateKey,
    agent,
    runtime: 'https://agent.example.test/.well-known/dark-ritual',
    clock: () => now
  });
  assert.match(proof, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{80,100}$/);
  const verify = createEd25519AgentAdmissionVerifier({ publicKey, clock: () => now });
  assert.equal(await verify(agent, proof), true);
  assert.equal(await verify(agent, proof), false);
});

test('rejects invalid signing keys, runtime URLs and excessive proof lifetimes', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  assert.throws(() => createEd25519AgentAdmissionProof({
    privateKey: 'not a private key', agent,
    runtime: 'https://agent.example.test/runtime', clock: () => now
  }), /invalid_agent_admission_proof_configuration/);
  assert.throws(() => createEd25519AgentAdmissionProof({
    privateKey, agent, runtime: 'http://agent.example.test/runtime', clock: () => now
  }), /invalid_agent_admission_proof_configuration/);
  assert.throws(() => createEd25519AgentAdmissionProof({
    privateKey, agent, runtime: 'https://agent.example.test/runtime',
    lifetimeMs: 60 * 60 * 1000, clock: () => now
  }), /invalid_agent_admission_proof_configuration/);
});

test('offline signer CLI emits a verifier-accepted proof without exposing key material', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-admission-signer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const agentPath = join(root, 'agent.json');
  const keyPath = join(root, 'operator.pem');
  await writeFile(agentPath, JSON.stringify(agent));
  await writeFile(keyPath, privateKey, { mode: 0o600 });
  await chmod(keyPath, 0o600);
  const result = spawnSync(process.execPath, [
    resolve('scripts/sign-agent-admission-proof.js'),
    agentPath,
    'https://agent.example.test/.well-known/dark-ritual',
    keyPath
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout.trim(), /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{80,100}$/);
  assert.equal(result.stdout.includes(privateKey), false);
  const verify = createEd25519AgentAdmissionVerifier({ publicKey });
  assert.equal(await verify(agent, result.stdout.trim()), true);
});

test('offline signer CLI refuses group-readable or world-readable private keys', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-admission-signer-mode-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const agentPath = join(root, 'agent.json');
  const keyPath = join(root, 'operator.pem');
  await writeFile(agentPath, JSON.stringify(agent));
  await writeFile(keyPath, privateKey, { mode: 0o644 });
  await chmod(keyPath, 0o644);
  const result = spawnSync(process.execPath, [
    resolve('scripts/sign-agent-admission-proof.js'),
    agentPath,
    'https://agent.example.test/runtime',
    keyPath
  ], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /operator_private_key_permissions_too_open/);
  assert.equal(result.stderr.includes(keyPath), false);
});

test('offline signer CLI refuses a symlink as the operator private-key path', async t => {
  if (process.platform === 'win32') return t.skip('symlink permissions differ on Windows');
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-admission-signer-link-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const agentPath = join(root, 'agent.json');
  const realKeyPath = join(root, 'operator.pem');
  const linkedKeyPath = join(root, 'operator-link.pem');
  await writeFile(agentPath, JSON.stringify(agent));
  await writeFile(realKeyPath, privateKey, { mode: 0o600 });
  await chmod(realKeyPath, 0o600);
  await symlink(realKeyPath, linkedKeyPath);
  const result = spawnSync(process.execPath, [
    resolve('scripts/sign-agent-admission-proof.js'),
    agentPath,
    'https://agent.example.test/runtime',
    linkedKeyPath
  ], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /admission_signing_input_unavailable/);
  assert.equal(result.stderr.includes(linkedKeyPath), false);
});
