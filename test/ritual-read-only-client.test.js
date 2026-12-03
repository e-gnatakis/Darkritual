// DARK RITUAL TEST MODULE: Adversarial tests for Ritual RPC host allowlisting, chain identity, response integrity and read-only method restrictions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RitualReadOnlyClient, RitualRpcError, ritualMainnet } from '../src/ritual/read-only-client.js';

function response(id, result) {
  return { ok: true, json: async () => ({ jsonrpc: '2.0', id, result }) };
}
function rpcFetch(results, seen = []) {
  return async (url, options) => {
    const request = JSON.parse(options.body);
    seen.push({ url, options, request });
    const result = results[request.method];
    return response(request.id, typeof result === 'function' ? result(request) : result);
  };
}

test('exposes the documented Ritual Mainnet read-only network configuration', () => {
  assert.deepEqual(ritualMainnet, {
    chainId: 784,
    rpcUrl: 'https://rpc.ritualfoundation.org',
    nativeCurrency: { name: 'RITUAL', symbol: 'RITUAL', decimals: 18 }
  });
});

test('reads chain ID and block height from the official RPC endpoint', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x310', eth_blockNumber: '0x2a' }, seen)
  });
  assert.deepEqual(await client.getNetworkStatus(), {
    network: 'Ritual Mainnet',
    chainId: 784,
    blockNumber: '42',
    rpcHost: 'rpc.ritualfoundation.org',
    readOnly: true
  });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, 'https://rpc.ritualfoundation.org');
  assert.equal(seen[0].request.method, 'eth_chainId');
  assert.equal(seen[1].request.method, 'eth_blockNumber');
  assert.equal(seen[0].options.redirect, 'error');
});

test('refuses to continue when the RPC endpoint reports a different chain', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x1', eth_blockNumber: '0x2a' }, seen)
  });
  await assert.rejects(client.getNetworkStatus(), error =>
    error instanceof RitualRpcError && error.code === 'unexpected_chain_id'
  );
  assert.equal(seen.length, 1);
});

test('checks that a contract address has deployed bytecode on Ritual Mainnet', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x310', eth_getCode: '0x60006000' }, seen)
  });
  assert.deepEqual(await client.verifyContractCode('0x0000000000000000000000000000000000000001'), {
    address: '0x0000000000000000000000000000000000000001',
    chainId: 784,
    hasCode: true,
    bytecodeBytes: 4
  });
  assert.deepEqual(seen[1].request.params, ['0x0000000000000000000000000000000000000001', 'latest']);
});

test('reports an address with no deployed code without claiming it is a contract', async () => {
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x310', eth_getCode: '0x' })
  });
  assert.deepEqual(await client.verifyContractCode('0x0000000000000000000000000000000000000001'), {
    address: '0x0000000000000000000000000000000000000001',
    chainId: 784,
    hasCode: false,
    bytecodeBytes: 0
  });
});

test('rejects custom, insecure or decorated RPC endpoints', () => {
  for (const rpcUrl of [
    'http://rpc.ritualfoundation.org',
    'https://example.com',
    'https://rpc.ritualfoundation.org.evil.example',
    'https://user:pass@rpc.ritualfoundation.org',
    'https://rpc.ritualfoundation.org/private',
    'https://rpc.ritualfoundation.org/?token=secret'
  ]) {
    assert.throws(() => new RitualReadOnlyClient({ rpcUrl, fetchImpl: async () => response(1, '0x310') }));
  }
});

test('rejects malformed addresses before making an RPC request', async () => {
  let calls = 0;
  const client = new RitualReadOnlyClient({ fetchImpl: async () => { calls++; return response(1, '0x'); } });
  await assert.rejects(client.verifyContractCode('not-an-address'), /invalid_evm_contract_address/);
  assert.equal(calls, 0);
});

test('rejects unsafe chain quantities and malformed bytecode', async () => {
  const badChain = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x20000000000000' })
  });
  await assert.rejects(badChain.getChainId(), error =>
    error instanceof RitualRpcError && error.code === 'invalid_chain_id'
  );

  const badCode = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x310', eth_getCode: '0x123' })
  });
  await assert.rejects(badCode.verifyContractCode('0x0000000000000000000000000000000000000001'), error =>
    error instanceof RitualRpcError && error.code === 'invalid_contract_code_response'
  );
});

test('rejects malformed, mismatched and failed JSON-RPC responses', async () => {
  const wrongId = new RitualReadOnlyClient({
    fetchImpl: async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 999, result: '0x310' }) })
  });
  await assert.rejects(wrongId.getChainId(), error =>
    error instanceof RitualRpcError && error.code === 'invalid_rpc_response'
  );

  const rpcError = new RitualReadOnlyClient({
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      return { ok: true, json: async () => ({ jsonrpc: '2.0', id: request.id, error: { code: -32000, message: 'failure' } }) };
    }
  });
  await assert.rejects(rpcError.getChainId(), error =>
    error instanceof RitualRpcError && error.code === 'rpc_error'
  );

  const httpError = new RitualReadOnlyClient({ fetchImpl: async () => ({ ok: false }) });
  await assert.rejects(httpError.getChainId(), error =>
    error instanceof RitualRpcError && error.code === 'rpc_http_error'
  );
});

test('keeps the approved endpoint and transport private from public property mutation', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_chainId: '0x310' }, seen)
  });
  client.rpcUrl = 'https://attacker.example';
  client.fetchImpl = async () => { throw new Error('must not replace transport'); };
  assert.equal(await client.getChainId(), 784);
  assert.equal(seen[0].url, 'https://rpc.ritualfoundation.org');
});

test('does not expose signing, write or transaction-submission methods', () => {
  const client = new RitualReadOnlyClient({ fetchImpl: async () => response(1, '0x310') });
  assert.equal(typeof client.sendTransaction, 'undefined');
  assert.equal(typeof client.sendRawTransaction, 'undefined');
  assert.equal(typeof client.signMessage, 'undefined');
  assert.equal(typeof client.deposit, 'undefined');
});

test('rejects oversized upstream RPC payloads before JSON parsing', async () => {
  const client = new RitualReadOnlyClient({
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      const body = JSON.stringify({
        jsonrpc: '2.0',
        id: request.id,
        result: 'x'.repeat(1_048_600)
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });

  await assert.rejects(client.getChainId(), error =>
    error instanceof RitualRpcError && error.code === 'rpc_response_too_large'
  );
});

test('rejects RPC responses with an oversized declared content length', async () => {
  const client = new RitualReadOnlyClient({
    fetchImpl: async () => ({
      ok: true,
      headers: { get: name => name.toLowerCase() === 'content-length' ? '2000000' : null },
      body: null,
      json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x310' })
    })
  });

  await assert.rejects(client.getChainId(), error =>
    error instanceof RitualRpcError && error.code === 'rpc_response_too_large'
  );
});

