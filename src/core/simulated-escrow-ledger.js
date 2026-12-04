/** DARK RITUAL MODULE
 * Local double-entry accounting simulation for task reservations and settlement. Balances are test values only; no real asset, custody or blockchain transaction is involved.
 */
import { randomUUID } from 'node:crypto';
import { requirePrincipalContext } from './principal-context.js';

const STREAM_ID = 'economy:global';
const CURRENCY_PATTERN = /^[A-Z][A-Z0-9._-]{1,15}$/;

function principal(context, options) {
  return requirePrincipalContext(context, options);
}

function validAmount(amount) {
  return Number.isSafeInteger(amount) && amount > 0;
}

function project(events) {
  const contracts = new Map();
  const transactions = [];
  const funding = new Map();
  const settlements = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'task.contract_formed') contracts.set(data.contract.id, data.contract);
    if (event.type === 'ledger.simulated_credit' || event.type === 'escrow.funded' || event.type === 'escrow.settled') {
      transactions.push(data.transaction);
    }
    if (event.type === 'escrow.funded') {
      funding.set(data.contractId, event);
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'funded' });
    }
    if (event.type === 'task.delivery_accepted') {
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'delivery_accepted' });
    }
    if (event.type === 'task.dispute_resolved') {
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, {
        ...contract, status: 'dispute_resolved', disputeResolution: data.resolution
      });
    }
    if (event.type === 'escrow.settled') {
      settlements.set(data.contractId, event);
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'settled' });
    }
  }
  return { contracts, transactions, funding, settlements };
}

function accountBalance(transactions, account, currency) {
  let balance = 0;
  for (const transaction of transactions) {
    if (transaction.currency !== currency) continue;
    for (const entry of transaction.entries) {
      if (entry.account !== account) continue;
      balance += entry.direction === 'credit' ? entry.amountMinor : -entry.amountMinor;
      if (!Number.isSafeInteger(balance)) throw new Error('ledger_balance_overflow');
    }
  }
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
  #requireAuthenticatedPrincipalContext;
  #tenantAccessControl;

  constructor({ eventStore, clock = () => new Date(), allowSimulatedCredits = false, requireAuthenticatedPrincipalContext = false, tenantAccessControl = null } = {}) {
    if (!eventStore || typeof eventStore.transact !== 'function' || typeof eventStore.read !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (typeof clock !== 'function' || typeof allowSimulatedCredits !== 'boolean' ||
        typeof requireAuthenticatedPrincipalContext !== 'boolean') {
      throw new TypeError('invalid_ledger_configuration');
    }
    if (tenantAccessControl !== null && (typeof tenantAccessControl.assertCurrentTenantContext !== 'function' ||
        requireAuthenticatedPrincipalContext !== true)) {
      throw new TypeError('tenant_access_requires_authenticated_principals');
    }
    this.#store = eventStore;
    this.#clock = clock;
    this.#allowSimulatedCredits = allowSimulatedCredits;
    this.#requireAuthenticatedPrincipalContext = requireAuthenticatedPrincipalContext;
    this.#tenantAccessControl = tenantAccessControl;
  }

  async #tenantScope(actor, tenantContext, minimumRole = 'member') {
    if (!this.#tenantAccessControl) return null;
    const scope = await this.#tenantAccessControl.assertCurrentTenantContext(tenantContext, {
      tenantId: tenantContext?.tenantId,
      minimumRole
    });
    if (scope.principalId !== actor.id) throw new Error('tenant_principal_mismatch');
    return scope;
  }

  #assertCustomerTenant(scope, contract) {
    if (scope && (!contract.customerTenantId || contract.customerTenantId !== scope.tenantId)) {
      throw new Error('tenant_scope_mismatch');
    }
  }

  async #state() {
    return project(await this.#store.read({ streamId: STREAM_ID }));
  }

  async #transact(type, actor, decide, tenantScope = null) {
    if (tenantScope && this.#tenantAccessControl) {
      return this.#store.transactWithStreams({
        streamId: STREAM_ID,
        readStreamIds: ['tenancy:global'],
        type,
        actor,
        decide: streams => {
          this.#tenantAccessControl.assertTenantContextInEvents(
            tenantScope, streams['tenancy:global'], {
              tenantId: tenantScope.tenantId, minimumRole: 'member'
            }
          );
          return decide(streams[STREAM_ID]);
        }
      });
    }
    return this.#store.transact({ streamId: STREAM_ID, type, actor, decide });
  }

  async #tenantRead(actor, tenantScope, read) {
    return this.#store.transactWithStreams({
      streamId: STREAM_ID,
      readStreamIds: ['tenancy:global'],
      type: 'tenant.scope_read',
      actor,
      decide: streams => {
        this.#tenantAccessControl.assertTenantContextInEvents(
          tenantScope, streams['tenancy:global'], {
            tenantId: tenantScope.tenantId, minimumRole: 'member'
          }
        );
        return { append: false, value: read(streams[STREAM_ID]) };
      }
    });
  }

  async creditSimulatedBalance(context, currency, amountMinor, reference, tenantContext) {
    if (!this.#allowSimulatedCredits) throw new Error('simulated_credit_disabled');
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext, 'admin');
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency) ||
        !validAmount(amountMinor) || typeof reference !== 'string' ||
        reference.trim().length < 3 || reference.length > 120) {
      throw new Error('invalid_simulated_credit');
    }

    return this.#transact('ledger.simulated_credit', actor, events => {
      const { transactions } = project(events);
      const existing = transactions.find(item => item.reference === reference);
      if (existing) {
        if (existing.accountPrincipalId !== actor.id || (existing.accountTenantId ?? null) !== (tenantScope?.tenantId ?? null) ||
            existing.currency !== currency || existing.amountMinor !== amountMinor) throw new Error('idempotency_conflict');
        return { append: false, value: existing };
      }

      const transaction = {
        id: 'drtx_' + randomUUID(),
        type: 'simulated_credit',
        reference,
        accountPrincipalId: actor.id,
        ...(tenantScope ? { accountTenantId: tenantScope.tenantId } : {}),
        currency,
        amountMinor,
        entries: [
          { account: 'system:simulated_issuance', direction: 'debit', amountMinor },
          { account: tenantScope ? 'tenant:' + tenantScope.tenantId + ':available' : 'principal:' + actor.id + ':available', direction: 'credit', amountMinor }
        ],
        createdAt: this.#clock().toISOString()
      };
      assertBalanced(transaction);
      return { append: true, payload: { transaction }, value: transaction };
    }, tenantScope);
  }

  async fundContract(context, contractId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof contractId !== 'string' || contractId.length > 100) throw new Error('invalid_contract_id');

    return this.#transact('escrow.funded', actor, events => {
      const { contracts, transactions, funding } = project(events);
      const contract = contracts.get(contractId);
      if (!contract) throw new Error('contract_not_found');
      if (contract.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
      this.#assertCustomerTenant(tenantScope, contract);
      const existingFunding = funding.get(contractId);
      if (existingFunding) return { append: false, value: existingFunding.payload.transaction };
      if (contract.status !== 'accepted_pending_funding') throw new Error('contract_not_fundable');

      const { priceMinor, currency } = contract.terms;
      if (!validAmount(priceMinor) || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
        throw new Error('invalid_contract_economics');
      }
      const customerAccount = tenantScope
        ? 'tenant:' + tenantScope.tenantId + ':available'
        : 'principal:' + actor.id + ':available';
      const available = accountBalance(transactions, customerAccount, currency);
      if (available < priceMinor) throw new Error('insufficient_available_balance');

      const transaction = {
        id: 'drtx_' + randomUUID(),
        type: 'task_escrow_funding',
        reference: 'contract:' + contractId,
        contractId,
        accountPrincipalId: actor.id,
        ...(tenantScope ? { accountTenantId: tenantScope.tenantId } : {}),
        currency,
        amountMinor: priceMinor,
        entries: [
          { account: customerAccount, direction: 'debit', amountMinor: priceMinor },
          { account: 'escrow:' + contractId, direction: 'credit', amountMinor: priceMinor }
        ],
        createdAt: this.#clock().toISOString()
      };
      assertBalanced(transaction);
      return { append: true, payload: { contractId, transaction }, value: transaction };
    }, tenantScope);
  }

  async settleAcceptedContract(context, contractId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof contractId !== 'string' || contractId.length > 100) throw new Error('invalid_contract_id');

    return this.#transact('escrow.settled', actor, events => {
      const { contracts, funding, settlements } = project(events);
      const contract = contracts.get(contractId);
      if (!contract) throw new Error('contract_not_found');
      if (contract.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
      this.#assertCustomerTenant(tenantScope, contract);
      const existing = settlements.get(contractId);
      if (existing) return { append: false, value: existing.payload.transaction };
      if (!funding.has(contractId)) throw new Error('contract_not_funded');

      const { priceMinor, currency } = contract.terms;
      const feeBps = contract.terms.platformFeeBps ?? 0;
      if (!validAmount(priceMinor) || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency) ||
          !Number.isSafeInteger(feeBps) || feeBps < 0 || feeBps > 1000) {
        throw new Error('invalid_contract_economics');
      }

      let providerAwardMinor;
      let outcome = 'accepted_delivery';
      if (contract.status === 'delivery_accepted') {
        providerAwardMinor = priceMinor;
      } else if (contract.status === 'dispute_resolved') {
        providerAwardMinor = contract.disputeResolution?.providerAmountMinor;
        outcome = contract.disputeResolution?.outcome ?? 'dispute_resolution';
      } else {
        throw new Error('delivery_or_dispute_resolution_required');
      }
      if (!Number.isSafeInteger(providerAwardMinor) || providerAwardMinor < 0 || providerAwardMinor > priceMinor) {
        throw new Error('invalid_resolution_amount');
      }

      const feeMinor = Number((BigInt(providerAwardMinor) * BigInt(feeBps)) / 10000n);
      const providerNetMinor = providerAwardMinor - feeMinor;
      const customerRefundMinor = priceMinor - providerAwardMinor;
      if (tenantScope && !contract.providerTenantId) throw new Error('contract_provider_tenant_missing');
      const providerAccount = tenantScope
        ? 'tenant:' + contract.providerTenantId + ':available'
        : 'principal:' + contract.providerPrincipalId + ':available';
      const customerAccount = tenantScope
        ? 'tenant:' + tenantScope.tenantId + ':available'
        : 'principal:' + actor.id + ':available';
      const entries = [
        { account: 'escrow:' + contractId, direction: 'debit', amountMinor: priceMinor }
      ];
      if (providerNetMinor > 0) {
        entries.push({
          account: providerAccount,
          direction: 'credit',
          amountMinor: providerNetMinor
        });
      }
      if (feeMinor > 0) entries.push({ account: 'platform:revenue', direction: 'credit', amountMinor: feeMinor });
      if (customerRefundMinor > 0) {
        entries.push({
          account: customerAccount,
          direction: 'credit',
          amountMinor: customerRefundMinor
        });
      }

      const transaction = {
        id: 'drtx_' + randomUUID(),
        type: 'task_escrow_settlement',
        reference: 'settlement:' + contractId,
        contractId,
        outcome,
        accountPrincipalId: actor.id,
        ...(tenantScope ? {
          accountTenantId: tenantScope.tenantId,
          participantTenantIds: [tenantScope.tenantId, contract.providerTenantId]
        } : {}),
        participantPrincipalIds: [actor.id, contract.providerPrincipalId],
        currency,
        amountMinor: priceMinor,
        providerAwardMinor,
        providerAmountMinor: providerNetMinor,
        customerRefundMinor,
        platformFeeMinor: feeMinor,
        platformFeeBps: feeBps,
        entries,
        createdAt: this.#clock().toISOString()
      };
      assertBalanced(transaction);
      return { append: true, payload: { contractId, transaction }, value: transaction };
    }, tenantScope);
  }

  async getAvailableBalance(context, currency, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) throw new Error('invalid_currency');
    const transactions = tenantScope
      ? (await this.#tenantRead(actor, tenantScope, events => project(events))).transactions
      : (await this.#state()).transactions;
    const account = tenantScope
      ? 'tenant:' + tenantScope.tenantId + ':available'
      : 'principal:' + actor.id + ':available';
    return accountBalance(transactions, account, currency);
  }

  async getEscrowBalance(contractId, currency, context, tenantContext) {
    if (typeof contractId !== 'string' || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
      throw new Error('invalid_escrow_query');
    }
    if (this.#tenantAccessControl) {
      const actor = principal(context, { authenticatedOnly: true, clock: this.#clock });
      const tenantScope = await this.#tenantScope(actor, tenantContext);
      const { contracts, transactions } = await this.#tenantRead(
        actor, tenantScope, events => project(events)
      );
      const contract = contracts.get(contractId);
      if (!contract || ![contract.customerPrincipalId, contract.providerPrincipalId].includes(actor.id)) {
        throw new Error('contract_access_denied');
      }
      const expectedTenantId = actor.id === contract.customerPrincipalId
        ? contract.customerTenantId
        : contract.providerTenantId;
      if (expectedTenantId !== tenantScope.tenantId) throw new Error('tenant_scope_mismatch');
      return accountBalance(transactions, 'escrow:' + contractId, currency);
    }
    const { transactions } = await this.#state();
    return accountBalance(transactions, 'escrow:' + contractId, currency);
  }

  async getPlatformRevenue(currency) {
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) throw new Error('invalid_currency');
    const { transactions } = await this.#state();
    return accountBalance(transactions, 'platform:revenue', currency);
  }

  async getTransactions(context, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    const transactions = tenantScope
      ? (await this.#tenantRead(actor, tenantScope, events => project(events))).transactions
      : (await this.#state()).transactions;
    return transactions
      .filter(item => tenantScope
        ? item.accountTenantId === tenantScope.tenantId || item.participantTenantIds?.includes(tenantScope.tenantId)
        : item.accountPrincipalId === actor.id || item.participantPrincipalIds?.includes(actor.id))
      .map(item => {
        const copy = structuredClone(item);
        if (!tenantScope) return copy;

        // A tenant may inspect its own accounting activity without receiving
        // another party's principal ID or the other tenant's internal account.
        delete copy.accountPrincipalId;
        delete copy.participantPrincipalIds;
        if (copy.accountTenantId !== tenantScope.tenantId) delete copy.accountTenantId;
        copy.participantTenantIds = [tenantScope.tenantId];
        copy.entries = copy.entries.map(entry => ({
          ...entry,
          account: entry.account.startsWith('tenant:') &&
            !entry.account.startsWith('tenant:' + tenantScope.tenantId + ':')
            ? 'tenant:counterparty:available'
            : entry.account
        }));
        return copy;
      });
  }
}
