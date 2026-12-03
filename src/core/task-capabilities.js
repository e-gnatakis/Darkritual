/** DARK RITUAL MODULE
 * Task-scoped capability manifest construction and policy evaluation. Manifests are unsigned policy data and do not provide a sandbox or production authorization service.
 */
import { randomUUID } from 'node:crypto';

const OPERATIONS = new Set([
  'read_resource',
  'write_resource',
  'invoke_tool',
  'network_request',
  'spend',
  'delegate'
]);
const CURRENCY_PATTERN = /^[A-Z][A-Z0-9._-]{1,15}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const TOOL_PATTERN = /^[a-z][a-z0-9_.-]{1,79}$/;
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function uniqueStrings(value, pattern, field, max = 64) {
  if (!Array.isArray(value) || value.length > max) throw new Error('invalid_capability_manifest:' + field);
  const normalized = value.map(item => {
    const matches = typeof pattern === 'function' ? pattern(item) : pattern.test(item);
    if (typeof item !== 'string' || !matches) {
      throw new Error('invalid_capability_manifest:' + field);
    }
    return item;
  });
  if (new Set(normalized).size !== normalized.length) {
    throw new Error('invalid_capability_manifest:' + field + '_duplicate');
  }
  return normalized;
}

function validDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      manifest.schema !== 'dark-ritual.task-capability.v1' ||
      typeof manifest.id !== 'string' || !IDENTIFIER_PATTERN.test(manifest.id) ||
      typeof manifest.taskId !== 'string' || !IDENTIFIER_PATTERN.test(manifest.taskId) ||
      typeof manifest.contractId !== 'string' || !IDENTIFIER_PATTERN.test(manifest.contractId) ||
      manifest.status !== 'active' && manifest.status !== 'revoked' ||
      !Array.isArray(manifest.allowedOperations) || manifest.allowedOperations.length === 0 ||
      manifest.allowedOperations.some(item => !OPERATIONS.has(item)) ||
      !Array.isArray(manifest.allowedTools) || manifest.allowedTools.some(item => typeof item !== 'string' || !TOOL_PATTERN.test(item)) ||
      !Array.isArray(manifest.allowedResources) || manifest.allowedResources.some(item => typeof item !== 'string' || !IDENTIFIER_PATTERN.test(item)) ||
      !Array.isArray(manifest.allowedDomains) || manifest.allowedDomains.some(item => typeof item !== 'string' || !DOMAIN_PATTERN.test(item)) ||
      !Array.isArray(manifest.allowedSubcontractorAgentIds) ||
      manifest.allowedSubcontractorAgentIds.some(item => typeof item !== 'string' || !IDENTIFIER_PATTERN.test(item)) ||
      !Number.isSafeInteger(manifest.maxSpendMinor) || manifest.maxSpendMinor < 0 ||
      typeof manifest.currency !== 'string' || !CURRENCY_PATTERN.test(manifest.currency) ||
      !Number.isInteger(manifest.maxDelegationDepth) || ![0, 1].includes(manifest.maxDelegationDepth) ||
      !Array.isArray(manifest.approvalRequiredOperations) ||
      manifest.approvalRequiredOperations.some(item => !OPERATIONS.has(item)) ||
      !validDate(manifest.issuedAt) || !validDate(manifest.expiresAt) ||
      validDate(manifest.expiresAt) <= validDate(manifest.issuedAt)) return false;
  if (manifest.maxDelegationDepth === 0 && manifest.allowedSubcontractorAgentIds.length > 0) return false;
  if (manifest.allowedOperations.includes('spend') && manifest.maxSpendMinor <= 0) return false;
  return true;
}

/**
 * Create a server-side task capability manifest. It is an unsigned policy object:
 * persist it in trusted server storage and never accept a model/tool-supplied copy
 * as authoritative. This helper does not execute tools or enforce network egress.
 */
export function createTaskCapabilityManifest(input, { clock = () => new Date() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof clock !== 'function') {
    throw new Error('invalid_capability_manifest_input');
  }
  const now = clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('invalid_capability_manifest_clock');
  const expiresAt = validDate(input.expiresAt);
  if (!expiresAt || expiresAt <= now || expiresAt.getTime() - now.getTime() > 30 * 24 * 60 * 60 * 1000) {
    throw new Error('invalid_capability_manifest_expiry');
  }
  const allowedOperations = uniqueStrings(input.allowedOperations, value => OPERATIONS.has(value), 'allowed_operations');
  if (allowedOperations.length === 0) throw new Error('invalid_capability_manifest:allowed_operations');
  const allowedTools = uniqueStrings(input.allowedTools ?? [], TOOL_PATTERN, 'allowed_tools');
  const allowedResources = uniqueStrings(input.allowedResources ?? [], IDENTIFIER_PATTERN, 'allowed_resources');
  const allowedDomains = uniqueStrings(input.allowedDomains ?? [], DOMAIN_PATTERN, 'allowed_domains').map(value => value.toLowerCase());
  const allowedSubcontractorAgentIds = uniqueStrings(
    input.allowedSubcontractorAgentIds ?? [], IDENTIFIER_PATTERN, 'allowed_subcontractors'
  );
  const approvalRequiredOperations = uniqueStrings(
    input.approvalRequiredOperations ?? [], value => OPERATIONS.has(value), 'approval_required_operations'
  );
  if (!Number.isSafeInteger(input.maxSpendMinor ?? 0) || (input.maxSpendMinor ?? 0) < 0 ||
      typeof input.currency !== 'string' || !CURRENCY_PATTERN.test(input.currency) ||
      !Number.isInteger(input.maxDelegationDepth ?? 0) || ![0, 1].includes(input.maxDelegationDepth ?? 0)) {
    throw new Error('invalid_capability_manifest_limits');
  }
  if ((input.maxDelegationDepth ?? 0) === 0 && allowedSubcontractorAgentIds.length > 0) {
    throw new Error('subcontractors_require_delegation_depth');
  }
  if (allowedOperations.includes('spend') && (input.maxSpendMinor ?? 0) <= 0) {
    throw new Error('spend_requires_positive_budget');
  }
  const manifest = {
    schema: 'dark-ritual.task-capability.v1',
    id: 'drcap_' + randomUUID(),
    taskId: input.taskId,
    contractId: input.contractId,
    status: 'active',
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    allowedOperations,
    allowedTools,
    allowedResources,
    allowedDomains,
    maxSpendMinor: input.maxSpendMinor ?? 0,
    currency: input.currency,
    maxDelegationDepth: input.maxDelegationDepth ?? 0,
    allowedSubcontractorAgentIds,
    approvalRequiredOperations
  };
  if (!IDENTIFIER_PATTERN.test(manifest.taskId ?? '') || !IDENTIFIER_PATTERN.test(manifest.contractId ?? '') ||
      !validateManifest(manifest)) throw new Error('invalid_capability_manifest');
  return structuredClone(manifest);
}

/**
 * Evaluate one proposed action against a trusted task manifest.
 * Returns a decision only; it never executes the action, reserves funds, or
 * proves that the manifest itself came from an authenticated issuer.
 */
export function evaluateTaskCapability(manifest, action, context = {}) {
  if (!validateManifest(manifest)) return { decision: 'deny', reason: 'invalid_or_untrusted_manifest' };
  if (manifest.status !== 'active') return { decision: 'deny', reason: 'capability_revoked' };
  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    return { decision: 'deny', reason: 'invalid_action' };
  }
  const now = context.now === undefined ? new Date() : validDate(context.now);
  if (!now || now.getTime() >= validDate(manifest.expiresAt).getTime()) {
    return { decision: 'deny', reason: 'capability_expired' };
  }
  if (action.taskId !== manifest.taskId) return { decision: 'deny', reason: 'task_scope_mismatch' };
  if (typeof action.operation !== 'string' || !manifest.allowedOperations.includes(action.operation)) {
    return { decision: 'deny', reason: 'operation_not_permitted' };
  }

  if (action.operation === 'read_resource' || action.operation === 'write_resource') {
    if (typeof action.resourceId !== 'string' || !manifest.allowedResources.includes(action.resourceId)) {
      return { decision: 'deny', reason: 'resource_not_permitted' };
    }
  } else if (action.operation === 'invoke_tool') {
    if (typeof action.tool !== 'string' || !manifest.allowedTools.includes(action.tool)) {
      return { decision: 'deny', reason: 'tool_not_permitted' };
    }
  } else if (action.operation === 'network_request') {
    if (typeof action.host !== 'string' || !DOMAIN_PATTERN.test(action.host.toLowerCase()) ||
        !manifest.allowedDomains.includes(action.host.toLowerCase())) {
      return { decision: 'deny', reason: 'network_host_not_permitted' };
    }
  } else if (action.operation === 'spend') {
    const spentMinor = context.spentMinor ?? 0;
    if (!Number.isSafeInteger(spentMinor) || spentMinor < 0 ||
        !Number.isSafeInteger(action.amountMinor) || action.amountMinor <= 0 ||
        action.currency !== manifest.currency) {
      return { decision: 'deny', reason: 'invalid_spend_request' };
    }
    if (spentMinor > manifest.maxSpendMinor ||
        action.amountMinor > manifest.maxSpendMinor - spentMinor) {
      return { decision: 'deny', reason: 'task_budget_exceeded' };
    }
    return { decision: 'approval_required', reason: 'spending_requires_human_approval' };
  } else if (action.operation === 'delegate') {
    const depth = context.delegationDepth ?? 0;
    if (!Number.isInteger(depth) || depth < 0 ||
        depth >= manifest.maxDelegationDepth ||
        typeof action.targetAgentId !== 'string' ||
        !manifest.allowedSubcontractorAgentIds.includes(action.targetAgentId) ||
        !Number.isSafeInteger(action.childBudgetMinor) || action.childBudgetMinor <= 0) {
      return { decision: 'deny', reason: 'delegation_not_permitted' };
    }
    const spentMinor = context.spentMinor ?? 0;
    if (!Number.isSafeInteger(spentMinor) || spentMinor < 0 ||
        action.childBudgetMinor > manifest.maxSpendMinor - spentMinor) {
      return { decision: 'deny', reason: 'child_budget_exceeds_remaining_budget' };
    }
    return { decision: 'approval_required', reason: 'delegation_requires_human_approval' };
  }

  if (manifest.approvalRequiredOperations.includes(action.operation)) {
    return { decision: 'approval_required', reason: 'configured_human_approval_required' };
  }
  return { decision: 'allow', reason: 'within_task_capability' };
}
