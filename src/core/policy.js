/** DARK RITUAL MODULE
 * Shared text validation and preliminary HTTPS destination checks. URL validation is not complete SSRF protection and must not be used as an outbound-network security boundary.
 */
import { isIP } from 'node:net';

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

/** Validate bounded user-facing text and reject control characters. */
export function validateText(value, maxLength = 500) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) return false;
  // Reject control characters except ordinary whitespace.
  return !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value);
}
