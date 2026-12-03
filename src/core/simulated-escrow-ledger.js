import { randomUUID } from 'node:crypto';

const STREAM_ID = 'economy:global';
const CURRENCY_PATTERN = /^[A-Z][A-Z0-9._-]{1,15}$/;

function principal(context) {
  if (!context || context.type !== 'principal' || typeof context.id !== 'string' || context.id.trim().length < 3) {
    throw new Error('authenticated_principal_required');
  }
  return { type: 'principal', id: context.id };
}

function validAmount(amount) {
  return Number.isSafeInteger(amount) && amount > 0;
}

function project(events) {
  const contracts = new Map();
  const transactions = [];
  const funding = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'task.contract_formed') contracts.set(data.contract.id, data.contract);
    if (event.type === 'ledger.simulated_credit' || event.type === 'escrow.funded') {
      transactions.push(data.transaction);
    }
    if (event.type === 'escrow.funded') funding.set(data.contractId, event);
  }
  return { contracts, transactions, funding };
}

function accountBalance(transactions, account, currency) {
  let balance = 0;
  for (const transaction of transactions) {
    if (transaction.currency !== currency) continue;
    for (const entry of transaction.entries) {
      if (entry.account !== account) continue;
      balance += entry.direction === 'credit' ? entry.amountMinor : -entry.amountMinor;
    }
  }
  if (!Number.isSafeInteger(balance)) throw new Error('ledger_balance_overflow');
  return balance;
}

function assertBalanced(transaction) {
  const totals = new Map();
  for (const entry of transaction.entries) {
    if (!entry || !['debit', 'credit'].includes(entry.direction) ||
        typeof entry.account !== 'string' || !validAmount(entry.amountMinor)) {
      throw new Error('invalid_ledger_entry');
    }
    const current = totals.get(transaction.currency) ?? { debit: 0, credit: 0 };
    current[entry.direction] += entry.amountMinor;
    totals.set(transaction.currency, current);
  }
  for (const total of totals.values()) {
    if (total.debit !== total.credit) throw new Error('unbalanced_ledger_transaction');
  }
}

/**
 * Simulated double-entry accounting for local development.
 * It never signs, transfers, or custodies real assets.
 */
export class SimulatedEscrowLedger {
  #store;
  #clock;
  #allowSimulatedCredits;

  constructor({ eventStore, clock = () => new Date(), allowSimulatedCredits = false } = {}) {
    if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.read !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (typeof clock !== 'function' || typeof allowSimulatedCredits !== 'boolean') {
      throw new TypeError('invalid_ledger_configuration');
    }
    this.#store = eventStore;
    this.#clock = clock;
    this.#allowSimulatedCredits = allowSimulatedCredits;
  }

  async #state() {
    return project(await this.#store.read({ streamId: STREAM_ID }));
  }

  async #append(type, actor, payload) {
    const version = await this.#store.streamVersion(STREAM_ID);
    return this.#store.append({ streamId: STREAM_ID, expectedVersion: version, type, actor, payload });
  }

  async creditSimulatedBalance(context, currency, amountMinor, reference) {
    if (!this.#allowSimulatedCredits) throw new Error('simulated_credit_disabled');
    const actor = principal(context);
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency) ||
        !validAmount(amountMinor) || typeof reference !== 'string' ||
        reference.trim().length < 3 || reference.length > 120) {
      throw new Error('invalid_simulated_credit');
    }
    const { transactions } = await this.#state();
    const existing = transactions.find(item => item.reference === reference);
    if (existing) {
      if (existing.accountPrincipalId !== actor.id || existing.currency !== currency ||
          existing.amountMinor !== amountMinor) throw new Error('idempotency_conflict');
      return structuredClone(existing);
    }

    const transaction = {
      id: 'drtx_' + randomUUID(),
      type: 'simulated_credit',
      reference,
      accountPrincipalId: actor.id,
      currency,
      amountMinor,
      entries: [
        { account: 'system:simulated_issuance', direction: 'debit', amountMinor },
        { account: 'principal:' + actor.id + ':available', direction: 'credit', amountMinor }
      ],
      createdAt: this.#clock().toISOString()
    };
    assertBalanced(transaction);
    await this.#append('ledger.simulated_credit', actor, { transaction });
    return structuredClone(transaction);
  }

  async fundContract(context, contractId) {
    const actor = principal(context);
    if (typeof contractId !== 'string' || contractId.length > 100) throw new Error('invalid_contract_id');
    const { contracts, transactions, funding } = await this.#state();
    const contract = contracts.get(contractId);
    if (!contract) throw new Error('contract_not_found');
    if (contract.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
    const existingFunding = funding.get(contractId);
    if (existingFunding) return structuredClone(existingFunding.payload.transaction);
    if (contract.status !== 'accepted_pending_funding') throw new Error('contract_not_fundable');

    const { priceMinor, currency } = contract.terms;
    if (!validAmount(priceMinor) || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
      throw new Error('invalid_contract_economics');
    }
    const available = accountBalance(transactions, 'principal:' + actor.id + ':available', currency);
    if (available < priceMinor) throw new Error('insufficient_available_balance');

    const transaction = {
      id: 'drtx_' + randomUUID(),
      type: 'task_escrow_funding',
      reference: 'contract:' + contractId,
      contractId,
      accountPrincipalId: actor.id,
      currency,
      amountMinor: priceMinor,
      entries: [
        { account: 'principal:' + actor.id + ':available', direction: 'debit', amountMinor: priceMinor },
        { account: 'escrow:' + contractId, direction: 'credit', amountMinor: priceMinor }
      ],
      createdAt: this.#clock().toISOString()
    };
    assertBalanced(transaction);
    await this.#append('escrow.funded', actor, { contractId, transaction });
    return structuredClone(transaction);
  }

  async getAvailableBalance(context, currency) {
    const actor = principal(context);
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) throw new Error('invalid_currency');
    const { transactions } = await this.#state();
    return accountBalance(transactions, 'principal:' + actor.id + ':available', currency);
  }

  async getEscrowBalance(contractId, currency) {
    if (typeof contractId !== 'string' || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
      throw new Error('invalid_escrow_query');
    }
    const { transactions } = await this.#state();
    return accountBalance(transactions, 'escrow:' + contractId, currency);
  }

  async getTransactions(context) {
    const actor = principal(context);
    const { transactions } = await this.#state();
    return transactions
      .filter(item => item.accountPrincipalId === actor.id)
      .map(item => structuredClone(item));
  }
}
