import { isIP } from 'node:net';

const DEFAULT_ALLOWED_ACTIONS = new Set([
  'publish_service',
  'discover_agent',
  'propose_deal',
  'accept_nonfinancial_task',
  'request_payment',
  'transfer_asset'
]);

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal'
]);

function isNonPublicIPv4(host) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;

  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isNonPublicIPv6(host) {
  const value = host.toLowerCase();
  // Conservative: reject unspecified, loopback, IPv4-mapped, unique-local,
  // link-local, multicast, and documentation ranges.
  return value === '::' ||
    value === '::1' ||
    value.startsWith('::ffff:') ||
    value.startsWith('fc') ||
    value.startsWith('fd') ||
    /^fe[89ab]/.test(value) ||
    value.startsWith('ff') ||
    value.startsWith('2001:db8:');
}

/**
 * Preliminary URL syntax/host check only.
 *
 * This is NOT a complete SSRF defense: callers must additionally resolve and
 * validate DNS results, re-check after redirects, pin/validate egress, and
 * enforce timeouts and response limits before making outbound requests.
 */
export function validatePublicHttpsUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) return { ok: false, reason: 'invalid_url' };

  let url;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password) {
    return { ok: false, reason: 'https_required_or_credentials_present' };
  }

  const ipVersion = isIP(host);
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.test') ||
    host.endsWith('.invalid') ||
    host.endsWith('.example') ||
    host.endsWith('.home.arpa') ||
    (ipVersion === 4 && isNonPublicIPv4(host)) ||
    (ipVersion === 6 && isNonPublicIPv6(host))
  ) {
    return { ok: false, reason: 'private_or_reserved_host_blocked' };
  }

  return { ok: true, normalized: url.toString() };
}

export function authorizeAction(action, policy = {}) {
  const allowed = policy.allowedActions instanceof Set ? policy.allowedActions : DEFAULT_ALLOWED_ACTIONS;
  if (!action || typeof action !== 'object' || typeof action.type !== 'string' || !allowed.has(action.type)) {
    return { decision: 'deny', reason: 'action_not_allowlisted' };
  }

  const amount = action.amount === undefined ? 0 : action.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
    return { decision: 'deny', reason: 'invalid_amount' };
  }

  const maxPerAction = policy.maxPerAction ?? 10;
  const maxDaily = policy.maxDaily ?? 25;
  const spentToday = policy.spentToday ?? 0;
  const approvalAbove = policy.approvalAbove ?? 5;
  const limits = [maxPerAction, maxDaily, spentToday, approvalAbove];

  if (limits.some(value => typeof value !== 'number' || !Number.isFinite(value)) ||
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
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) return false;
  // Reject control characters except ordinary whitespace.
  return !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value);
}
