import { randomUUID } from 'node:crypto';
import { validateText } from './policy.js';

const STREAM_ID = 'economy:global';

function principal(context) {
  if (!context || context.type !== 'principal' || typeof context.id !== 'string' || context.id.trim().length < 3) {
    throw new Error('authenticated_principal_required');
  }
  return { type: 'principal', id: context.id };
}

function project(events) {
  const tasks = new Map();
  const contracts = new Map();
  const deliveries = new Map();
  for (const event of events) {
    const data = event.payload;
    if (event.type === 'task.created') tasks.set(data.task.id, data.task);
    if (event.type === 'task.contract_formed') {
      contracts.set(data.contract.id, data.contract);
      tasks.set(data.taskId, { ...tasks.get(data.taskId), status: 'contracted', contractId: data.contract.id });
    }
    if (event.type === 'escrow.funded') {
      const contract = contracts.get(data.contractId);
      const task = contract
        ? tasks.get(contract.taskId)
        : [...tasks.values()].find(item => item.contractId === data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'funded' });
      if (task) tasks.set(task.id, { ...task, status: 'funded' });
    }
    if (event.type === 'task.delivery_submitted') {
      deliveries.set(data.delivery.id, data.delivery);
      const task = tasks.get(data.taskId);
      if (task) tasks.set(task.id, { ...task, status: 'submitted', deliveryId: data.delivery.id });
    }
    if (event.type === 'task.delivery_revision_requested') {
      const task = tasks.get(data.taskId);
      const delivery = deliveries.get(data.deliveryId);
      if (task) tasks.set(task.id, { ...task, status: 'in_progress', revisionCount: data.revisionCount });
      if (delivery) deliveries.set(delivery.id, { ...delivery, status: 'revision_requested', revisionReason: data.reason });
    }
    if (event.type === 'task.delivery_accepted') {
      const task = tasks.get(data.taskId);
      const delivery = deliveries.get(data.deliveryId);
      if (task) tasks.set(task.id, { ...task, status: 'accepted', acceptedAt: event.at });
      if (delivery) deliveries.set(delivery.id, { ...delivery, status: 'accepted', acceptedAt: event.at });
      const contract = contracts.get(data.contractId);
      if (contract) contracts.set(contract.id, { ...contract, status: 'delivery_accepted' });
    }
  }
  return { tasks, contracts, deliveries };
}

/** Delivery evidence is referenced, not fetched or treated as cryptographic proof. */
export class TaskDelivery {
  #store;
  #clock;

  constructor({ eventStore, clock = () => new Date() } = {}) {
    if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.read !== 'function') {
      throw new TypeError('event_store_required');
    }
    if (typeof clock !== 'function') throw new TypeError('invalid_delivery_configuration');
    this.#store = eventStore;
    this.#clock = clock;
  }

  async #state() {
    return project(await this.#store.read({ streamId: STREAM_ID }));
  }

  async #append(type, actor, payload) {
    const version = await this.#store.streamVersion(STREAM_ID);
    return this.#store.append({ streamId: STREAM_ID, expectedVersion: version, type, actor, payload });
  }

  async submitDelivery(context, taskId, input) {
    const actor = principal(context);
    if (!validateText(taskId, 80) || !input || !validateText(input.summary, 3000)) {
      throw new Error('invalid_delivery');
    }
    if (!Array.isArray(input.evidenceRefs) || input.evidenceRefs.length < 1 ||
        input.evidenceRefs.length > 10 || input.evidenceRefs.some(ref => !validateText(ref, 2048))) {
      throw new Error('invalid_delivery_evidence');
    }
    const { tasks, contracts, deliveries } = await this.#state();
    const task = tasks.get(taskId);
    if (!task || !task.contractId) throw new Error('task_contract_not_found');
    const contract = contracts.get(task.contractId);
    if (contract.providerPrincipalId !== actor.id) throw new Error('provider_authorization_required');
    if (!['funded', 'in_progress'].includes(task.status)) throw new Error('task_not_deliverable:' + task.status);
    const prior = task.deliveryId ? deliveries.get(task.deliveryId) : null;
    const revisionCount = task.revisionCount ?? 0;
    const delivery = {
      id: 'drd_' + randomUUID(),
      taskId,
      contractId: contract.id,
      providerPrincipalId: actor.id,
      revision: revisionCount + 1,
      summary: input.summary.trim(),
      evidenceRefs: input.evidenceRefs.map(ref => ref.trim()),
      status: 'submitted',
      submittedAt: this.#clock().toISOString()
    };
    if (prior && prior.status === 'submitted') throw new Error('delivery_already_submitted');
    await this.#append('task.delivery_submitted', actor, { taskId, delivery });
    return structuredClone(delivery);
  }

  async requestRevision(context, taskId, reason) {
    const actor = principal(context);
    if (!validateText(taskId, 80) || !validateText(reason, 1000)) throw new Error('invalid_revision_request');
    const { tasks, contracts, deliveries } = await this.#state();
    const task = tasks.get(taskId);
    if (!task || !task.contractId) throw new Error('task_contract_not_found');
    if (task.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
    if (task.status !== 'submitted' || !task.deliveryId) throw new Error('delivery_not_reviewable');
    const revisionCount = task.revisionCount ?? 0;
    if (revisionCount >= 2) throw new Error('revision_limit_reached');
    const delivery = deliveries.get(task.deliveryId);
    await this.#append('task.delivery_revision_requested', actor, {
      taskId,
      contractId: contracts.get(task.contractId).id,
      deliveryId: delivery.id,
      reason: reason.trim(),
      revisionCount: revisionCount + 1
    });
    return { taskId, status: 'in_progress', revisionCount: revisionCount + 1 };
  }

  async acceptDelivery(context, taskId) {
    const actor = principal(context);
    if (!validateText(taskId, 80)) throw new Error('invalid_task_id');
    const { tasks, contracts, deliveries } = await this.#state();
    const task = tasks.get(taskId);
    if (!task || !task.contractId) throw new Error('task_contract_not_found');
    if (task.customerPrincipalId !== actor.id) throw new Error('customer_authorization_required');
    if (task.status !== 'submitted' || !task.deliveryId) throw new Error('delivery_not_reviewable');
    const delivery = deliveries.get(task.deliveryId);
    const contract = contracts.get(task.contractId);
    await this.#append('task.delivery_accepted', actor, {
      taskId,
      contractId: contract.id,
      deliveryId: delivery.id
    });
    return { ...delivery, status: 'accepted', acceptedAt: this.#clock().toISOString() };
  }

  async getTask(taskId) {
    const { tasks, contracts, deliveries } = await this.#state();
    const task = tasks.get(taskId);
    if (!task) return null;
    return {
      ...structuredClone(task),
      contract: task.contractId ? structuredClone(contracts.get(task.contractId)) : null,
      delivery: task.deliveryId ? structuredClone(deliveries.get(task.deliveryId)) : null
    };
  }
}
