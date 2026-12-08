// DARK RITUAL TEST MODULE: Deployment manifest validation and conservative RPC inspection semantics.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ritualMainnetDeployment,
  validateRitualDeploymentManifest
} from '../src/ritual/deployment-manifest.js';
import { inspectRitualDeployment } from '../src/ritual/deployment-inspector.js';

function fakeClient({ chainId = 784, blockNumber = '100', code = {} } = {}) {
  const inspected = [];
  return {
    inspected,
    async getNetworkStatus() {
      if (chainId !== 784) {
        const error = new Error('unexpected_chain_id');
        error.code = 'unexpected_chain_id';
        throw error;
      }
      return { network: 'Ritual Mainnet', chainId, blockNumber, readOnly: true };
    },
    async verifyContractCode(address) {
      inspected.push(address);
      const value = code[address.toLowerCase()];
      if (value instanceof Error) throw value;
      return {
        address,
        chainId,
        hasCode: value !== false,
        bytecodeBytes: value === false ? 0 : (value ?? 32)
      };
    }
  };
}

test('publishes a versioned Ritual Mainnet manifest with documentation-only trust status', () => {
  assert.equal(validateRitualDeploymentManifest(ritualMainnetDeployment), true);
  assert.equal(ritualMainnetDeployment.chainId, 784);
  assert.equal(ritualMainnetDeployment.manifestVersion, 1);
  assert.equal(ritualMainnetDeployment.verificationLevel, 'documentation_snapshot_only');
  assert.equal(ritualMainnetDeployment.contracts.AgentIdentityRegistry.abiVersion, null);
  assert.ok(Object.isFrozen(ritualMainnetDeployment.contracts));
});

test('rejects wrong network, wrong chain, custom RPC and malformed entries', () => {
  for (const patch of [
    { network: 'ritual-testnet' },
    { chainId: 1 },
    { rpcUrl: 'https://attacker.example' },
    { manifestVersion: 2 },
    { contracts: [] },
    { contracts: { Broken: { address: '0x1234', abiVersion: null, implementationAddress: null } } }
  ]) {
    assert.throws(() => validateRitualDeploymentManifest({
      ...ritualMainnetDeployment,
      ...patch
    }));
  }
});

test('rejects duplicate addresses so names cannot ambiguously alias one deployment', () => {
  assert.throws(() => validateRitualDeploymentManifest({
    ...ritualMainnetDeployment,
    contracts: {
      FirstContract: { address: '0x0000000000000000000000000000000000000001', abiVersion: null, implementationAddress: null },
      SecondContract: { address: '0x0000000000000000000000000000000000000001', abiVersion: null, implementationAddress: null }
    }
  }), /duplicate_ritual_deployment_address/);
});

test('requires a read-only client and refuses network mismatch before inspecting contracts', async () => {
  await assert.rejects(inspectRitualDeployment({
    client: {},
    manifest: ritualMainnetDeployment
  }), /invalid_ritual_read_client/);

  const wrongChain = {
    async getNetworkStatus() { return { chainId: 1, blockNumber: '10' }; },
    async verifyContractCode() { throw new Error('must not inspect'); }
  };
  await assert.rejects(inspectRitualDeployment({
    client: wrongChain,
    manifest: ritualMainnetDeployment
  }), error => error.code === 'ritual_deployment_chain_mismatch');
});

test('labels successful checks as code presence, never as contract or TEE verification', async () => {
  const client = fakeClient();
  const result = await inspectRitualDeployment({
    client,
    manifest: {
      ...ritualMainnetDeployment,
      contracts: {
        AgentIdentityRegistry: ritualMainnetDeployment.contracts.AgentIdentityRegistry,
        RitualWallet: ritualMainnetDeployment.contracts.RitualWallet
      }
    }
  });

  assert.equal(result.verificationLevel, 'chain_and_bytecode_presence_only');
  assert.equal(result.blockNumber, '100');
  assert.equal(result.contracts.AgentIdentityRegistry.status, 'code_present');
  assert.equal(result.counts.codePresent, 2);
  assert.ok(result.limitations.some(item => item.includes('attestation')));
  assert.ok(!JSON.stringify(result).includes('"verified"'));
  assert.equal(client.inspected.length, 2);
});

test('distinguishes no code from RPC inspection unavailable', async () => {
  const manifest = {
    ...ritualMainnetDeployment,
    contracts: {
      NoCode: { address: '0x0000000000000000000000000000000000000001', abiVersion: null, implementationAddress: null },
      Unavailable: { address: '0x0000000000000000000000000000000000000002', abiVersion: null, implementationAddress: null }
    }
  };
  const client = fakeClient({
    code: {
      '0x0000000000000000000000000000000000000001': false,
      '0x0000000000000000000000000000000000000002': Object.assign(new Error('offline'), { code: 'rpc_transport_error' })
    }
  });
  const result = await inspectRitualDeployment({ client, manifest });
  assert.equal(result.contracts.NoCode.status, 'no_code');
  assert.equal(result.contracts.NoCode.bytecodeBytes, 0);
  assert.equal(result.contracts.Unavailable.status, 'unavailable');
  assert.equal(result.contracts.Unavailable.errorCode, 'rpc_transport_error');
  assert.deepEqual(result.counts, { total: 2, codePresent: 0, noCode: 1, unavailable: 1 });
});
