/** DARK RITUAL MODULE
 * Principal-scoped projection of economy journal events. Call only with an authenticated principal ID; it controls private task and offer history visibility.
 */
/**
 * Filter an append-only economy journal to events a principal is authorized to inspect.
 * Customers see all offers on their tasks; providers see only their own offers.
 * Task events are visible to the customer and contracted provider. Public discovery is separate.
 */
export function filterPrincipalHistory(events, principalId) {
  if (!Array.isArray(events) || typeof principalId !== 'string' || principalId.trim().length < 3) {
    throw new Error('invalid_history_scope');
  }

  const customerTaskIds = new Set();
  const providerTaskIds = new Set();
  const contractTasks = new Map();
  const offerOwners = new Map();

  for (const event of events) {
    const data = event?.payload ?? {};
    if (event.type === 'task.created' && data.task?.customerPrincipalId === principalId) {
      customerTaskIds.add(data.task.id);
    }
    if (event.type === 'offer.submitted' && data.offer?.id) {
      offerOwners.set(data.offer.id, data.offer.providerPrincipalId);
    }
    if (event.type === 'task.contract_formed' && data.contract) {
      contractTasks.set(data.contract.id, data.contract.taskId);
      if (data.contract.customerPrincipalId === principalId) customerTaskIds.add(data.contract.taskId);
      if (data.contract.providerPrincipalId === principalId) providerTaskIds.add(data.contract.taskId);
    }
  }

  const taskIds = new Set([...customerTaskIds, ...providerTaskIds]);
  return events.filter(event => {
    const data = event?.payload ?? {};
    if (['offer.submitted', 'offer.withdrawn', 'offer.rejected'].includes(event.type)) {
      if (customerTaskIds.has(data.offer?.taskId ?? data.taskId)) return true;
      const offerId = data.offer?.id ?? data.offerId;
      return typeof offerId === 'string' && offerOwners.get(offerId) === principalId;
    }
    if (event.actor?.id === principalId) return true;
    const taskId = data.taskId ?? data.task?.id ?? data.offer?.taskId ??
      data.delivery?.taskId ?? data.dispute?.taskId;
    const contractId = data.contractId ?? data.contract?.id ?? data.transaction?.contractId;
    return (typeof taskId === 'string' && taskIds.has(taskId)) ||
      (typeof contractId === 'string' && taskIds.has(contractTasks.get(contractId)));
  }).map(event => structuredClone(event));
}


/**
 * Filter economy history to one tenant's authorized marketplace relationships.
 * Customer tenants see every offer on their own tasks; provider tenants see
 * only their own offers and task activity after a contract is formed.
 * Membership authentication must happen before calling this pure projection.
 */
export function filterTenantHistory(events, tenantId) {
  if (!Array.isArray(events) || typeof tenantId !== 'string' ||
      !/^ten_[a-f0-9]{32}$/.test(tenantId)) {
    throw new Error('invalid_history_scope');
  }

  const customerTaskIds = new Set();
  const providerTaskIds = new Set();
  const customerTenantByTask = new Map();
  const contractTenantIds = new Map();
  const offerOwners = new Map();
  const agentTenants = new Map();
  const listingTenants = new Map();

  for (const event of events) {
    const data = event?.payload ?? {};
    if (event.type === 'task.created' && data.task?.id) {
      customerTenantByTask.set(data.task.id, data.task.customerTenantId ?? data.task.tenantId ?? null);
      if (data.task.customerTenantId === tenantId || data.task.tenantId === tenantId) {
        customerTaskIds.add(data.task.id);
      }
    }
    if (event.type === 'offer.submitted' && data.offer?.id) {
      offerOwners.set(data.offer.id, {
        taskId: data.offer.taskId,
        providerTenantId: data.offer.providerTenantId ?? data.offer.tenantId ?? null
      });
    }
    if (event.type === 'task.contract_formed' && data.contract) {
      const contract = data.contract;
      contractTenantIds.set(contract.id, [
        contract.customerTenantId ?? null,
        contract.providerTenantId ?? null
      ]);
      if (contract.customerTenantId === tenantId) customerTaskIds.add(contract.taskId);
      if (contract.providerTenantId === tenantId) providerTaskIds.add(contract.taskId);
    }
    if (event.type === 'agent.registered' && data.agent?.id) {
      agentTenants.set(data.agent.id, data.agent.tenantId ?? null);
    }
    if (event.type === 'listing.published' && data.listing?.id) {
      listingTenants.set(data.listing.id, data.listing.tenantId ?? null);
    }
  }

  return events.filter(event => {
    const data = event?.payload ?? {};
    const taskId = data.taskId ?? data.task?.id ?? data.offer?.taskId ??
      data.delivery?.taskId ?? data.dispute?.taskId;
    const contractId = data.contractId ?? data.contract?.id ?? data.transaction?.contractId;
    const offerId = data.offer?.id ?? data.offerId;
    const listingId = data.listing?.id ?? data.listingId;
    const agentId = data.agent?.id ?? data.agentId;

    // Public-to-contract-party ledger records may explicitly name both parties.
    const transactionTenants = data.transaction?.participantTenantIds ?? [];
    if (data.tenantId === tenantId || data.agent?.tenantId === tenantId ||
        data.listing?.tenantId === tenantId ||
        data.task?.customerTenantId === tenantId ||
        data.offer?.providerTenantId === tenantId ||
        data.contract?.customerTenantId === tenantId ||
        data.contract?.providerTenantId === tenantId ||
        data.delivery?.providerTenantId === tenantId ||
        data.dispute?.customerTenantId === tenantId ||
        data.dispute?.providerTenantId === tenantId ||
        data.transaction?.tenantId === tenantId ||
        transactionTenants.includes(tenantId)) return true;

    if (event.type === 'task.created') {
      // The original task event may contain customer-only details. Providers
      // receive a public discovery projection until a contract is formed.
      return data.task?.customerTenantId === tenantId || data.task?.tenantId === tenantId;
    }

    if (event.type === 'offer.submitted' || event.type === 'offer.withdrawn' ||
        event.type === 'offer.rejected') {
      if (typeof taskId === 'string' && customerTaskIds.has(taskId)) return true;
      const owner = typeof offerId === 'string' ? offerOwners.get(offerId) : null;
      return owner?.providerTenantId === tenantId;
    }

    if (typeof taskId === 'string' &&
        (customerTaskIds.has(taskId) || providerTaskIds.has(taskId))) return true;
    if (typeof contractId === 'string' &&
        contractTenantIds.get(contractId)?.includes(tenantId)) return true;
    if (typeof agentId === 'string' && agentTenants.get(agentId) === tenantId) return true;
    if (typeof listingId === 'string' && listingTenants.get(listingId) === tenantId) return true;

    // Agent/listing lifecycle events may carry only the target ID and the actor.
    return false;
  }).map(event => structuredClone(event));
}
