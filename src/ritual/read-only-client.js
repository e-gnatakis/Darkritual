/** DARK RITUAL MODULE
 * Allowlisted read-only Ritual Mainnet JSON-RPC adapter. It checks chain metadata and contract code; it cannot sign, submit transactions or pay compute fees.
 */
const RITUAL_MAINNET_CHAIN_ID = 784;
const DEFAULT_RPC_URL = 'https://rpc.ritualfoundation.org';
const READ_METHODS = new Set(['eth_chainId', 'eth_blockNumber', 'eth_getCode']);
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const QUANTITY_PATTERN = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;
const BYTECODE_PATTERN = /^0x(?:[a-fA-F0-9]{2})*$/;
const MAX_RPC_RESPONSE_BYTES = 1_048_576;

/** Read a bounded JSON-RPC response, cancelling the stream if the peer exceeds the limit. */
async function readLimitedJson(response) {
  const declaredLength = response.headers?.get?.('content-length');
  if (declaredLength !== null && declaredLength !== undefined && /^\d+$/.test(declaredLength) &&
      Number(declaredLength) > MAX_RPC_RESPONSE_BYTES) {
    throw new RitualRpcError('rpc_response_too_large', 'Ritual RPC response exceeded the size limit');
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array)) {
          throw new RitualRpcError('invalid_rpc_response', 'Ritual RPC returned an invalid response stream');
        }
        totalBytes += value.byteLength;
        if (totalBytes > MAX_RPC_RESPONSE_BYTES) {
          await reader.cancel().catch(() => {});
          throw new RitualRpcError('rpc_response_too_large', 'Ritual RPC response exceeded the size limit');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // Small injected test doubles may expose only text/json; production fetch has a body stream.
  if (typeof response.text === 'function') {
    const body = await response.text();
    if (Buffer.byteLength(body, 'utf8') > MAX_RPC_RESPONSE_BYTES) {
      throw new RitualRpcError('rpc_response_too_large', 'Ritual RPC response exceeded the size limit');
    }
    return JSON.parse(body);
  }
  if (typeof response.json === 'function') return response.json();
  throw new RitualRpcError('invalid_rpc_response', 'Ritual RPC returned no readable response body');
}

/** Typed, sanitized failure from the allowlisted read-only Ritual RPC client. */
export class RitualRpcError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = 'RitualRpcError';
    this.code = code;
  }
}

function validateRpcUrl(value) {
  if (typeof value !== 'string') throw new TypeError('invalid_ritual_rpc_url');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('invalid_ritual_rpc_url');
  }
  if (url.protocol !== 'https:' ||
      url.hostname !== 'rpc.ritualfoundation.org' ||
      url.port !== '' ||
      url.username !== '' ||
      url.password !== '' ||
      url.pathname !== '/' ||
      url.search !== '' ||
      url.hash !== '') {
    throw new TypeError('ritual_rpc_endpoint_not_allowlisted');
  }
  return url.origin;
}

function parseQuantity(value, code) {
  if (typeof value !== 'string' || !QUANTITY_PATTERN.test(value)) {
    throw new RitualRpcError(code, 'Ritual RPC returned an invalid hexadecimal quantity');
  }
  return BigInt(value);
}

/**
 * Read-only Ritual Mainnet JSON-RPC adapter.
 *
 * Only chain metadata and contract-code inspection are exposed. The endpoint is
 * pinned to Ritual's official HTTPS RPC host. No signing, transaction submission,
 * wallet access, contract writes or compute-fee spending is implemented here.
 *
 * This is a narrow RPC client, not an SSRF-safe general-purpose HTTP proxy or a
 * verified proof of RPC honesty. Callers must still validate returned data.
 */
export class RitualReadOnlyClient {
  #rpcUrl;
  #fetchImpl;
  #timeoutMs;
  #nextRequestId = 1;

  constructor({
    rpcUrl = DEFAULT_RPC_URL,
    fetchImpl = globalThis.fetch,
    timeoutMs = 8000
  } = {}) {
    if (typeof fetchImpl !== 'function') throw new TypeError('invalid_ritual_fetch_implementation');
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
      throw new TypeError('invalid_ritual_rpc_timeout');
    }
    this.#rpcUrl = validateRpcUrl(rpcUrl);
    this.#fetchImpl = fetchImpl;
    this.#timeoutMs = timeoutMs;
  }

  async #rpc(method, params) {
    if (!READ_METHODS.has(method)) throw new RitualRpcError('read_only_method_not_allowed', 'Ritual RPC method is not enabled');
    const id = this.#nextRequestId++;
    let response;
    try {
      response = await this.#fetchImpl(this.#rpcUrl, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(this.#timeoutMs)
      });
    } catch {
      throw new RitualRpcError('rpc_transport_error', 'Could not reach the configured Ritual RPC endpoint');
    }

    if (!response || response.ok !== true) {
      throw new RitualRpcError('rpc_http_error', 'Ritual RPC returned an unsuccessful HTTP response');
    }

    let payload;
    try {
      payload = await readLimitedJson(response);
    } catch (error) {
      if (error instanceof RitualRpcError) throw error;
      throw new RitualRpcError('invalid_rpc_response', 'Ritual RPC returned invalid JSON');
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        payload.jsonrpc !== '2.0' || payload.id !== id) {
      throw new RitualRpcError('invalid_rpc_response', 'Ritual RPC response did not match the request');
    }
    if (Object.hasOwn(payload, 'error')) {
      throw new RitualRpcError('rpc_error', 'Ritual RPC reported an error');
    }
    if (!Object.hasOwn(payload, 'result')) {
      throw new RitualRpcError('invalid_rpc_response', 'Ritual RPC response omitted its result');
    }
    return payload.result;
  }

  async getChainId() {
    const quantity = parseQuantity(await this.#rpc('eth_chainId', []), 'invalid_chain_id');
    if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new RitualRpcError('invalid_chain_id', 'Ritual RPC returned an unsafe chain ID');
    }
    return Number(quantity);
  }

  async getBlockNumber() {
    return parseQuantity(await this.#rpc('eth_blockNumber', []), 'invalid_block_number').toString(10);
  }

  async getNetworkStatus() {
    const chainId = await this.getChainId();
    if (chainId !== RITUAL_MAINNET_CHAIN_ID) {
      throw new RitualRpcError('unexpected_chain_id', 'The configured RPC endpoint is not serving Ritual Mainnet');
    }
    const blockNumber = await this.getBlockNumber();
    return {
      network: 'Ritual Mainnet',
      chainId,
      blockNumber,
      rpcHost: 'rpc.ritualfoundation.org',
      readOnly: true
    };
  }

  async verifyContractCode(address) {
    if (typeof address !== 'string' || !ADDRESS_PATTERN.test(address)) {
      throw new TypeError('invalid_evm_contract_address');
    }
    const chainId = await this.getChainId();
    if (chainId !== RITUAL_MAINNET_CHAIN_ID) {
      throw new RitualRpcError('unexpected_chain_id', 'Refusing contract inspection on an unexpected chain');
    }
    const code = await this.#rpc('eth_getCode', [address, 'latest']);
    if (typeof code !== 'string' || !BYTECODE_PATTERN.test(code)) {
      throw new RitualRpcError('invalid_contract_code_response', 'Ritual RPC returned invalid contract bytecode');
    }
    const bytecodeBytes = (code.length - 2) / 2;
    return {
      address,
      chainId,
      hasCode: bytecodeBytes > 0,
      bytecodeBytes
    };
  }
}

/** Public, non-secret Ritual Mainnet network metadata used by the read-only adapter. */
export const ritualMainnet = Object.freeze({
  chainId: RITUAL_MAINNET_CHAIN_ID,
  rpcUrl: DEFAULT_RPC_URL,
  nativeCurrency: Object.freeze({ name: 'RITUAL', symbol: 'RITUAL', decimals: 18 })
});
