/**
 * Filter an append-only economy journal to events a principal is authorized to inspect.
 * A principal can inspect its own actions and all events for tasks where it is the
 * customer or a contracted provider. Public task discovery is a separate redacted view.
 */
export function filterPrincipalHistory(events, principalId) {
  if (!Array.isArray(events) || typeof principalId !== 'string' || principalId.trim().length < 3) {
    throw new Error('invalid_history_scope');
  }

  const taskIds = new Set();
  const contractTasks = new Map();

  for (const event of events) {
    const data = event?.payload ?? {};
    if (event.type === 'task.created' && data.task?.customerPrincipalId === principalId) {
      taskIds.add(data.task.id);
    }
    if (event.type === 'task.contract_formed' && data.contract) {
      contractTasks.set(data.contract.id, data.contract.taskId);
      if ([data.contract.customerPrincipalId, data.contract.providerPrincipalId].includes(principalId)) {
        taskIds.add(data.contract.taskId);
      }
    }
  }

  return events.filter(event => {
    if (event.actor?.id === principalId) return true;
    const data = event.payload ?? {};
    const taskId = data.taskId ?? data.task?.id ?? data.offer?.taskId ??
      data.delivery?.taskId ?? data.dispute?.taskId;
    const contractId = data.contractId ?? data.contract?.id ?? data.transaction?.contractId;
    return (typeof taskId === 'string' && taskIds.has(taskId)) ||
      (typeof contractId === 'string' && taskIds.has(contractTasks.get(contractId)));
  }).map(event => structuredClone(event));
}
