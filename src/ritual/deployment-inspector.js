/**
 * DARK RITUAL MODULE
 * Read-only deployment inspection. "Code present" is deliberately not called
 * "verified": bytecode presence does not prove contract identity, ABI, proxy
 * implementation, ownership, attestation semantics, or runtime correctness.
 */
import { validateRitualDeploymentManifest } from './deployment-manifest.js';

export async function inspectRitualDeployment({ client, manifest }) {
  if (!client || typeof client.getNetworkStatus !== 'function' ||
      typeof client.verifyContractCode !== 'function') {
    throw new TypeError('invalid_ritual_read_client');
  }
  validateRitualDeploymentManifest(manifest);

  const network = await client.getNetworkStatus();
  if (network.chainId !== manifest.chainId) {
    const error = new Error('ritual_deployment_chain_mismatch');
    error.code = 'ritual_deployment_chain_mismatch';
    throw error;
  }

  const contracts = {};
  for (const [name, entry] of Object.entries(manifest.contracts)) {
    try {
      const observed = await client.verifyContractCode(entry.address);
      contracts[name] = Object.freeze({
        address: entry.address,
        status: observed.hasCode ? 'code_present' : 'no_code',
        bytecodeBytes: observed.bytecodeBytes,
        observedChainId: observed.chainId,
        abiVersion: entry.abiVersion,
        implementationAddress: entry.implementationAddress
      });
    } catch (error) {
      contracts[name] = Object.freeze({
        address: entry.address,
        status: 'unavailable',
        errorCode: typeof error?.code === 'string' ? error.code : 'inspection_failed',
        abiVersion: entry.abiVersion,
        implementationAddress: entry.implementationAddress
      });
    }
  }

  const entries = Object.values(contracts);
  const counts = {
    total: entries.length,
    codePresent: entries.filter(item => item.status === 'code_present').length,
    noCode: entries.filter(item => item.status === 'no_code').length,
    unavailable: entries.filter(item => item.status === 'unavailable').length
  };

  return Object.freeze({
    manifestVersion: manifest.manifestVersion,
    network: manifest.network,
    chainId: network.chainId,
    blockNumber: network.blockNumber,
    observedAt: new Date().toISOString(),
    verificationLevel: 'chain_and_bytecode_presence_only',
    contracts: Object.freeze(contracts),
    counts: Object.freeze(counts),
    limitations: Object.freeze([
      'Bytecode presence does not identify the contract or prove ABI compatibility.',
      'Proxy implementation and upgrade authority are not inspected.',
      'No executor attestation, identity ownership, wallet state, or job lifecycle is verified.',
      'RPC responses are observations from the configured endpoint, not cryptographic proofs.'
    ])
  });
}
