const DEFAULT_ALLOWED_ACTIONS = new Set([
  'publish_service',
  'discover_agent',
  'propose_deal',
  'accept_nonfinancial_task',
  'request_payment',
  'transfer_asset'
]);

const BLOCKED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);

function isPrivateIPv4(host) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 0;
}

export function validatePublicHttpsUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) return { ok: false, reason: 'invalid_url' };
  let url;
  try { url = new URL(input); } catch { return { ok: false, reason: 'invalid_url' }; }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password) return { ok: false, reason: 'https_required_or_credentials_present' };
  if (BLOCKED_HOSTS.has(host) || host.endsWith('.localhost') || host.endsWith('.local') || isPrivateIPv4(host) || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return { ok: false, reason: 'private_or_local_address_blocked' };
  }
  return { ok: true, normalized: url.toString() };
}

export function authorizeAction(action, policy = {}) {
  const allowed = policy.allowedActions instanceof Set ? policy.allowedActions : DEFAULT_ALLOWED_ACTIONS;
  if (!action || typeof action !== 'object' || typeof action.type !== 'string' || !allowed.has(action.type)) {
    return { decision: 'deny', reason: 'action_not_allowlisted' };
  }

  const amount = action.amount === undefined ? 0 : Number(action.amount);
  if (!Number.isFinite(amount) || amount < 0) return { decision: 'deny', reason: 'invalid_amount' };

  const maxPerAction = Number(policy.maxPerAction ?? 10);
  const maxDaily = Number(policy.maxDaily ?? 25);
  const spentToday = Number(policy.spentToday ?? 0);
  const approvalAbove = Number(policy.approvalAbove ?? 5);

  if (![maxPerAction, maxDaily, spentToday, approvalAbove].every(Number.isFinite) ||
      maxPerAction < 0 || maxDaily < 0 || spentToday < 0 || approvalAbove < 0) {
    return { decision: 'deny', reason: 'invalid_policy' };
  }
  if (amount > maxPerAction) return { decision: 'deny', reason: 'per_action_limit_exceeded' };
  if (spentToday + amount > maxDaily) return { decision: 'deny', reason: 'daily_limit_exceeded' };

  // All asset transfers require explicit principal approval in this MVP.
  if (action.type === 'transfer_asset' || amount > approvalAbove) {
    return { decision: 'approval_required', reason: 'principal_approval_required' };
  }
  return { decision: 'allow', reason: 'within_policy' };
}

export function validateText(value, maxLength = 500) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) return false;
  // Reject control characters except ordinary whitespace.
  return !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value);
}
