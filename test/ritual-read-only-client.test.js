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


const HASH_A = '0x' + 'a'.repeat(64);
const HASH_B = '0x' + 'b'.repeat(64);
const LOG_ADDRESS = '0x' + '1'.repeat(40);
const LOG_TOPIC = '0x' + '2'.repeat(64);
const VALID_LOG = {
  address: LOG_ADDRESS,
  blockNumber: '0x10',
  blockHash: HASH_A,
  transactionHash: HASH_B,
  transactionIndex: '0x0',
  logIndex: '0x1',
  data: '0x1234',
  topics: [LOG_TOPIC],
  removed: false
};

test('reads block headers with bounded normalized provenance fields', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({
      eth_getBlockByNumber: request => ({
        number: '0x10',
        hash: HASH_A,
        parentHash: HASH_B,
        timestamp: '0x6553f100'
      })
    }, seen)
  });
  const block = await client.getBlockByNumber('0x10');
  assert.deepEqual(block, {
    number: '16',
    hash: HASH_A,
    parentHash: HASH_B,
    timestamp: BigInt('0x6553f100').toString(10)
  });
  assert.deepEqual(seen[0].request.params, ['0x10', false]);
});

test('reads and normalizes transaction receipts without exposing a write path', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({
      eth_getTransactionReceipt: request => ({
        transactionHash: HASH_B,
        blockHash: HASH_A,
        blockNumber: '0x10',
        status: '0x1',
        logs: [VALID_LOG]
      })
    }, seen)
  });
  const receipt = await client.getTransactionReceipt(HASH_B);
  assert.equal(receipt.status, 'success');
  assert.equal(receipt.blockNumber, '16');
  assert.equal(receipt.logs[0].logIndex, '1');
  assert.equal(receipt.logs[0].address, LOG_ADDRESS);
  assert.deepEqual(seen[0].request.params, [HASH_B]);
  assert.equal(typeof client.sendTransaction, 'undefined');
  assert.equal(typeof client.sendRawTransaction, 'undefined');
});

test('returns null for pending receipts or unavailable block lookups', async () => {
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({
      eth_getTransactionReceipt: null,
      eth_getBlockByNumber: null
    })
  });
  assert.equal(await client.getTransactionReceipt(HASH_B), null);
  assert.equal(await client.getBlockByNumber('latest'), null);
});

test('fetches logs only for bounded explicit address and block ranges', async () => {
  const seen = [];
  const client = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_getLogs: [VALID_LOG] }, seen)
  });
  const logs = await client.getLogs({
    address: LOG_ADDRESS,
    fromBlock: '0x10',
    toBlock: '0x20',
    topics: [LOG_TOPIC]
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].blockNumber, '16');
  assert.equal(logs[0].removed, false);
  assert.deepEqual(seen[0].request.params[0], {
    address: LOG_ADDRESS,
    fromBlock: '0x10',
    toBlock: '0x20',
    topics: [LOG_TOPIC]
  });
});

test('rejects invalid receipt hashes, log payloads, and malformed block responses', async () => {
  const badReceipt = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({
      eth_getTransactionReceipt: {
        transactionHash: HASH_A,
        blockHash: HASH_A,
        blockNumber: '0x10',
        status: '0x1',
        logs: []
      }
    })
  });
  await assert.rejects(badReceipt.getTransactionReceipt(HASH_B), error =>
    error instanceof RitualRpcError && error.code === 'invalid_receipt_response'
  );

  const badLog = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_getLogs: [{ ...VALID_LOG, topics: ['0x1234'] }] })
  });
  await assert.rejects(badLog.getLogs({
    address: LOG_ADDRESS, fromBlock: '0x10', toBlock: '0x10'
  }), error => error instanceof RitualRpcError && error.code === 'invalid_log_response');

  const badBlock = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_getBlockByNumber: { number: '0x10', hash: '0x12', parentHash: HASH_B, timestamp: '0x1' } })
  });
  await assert.rejects(badBlock.getBlockByNumber('latest'), error =>
    error instanceof RitualRpcError && error.code === 'invalid_block_response'
  );
});

test('rejects unbounded or malformed log filters before making an RPC request', async () => {
  let calls = 0;
  const client = new RitualReadOnlyClient({
    fetchImpl: async () => { calls++; return response(1, []); }
  });
  await assert.rejects(client.getLogs({
    address: LOG_ADDRESS, fromBlock: '0x0', toBlock: '0x1000'
  }), /ritual_log_filter_range_exceeded/);
  await assert.rejects(client.getLogs({
    address: LOG_ADDRESS, fromBlock: '0x10', toBlock: '0x11', topics: ['0x1234']
  }), /invalid_log_filter_topics/);
  await assert.rejects(client.getLogs({
    address: 'invalid', fromBlock: '0x10', toBlock: '0x11'
  }), /invalid_log_filter_address/);
  await assert.rejects(client.getBlockByNumber('pending'), /invalid_ritual_block_tag/);
  await assert.rejects(client.getTransactionReceipt('0x1234'), /invalid_transaction_hash/);
  assert.equal(calls, 0);
});

test('rejects logs and blocks that do not match the requested provenance filter', async () => {
  const wrongBlock = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({
      eth_getBlockByNumber: { number: '0x11', hash: HASH_A, parentHash: HASH_B, timestamp: '0x1' }
    })
  });
  await assert.rejects(wrongBlock.getBlockByNumber('0x10'), error =>
    error instanceof RitualRpcError && error.code === 'invalid_block_response'
  );

  const wrongReceiptLog = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({
      eth_getTransactionReceipt: {
        transactionHash: HASH_B,
        blockHash: HASH_A,
        blockNumber: '0x10',
        status: '0x1',
        logs: [{ ...VALID_LOG, blockNumber: '0x11' }]
      }
    })
  });
  await assert.rejects(wrongReceiptLog.getTransactionReceipt(HASH_B), error =>
    error instanceof RitualRpcError && error.code === 'invalid_receipt_response'
  );

  const wrongAddressLog = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_getLogs: [{ ...VALID_LOG, address: '0x' + '3'.repeat(40) }] })
  });
  await assert.rejects(wrongAddressLog.getLogs({
    address: LOG_ADDRESS, fromBlock: '0x10', toBlock: '0x10'
  }), error => error instanceof RitualRpcError && error.code === 'invalid_log_response');

  const wrongTopicLog = new RitualReadOnlyClient({
    fetchImpl: rpcFetch({ eth_getLogs: [{ ...VALID_LOG, topics: ['0x' + '4'.repeat(64)] }] })
  });
  await assert.rejects(wrongTopicLog.getLogs({
    address: LOG_ADDRESS, fromBlock: '0x10', toBlock: '0x10', topics: [LOG_TOPIC]
  }), error => error instanceof RitualRpcError && error.code === 'invalid_log_response');
});
