/** DARK RITUAL MODULE
 * Local double-entry accounting simulation for task reservations and settlement. Balances are test values only; no real asset, custody or blockchain transaction is involved.
 */
import { randomUUID } from 'node:crypto';
import { requirePrincipalContext } from './principal-context.js';
import { createTenantMutationGuard } from './tenant-access-control.js';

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

  #assertContractPartyTenant(scope, contract) {
    if (!scope) return;
    const expectedTenantId = scope.tenantId === contract.customerTenantId ||
      scope.tenantId === contract.providerTenantId ? scope.tenantId : null;
    if (!expectedTenantId) throw new Error('tenant_scope_mismatch');
  }

  #availableAccount(actor, scope) {
    return scope ? 'tenant:' + scope.tenantId + ':available'
      : 'principal:' + actor.id + ':available';
  }

  async #state(tenantContext = null, actor = null) {
    const guard = tenantContext && actor && this.#tenantAccessControl
      ? createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock })
      : undefined;
    return project(await this.#store.read({
      streamId: STREAM_ID,
      ...(guard ? { guard, guardStreams: ['tenancy:global'] } : {})
    }));
  }

  async #transact(type, actor, decide, tenantContext = null) {
    const guard = tenantContext && this.#tenantAccessControl
      ? createTenantMutationGuard(tenantContext, { principalId: actor.id, clock: this.#clock })
      : undefined;
    return this.#store.transact({
      streamId: STREAM_ID, type, actor, decide,
      ...(guard ? { guard, guardStreams: ['tenancy:global'] } : {})
    });
  }

  async creditSimulatedBalance(context, currency, amountMinor, reference, tenantContext) {
    if (!this.#allowSimulatedCredits) throw new Error('simulated_credit_disabled');
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency) ||
        !validAmount(amountMinor) || typeof reference !== 'string' ||
        reference.trim().length < 3 || reference.length > 120) {
      throw new Error('invalid_simulated_credit');
    }

    return this.#transact('ledger.simulated_credit', actor, events => {
      const { transactions } = project(events);
      const existing = transactions.find(item => item.reference === reference);
      if (existing) {
        if (existing.accountPrincipalId !== actor.id || existing.currency !== currency ||
            existing.amountMinor !== amountMinor || (existing.tenantId ?? null) !== (tenantScope?.tenantId ?? null)) {
          throw new Error('idempotency_conflict');
        }
        return { append: false, value: existing };
      }

      const transaction = {
        id: 'drtx_' + randomUUID(),
        type: 'simulated_credit',
        reference,
        accountPrincipalId: actor.id,
        ...(tenantScope ? { tenantId: tenantScope.tenantId, participantTenantIds: [tenantScope.tenantId] } : {}),
        currency,
        amountMinor,
        entries: [
          { account: 'system:simulated_issuance', direction: 'debit', amountMinor },
          { account: this.#availableAccount(actor, tenantScope), direction: 'credit', amountMinor }
        ],
        createdAt: this.#clock().toISOString()
      };
      assertBalanced(transaction);
      return { append: true, payload: { transaction }, value: transaction };
    }, tenantContext);
  }

  async fundContract(context, contractId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof contractId !== 'string' || contractId.length > 100) throw new Error('invalid_contract_id');

    return this.#transact('escrow.funded', actor, events => {
      const { contracts, transactions, funding } = project(events);
      const contract = contracts.get(contractId);
      if (!contract) throw new Error('contract_not_found');
      if (tenantScope) {
        if (!contract.customerTenantId || contract.customerTenantId !== tenantScope.tenantId) {
          throw new Error('tenant_scope_mismatch');
        }
      } else if (contract.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
      const existingFunding = funding.get(contractId);
      if (existingFunding) return { append: false, value: existingFunding.payload.transaction };
      if (contract.status !== 'accepted_pending_funding') throw new Error('contract_not_fundable');

      const { priceMinor, currency } = contract.terms;
      if (!validAmount(priceMinor) || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
        throw new Error('invalid_contract_economics');
      }
      const available = accountBalance(transactions, this.#availableAccount(actor, tenantScope), currency);
      if (available < priceMinor) throw new Error('insufficient_available_balance');

      const transaction = {
        id: 'drtx_' + randomUUID(),
        type: 'task_escrow_funding',
        reference: 'contract:' + contractId,
        contractId,
        accountPrincipalId: actor.id,
        ...(tenantScope ? {
          tenantId: tenantScope.tenantId,
          participantTenantIds: [contract.customerTenantId, contract.providerTenantId].filter(Boolean)
        } : {}),
        currency,
        amountMinor: priceMinor,
        entries: [
          { account: this.#availableAccount(actor, tenantScope), direction: 'debit', amountMinor: priceMinor },
          { account: 'escrow:' + contractId, direction: 'credit', amountMinor: priceMinor }
        ],
        createdAt: this.#clock().toISOString()
      };
      assertBalanced(transaction);
      return { append: true, payload: { contractId, transaction }, value: transaction };
    }, tenantContext);
  }

  async settleAcceptedContract(context, contractId, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof contractId !== 'string' || contractId.length > 100) throw new Error('invalid_contract_id');

    return this.#transact('escrow.settled', actor, events => {
      const { contracts, funding, settlements } = project(events);
      const contract = contracts.get(contractId);
      if (!contract) throw new Error('contract_not_found');
      if (tenantScope) {
        if (!contract.customerTenantId || contract.customerTenantId !== tenantScope.tenantId) {
          throw new Error('tenant_scope_mismatch');
        }
      } else if (contract.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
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
      const entries = [
        { account: 'escrow:' + contractId, direction: 'debit', amountMinor: priceMinor }
      ];
      if (providerNetMinor > 0) {
        entries.push({
          account: tenantScope && contract.providerTenantId
            ? 'tenant:' + contract.providerTenantId + ':available'
            : 'principal:' + contract.providerPrincipalId + ':available',
          direction: 'credit',
          amountMinor: providerNetMinor
        });
      }
      if (feeMinor > 0) entries.push({ account: 'platform:revenue', direction: 'credit', amountMinor: feeMinor });
      if (customerRefundMinor > 0) {
        entries.push({
          account: this.#availableAccount(actor, tenantScope),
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
        participantPrincipalIds: [actor.id, contract.providerPrincipalId],
        ...(tenantScope ? {
          tenantId: tenantScope.tenantId,
          participantTenantIds: [contract.customerTenantId, contract.providerTenantId].filter(Boolean)
        } : {}),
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
    }, tenantContext);
  }

  async getAvailableBalance(context, currency, tenantContext) {
    const actor = principal(context, { authenticatedOnly: this.#requireAuthenticatedPrincipalContext, clock: this.#clock });
    const tenantScope = await this.#tenantScope(actor, tenantContext);
    if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) throw new Error('invalid_currency');
    const { transactions } = await this.#state(tenantScope ? tenantContext : null, actor);
    return accountBalance(transactions, this.#availableAccount(actor, tenantScope), currency);
  }

  async getEscrowBalance(contractId, currency, context, tenantContext) {
    let tenantScope = null;
    if (this.#tenantAccessControl) {
      const actor = principal(context, { authenticatedOnly: true, clock: this.#clock });
      tenantScope = await this.#tenantScope(actor, tenantContext);
    }
    if (typeof contractId !== 'string' || typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
      throw new Error('invalid_escrow_query');
    }
    const { contracts, transactions } = await this.#state(tenantScope ? tenantContext : null, this.#tenantAccessControl ? principal(context, { authenticatedOnly: true, clock: this.#clock }) : null);
    if (tenantScope) {
      const contract = contracts.get(contractId);
      if (!contract) throw new Error('contract_not_found');
      this.#assertContractPartyTenant(tenantScope, contract);
    }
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
    const { transactions } = await this.#state(tenantScope ? tenantContext : null, actor);
    return transactions
      .filter(item => tenantScope
        ? item.tenantId === tenantScope.tenantId || item.participantTenantIds?.includes(tenantScope.tenantId)
        : item.accountPrincipalId === actor.id || item.participantPrincipalIds?.includes(actor.id))
      .map(item => {
        const copy = structuredClone(item);
        if (tenantScope) {
          // Tenant-facing statements must not disclose principal IDs or
          // counterparty tenant/account identifiers.
          delete copy.accountPrincipalId;
          delete copy.participantPrincipalIds;
          if (copy.tenantId !== tenantScope.tenantId) delete copy.tenantId;
          copy.participantTenantIds = [tenantScope.tenantId];
          copy.entries = copy.entries.map(entry => ({
            ...entry,
            account: entry.account.startsWith('tenant:') &&
              !entry.account.startsWith('tenant:' + tenantScope.tenantId + ':')
              ? 'tenant:counterparty:available'
              : entry.account
          }));
        }
        return copy;
      });
  }
}
