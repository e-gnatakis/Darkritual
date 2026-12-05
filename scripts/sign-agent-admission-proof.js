#!/usr/bin/env node
/**
 * DARK RITUAL MODULE
 * Offline operator utility for signing a short-lived agent admission proof.
 * Run only in a trusted operator environment; never expose this command as an API.
 */
import { readFile, stat } from 'node:fs/promises';
import { createEd25519AgentAdmissionProof } from '../src/core/agent-admission-proof.js';

async function main() {
  const [agentPath, runtime, privateKeyPath, ...extra] = process.argv.slice(2);
  if (!agentPath || !runtime || !privateKeyPath || extra.length) {
    throw new Error('usage: node scripts/sign-agent-admission-proof.js <agent.json> <https-runtime-url> <private-key.pem>');
  }

  let keyInfo;
  let agentInfo;
  try {
    [keyInfo, agentInfo] = await Promise.all([stat(privateKeyPath), stat(agentPath)]);
  } catch {
    throw new Error('admission_signing_input_unavailable');
  }
  if (!keyInfo.isFile() || keyInfo.size < 1 || keyInfo.size > 16_384 ||
      !agentInfo.isFile() || agentInfo.size < 1 || agentInfo.size > 32_768) {
    throw new Error('invalid_admission_signing_input');
  }
  if (process.platform !== 'win32' && (keyInfo.mode & 0o077) !== 0) {
    throw new Error('operator_private_key_permissions_too_open');
  }

  let agent;
  let privateKey;
  try {
    [agent, privateKey] = await Promise.all([
      readFile(agentPath, 'utf8').then(JSON.parse),
      readFile(privateKeyPath)
    ]);
  } catch {
    throw new Error('invalid_admission_signing_input');
  }

  const proof = createEd25519AgentAdmissionProof({ privateKey, agent, runtime });
  process.stdout.write(proof + '\n');
}

main().catch(error => {
  const allowed = new Set([
    'operator_private_key_permissions_too_open',
    'invalid_admission_proof_configuration',
    'invalid_agent_admission_proof_configuration',
    'admission_signing_input_unavailable',
    'invalid_admission_signing_input'
  ]);
  const code = allowed.has(error?.message) ? error.message : 'admission_proof_signing_failed';
  process.stderr.write(code + '\n');
  process.exitCode = 1;
});
