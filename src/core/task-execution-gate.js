import { evaluateTaskCapability } from './task-capabilities.js';

const ACTION_FIELDS = Object.freeze({
  read_resource: new Set(['taskId', 'operation', 'resourceId']),
  write_resource: new Set(['taskId', 'operation', 'resourceId']),
  invoke_tool: new Set(['taskId', 'operation', 'tool']),
  network_request: new Set(['taskId', 'operation', 'host']),
  spend: new Set(['taskId', 'operation', 'amountMinor', 'currency']),
  delegate: new Set(['taskId', 'operation', 'targetAgentId', 'childBudgetMinor'])
});

function validIdentifier(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(value);
}

function validateActionShape(action) {
  if (!action || typeof action !== 'object' || Array.isArray(action) ||
      typeof action.operation !== 'string' || !ACTION_FIELDS[action.operation]) return false;
  const allowed = ACTION_FIELDS[action.operation];
  return Object.keys(action).every(key => allowed.has(key)) &&
    [...allowed].filter(key => key !== 'taskId' && key !== 'operation').every(key => Object.hasOwn(action, key));
}

/**
 * Server-side execution decision gate prototype.
 *
 * The manifest, agent authorization and budget context are loaded through trusted
 * server callbacks. No caller-supplied manifest or budget is accepted. The
 * executor is invoked only for an allow decision; approval_required and deny
 * decisions never call it.
 *
 * This is an in-process primitive, not a sandbox, durable authorization service,
 * atomic spending ledger, SSRF-safe HTTP client or production execution runtime.
 */
export class TaskExecutionGate {
  constructor({ loadManifest, authorizeAgent, loadUsage, executor, clock = () => new Date() } = {}) {
    if (typeof loadManifest !== 'function' ||
        typeof authorizeAgent !== 'function' ||
        typeof loadUsage !== 'function' ||
        typeof executor !== 'function' ||
        typeof clock !== 'function') {
      throw new TypeError('invalid_task_execution_gate_configuration');
    }
    this.loadManifest = loadManifest;
    this.authorizeAgent = authorizeAgent;
    this.loadUsage = loadUsage;
    this.executor = executor;
    this.clock = clock;
  }

  async execute({ taskId, agentId, action } = {}) {
    if (!validIdentifier(taskId) || !validIdentifier(agentId) ||
        !validateActionShape(action) || action.taskId !== taskId) {
      return { status: 'denied', reason: 'invalid_or_mismatched_request' };
    }

    const manifest = await this.loadManifest(taskId);
    if (!manifest || manifest.taskId !== taskId) {
      return { status: 'denied', reason: 'trusted_manifest_not_found' };
    }

    const authorized = await this.authorizeAgent({ taskId, agentId, manifestId: manifest.id });
    if (authorized !== true) {
      return { status: 'denied', reason: 'agent_not_authorized_for_task' };
    }

    const usage = await this.loadUsage({ taskId, manifestId: manifest.id });
    if (!usage || !Number.isSafeInteger(usage.spentMinor) || usage.spentMinor < 0 ||
        !Number.isInteger(usage.delegationDepth) || usage.delegationDepth < 0) {
      return { status: 'denied', reason: 'trusted_usage_context_unavailable' };
    }

    const decision = evaluateTaskCapability(manifest, action, {
      now: this.clock(),
      spentMinor: usage.spentMinor,
      delegationDepth: usage.delegationDepth
    });
    if (decision.decision !== 'allow') {
      return { status: decision.decision === 'approval_required' ? 'pending_approval' : 'denied', reason: decision.reason };
    }

    const result = await this.executor({
      taskId,
      agentId,
      action: structuredClone(action),
      manifestId: manifest.id
    });
    return { status: 'executed', result };
  }
}
