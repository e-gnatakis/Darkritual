/** DARK RITUAL MODULE
 * In-process task execution decision gate. Trusted callbacks supply authorization and usage state; this is not a process, filesystem or network sandbox.
 */
import { evaluateTaskCapability } from './task-capabilities.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const TOOL_PATTERN = /^[a-z][a-z0-9_.-]{1,79}$/;
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const CURRENCY_PATTERN = /^[A-Z][A-Z0-9._-]{1,15}$/;

const ACTION_FIELDS = Object.freeze({
  read_resource: new Set(['taskId', 'operation', 'resourceId']),
  write_resource: new Set(['taskId', 'operation', 'resourceId']),
  invoke_tool: new Set(['taskId', 'operation', 'tool']),
  network_request: new Set(['taskId', 'operation', 'host']),
  spend: new Set(['taskId', 'operation', 'amountMinor', 'currency']),
  delegate: new Set(['taskId', 'operation', 'targetAgentId', 'childBudgetMinor'])
});

/**
 * Read a plain data object without invoking getters. Reject accessors, symbols,
 * inherited properties and unexpected/non-enumerable fields at the trust edge.
 */
function readPlainDataObject(value, allowedFields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;

  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string' || !allowedFields.has(key))) return null;

  const descriptors = Object.getOwnPropertyDescriptors(value);
  const output = Object.create(null);
  for (const key of keys) {
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) return null;
    output[key] = descriptor.value;
  }
  return output;
}

function normalizeAction(action) {
  try {
    const basic = readPlainDataObject(action, new Set([
      'taskId', 'operation', 'resourceId', 'tool', 'host',
      'amountMinor', 'currency', 'targetAgentId', 'childBudgetMinor', 'actionId'
    ]));
    if (!basic || typeof basic.operation !== 'string' || !ACTION_FIELDS[basic.operation]) return null;

    const expected = ACTION_FIELDS[basic.operation];
    const keys = Object.keys(basic);
    const hasActionId = Object.hasOwn(basic, 'actionId');
    if (keys.length !== expected.size + (hasActionId ? 1 : 0) ||
        keys.some(key => !expected.has(key) && key !== 'actionId') ||
        typeof basic.taskId !== 'string' || !IDENTIFIER_PATTERN.test(basic.taskId) ||
        (hasActionId && (typeof basic.actionId !== 'string' || !IDENTIFIER_PATTERN.test(basic.actionId)))) return null;

    switch (basic.operation) {
      case 'read_resource':
      case 'write_resource':
        if (typeof basic.resourceId !== 'string' || !IDENTIFIER_PATTERN.test(basic.resourceId)) return null;
        break;
      case 'invoke_tool':
        if (typeof basic.tool !== 'string' || !TOOL_PATTERN.test(basic.tool)) return null;
        break;
      case 'network_request':
        if (typeof basic.host !== 'string' || !DOMAIN_PATTERN.test(basic.host)) return null;
        break;
      case 'spend':
        if (!Number.isSafeInteger(basic.amountMinor) || basic.amountMinor <= 0 ||
            typeof basic.currency !== 'string' || !CURRENCY_PATTERN.test(basic.currency)) return null;
        break;
      case 'delegate':
        if (typeof basic.targetAgentId !== 'string' || !IDENTIFIER_PATTERN.test(basic.targetAgentId) ||
            !Number.isSafeInteger(basic.childBudgetMinor) || basic.childBudgetMinor <= 0) return null;
        break;
    }
    return basic;
  } catch {
    // Proxies and hostile property descriptors must not escape the trust boundary.
    return null;
  }
}

/**
 * Server-side execution decision gate prototype.
 *
 * The manifest, agent authorization and budget context are loaded through trusted
 * server callbacks. No caller-supplied manifest or budget is accepted. The
 * executor is invoked only for an allow decision; deny and approval_required
 * decisions never call it.
 *
 * This is an in-process primitive, not a sandbox, durable authorization service,
 * production execution runtime. Mandate reservations are not auto-finalized: the host
 * must reconcile evidence and commit/release them after the execution outcome is known.
 */
export class TaskExecutionGate {
  constructor({ loadManifest, authorizeAgent, loadUsage, executor, authorizeMandateAction = null, clock = () => new Date() } = {}) {
    if (typeof loadManifest !== 'function' ||
        typeof authorizeAgent !== 'function' ||
        typeof loadUsage !== 'function' ||
        typeof executor !== 'function' ||
        (authorizeMandateAction !== null && typeof authorizeMandateAction !== 'function') ||
        typeof clock !== 'function') {
      throw new TypeError('invalid_task_execution_gate_configuration');
    }
    this.loadManifest = loadManifest;
    this.authorizeAgent = authorizeAgent;
    this.loadUsage = loadUsage;
    this.executor = executor;
    this.authorizeMandateAction = authorizeMandateAction;
    this.clock = clock;
  }

  async execute(request = {}) {
    let input;
    try {
      input = readPlainDataObject(request, new Set(['taskId', 'agentId', 'action']));
    } catch {
      input = null;
    }
    if (!input || Object.keys(input).length !== 3 ||
        typeof input.taskId !== 'string' || !IDENTIFIER_PATTERN.test(input.taskId) ||
        typeof input.agentId !== 'string' || !IDENTIFIER_PATTERN.test(input.agentId)) {
      return { status: 'denied', reason: 'invalid_or_mismatched_request' };
    }

    const action = normalizeAction(input.action);
    if (!action || action.taskId !== input.taskId) {
      return { status: 'denied', reason: 'invalid_or_mismatched_request' };
    }

    let manifest;
    let authorized;
    let usage;
    let now;
    try {
      manifest = await this.loadManifest(input.taskId);
      if (!manifest || manifest.taskId !== input.taskId) {
        return { status: 'denied', reason: 'trusted_manifest_not_found' };
      }

      authorized = await this.authorizeAgent({
        taskId: input.taskId,
        agentId: input.agentId,
        manifestId: manifest.id
      });
      if (authorized !== true) {
        return { status: 'denied', reason: 'agent_not_authorized_for_task' };
      }

      usage = await this.loadUsage({ taskId: input.taskId, manifestId: manifest.id });
      if (!usage || !Number.isSafeInteger(usage.spentMinor) || usage.spentMinor < 0 ||
          !Number.isInteger(usage.delegationDepth) || usage.delegationDepth < 0) {
        return { status: 'denied', reason: 'trusted_usage_context_unavailable' };
      }
      now = this.clock();
    } catch {
      // Infrastructure failure is a denial, never a permissive fallback.
      return { status: 'denied', reason: 'trusted_context_unavailable' };
    }

    let decision;
    try {
      decision = evaluateTaskCapability(manifest, action, {
        now,
        spentMinor: usage.spentMinor,
        delegationDepth: usage.delegationDepth
      });
    } catch {
      // Malformed persisted policy data must never bypass the execution gate.
      return { status: 'denied', reason: 'capability_evaluation_failed' };
    }
    if (!decision || !['allow', 'deny', 'approval_required'].includes(decision.decision)) {
      return { status: 'denied', reason: 'capability_evaluation_failed' };
    }
    let mandateReservationId = null;
    if (decision.decision !== 'allow') {
      const mandateEligible = decision.decision === 'approval_required' &&
        action.operation === 'spend' && this.authorizeMandateAction !== null;
      if (!mandateEligible) {
        return {
          status: decision.decision === 'approval_required' ? 'pending_approval' : 'denied',
          reason: decision.reason
        };
      }
      if (!action.actionId) {
        return { status: 'pending_approval', reason: 'mandate_action_id_required' };
      }

      let authorization;
      try {
        authorization = await this.authorizeMandateAction({
          taskId: input.taskId,
          agentId: input.agentId,
          manifestId: manifest.id,
          contractId: manifest.contractId,
          action
        });
      } catch {
        return { status: 'denied', reason: 'mandate_authorization_unavailable' };
      }
      let reservation;
      try {
        reservation = readPlainDataObject(authorization, new Set(['status', 'reservationId']));
      } catch {
        return { status: 'denied', reason: 'mandate_authorization_denied' };
      }
      if (!reservation || reservation.status !== 'reserved' ||
          typeof reservation.reservationId !== 'string' ||
          !IDENTIFIER_PATTERN.test(reservation.reservationId)) {
        return { status: 'denied', reason: 'mandate_authorization_denied' };
      }
      mandateReservationId = reservation.reservationId;
    }

    try {
      const result = await this.executor({
        taskId: input.taskId,
        agentId: input.agentId,
        action,
        manifestId: manifest.id,
        ...(mandateReservationId ? { mandateReservationId } : {})
      });
      return {
        status: 'executed',
        result,
        ...(mandateReservationId ? { mandateReservationId } : {})
      };
    } catch {
      // The executor may have performed a side effect before failing. Never
      // imply that retrying is safe or that the operation definitely did not run.
      // Keep any mandate reservation for explicit reconciliation: releasing it
      // here could permit a duplicate spend when the outcome is actually unknown.
      return {
        status: 'execution_failed',
        reason: 'executor_failed',
        outcome: 'unknown',
        ...(mandateReservationId ? { mandateReservationId } : {})
      };
    }
  }
}
