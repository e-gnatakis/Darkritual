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
