/**
 * DARK RITUAL MODULE
 * Versioned, read-only Ritual Mainnet deployment manifest.
 *
 * Addresses are copied from the current official Ritual documentation snapshot
 * reviewed 2026-12-08. They are NOT asserted to be live, verified, or ABI-compatible.
 * The verifier must check chain identity and deployed bytecode before reporting
 * code presence. This manifest never authorizes signing or transactions.
 */
const CONTRACTS = {
  RitualWallet: '0xF04076756d8129Baec46Dc0F1c526Baec490C393',
  AsyncJobTracker: '0xf00385449fD961925A0B125F5f30b29B682D4bFb',
  TEEServiceRegistry: '0xf4495DC72143D44A93AB0ecE4d6D63a216b27839',
  Scheduler: '0x4E0abeE2233D73E66382b45244F7459B34E1490E',
  SecretsAccessControl: '0x0cEae62e2082829226eF5821Bb662483Db17A71F',
  AsyncDelivery: '0x508f57AE70967Da28AE0Ab6b95532878c4D0F440',
  AgentHeartbeat: '0xDeeA4Df0C958966ED75570a05430BB0D4844a8cc',
  ModelPricingRegistry: '0xd190Aa03c401ef5CEcE00927b522974c0f330b97',
  AgentIdentityRegistry: '0x2cbF50F833a3AEfb5c5B27068052cB5585F5c087',
  SovereignAgentFactory: '0x1aA18e3Cc1186C3d0C78E479B94F8b1C895d1582',
  PersistentAgentFactory: '0x8Bc89a1fEcBc0668926Bc64C5Cc95195E59289Ae'
};

export const ritualMainnetDeployment = Object.freeze({
  manifestVersion: 1,
  network: 'ritual-mainnet',
  chainId: 784,
  rpcUrl: 'https://rpc.ritualfoundation.org',
  source: 'https://docs.ritualfoundation.org/',
  sourceReviewedAt: '2026-12-08',
  verificationLevel: 'documentation_snapshot_only',
  contracts: Object.freeze(Object.fromEntries(
    Object.entries(CONTRACTS).map(([name, address]) => [
      name,
      Object.freeze({ address, abiVersion: null, implementationAddress: null })
    ])
  ))
});

export function validateRitualDeploymentManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' ||
      manifest.manifestVersion !== 1 ||
      manifest.network !== 'ritual-mainnet' ||
      manifest.chainId !== 784 ||
      manifest.rpcUrl !== 'https://rpc.ritualfoundation.org' ||
      !manifest.contracts || typeof manifest.contracts !== 'object' ||
      Array.isArray(manifest.contracts)) {
    throw new TypeError('invalid_ritual_deployment_manifest');
  }

  const seen = new Set();
  for (const [name, entry] of Object.entries(manifest.contracts)) {
    if (!/^[A-Z][A-Za-z0-9]{1,63}$/.test(name) ||
        !entry || typeof entry !== 'object' ||
        typeof entry.address !== 'string' ||
        !/^0x[a-fA-F0-9]{40}$/.test(entry.address)) {
      throw new TypeError('invalid_ritual_deployment_entry');
    }
    const normalized = entry.address.toLowerCase();
    if (seen.has(normalized)) throw new TypeError('duplicate_ritual_deployment_address');
    seen.add(normalized);
    if (entry.abiVersion !== null && typeof entry.abiVersion !== 'string') {
      throw new TypeError('invalid_ritual_abi_version');
    }
    if (entry.implementationAddress !== null &&
        (typeof entry.implementationAddress !== 'string' ||
         !/^0x[a-fA-F0-9]{40}$/.test(entry.implementationAddress))) {
      throw new TypeError('invalid_ritual_implementation_address');
    }
  }
  return true;
}
