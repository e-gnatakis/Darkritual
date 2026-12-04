/**
 * DARK RITUAL MODULE
 * Adapter-neutral MCP tenant selection boundary.
 *
 * A requested tenant ID is only a selection hint. This module turns it into
 * an opaque capability only after validating the authenticated principal and
 * rechecking current membership. The local stdio server is not wired to this
 * helper because it has no request-scoped authenticated identity.
 */
import { assertAuthenticatedPrincipalContext } from '../core/principal-context.js';
import { isTenantContext } from '../core/tenant-access-control.js';

const TENANT_ID_PATTERN = /^ten_[a-f0-9]{32}$/;
const ROLES = new Set(['viewer', 'member', 'admin', 'owner']);

/**
 * Resolve an MCP tenant selector into a freshly minted tenant capability.
 *
 * The caller must supply a principal context created by the configured
 * authentication adapter for this request. Never pass a principal ID or a
 * tenant capability supplied by tool arguments or other untrusted input.
 */
export async function resolveMcpTenantContext({
  principalContext,
  requestedTenantId,
  tenantAccessControl,
  minimumRole = 'member',
  clock = () => new Date()
} = {}) {
  // Authenticate identity before reading any principal property or membership.
  assertAuthenticatedPrincipalContext(principalContext, { clock });

  if (typeof requestedTenantId !== 'string' ||
      requestedTenantId.length > 36 ||
      !TENANT_ID_PATTERN.test(requestedTenantId)) {
    throw new Error('invalid_tenant_selector');
  }
  if (!ROLES.has(minimumRole)) throw new Error('invalid_tenant_role');
  if (!tenantAccessControl ||
      typeof tenantAccessControl.getTenantContext !== 'function' ||
      typeof tenantAccessControl.assertCurrentTenantContext !== 'function') {
    throw new Error('tenant_access_control_required');
  }

  // The tenant ID selects a membership to check; it never grants access itself.
  const capability = await tenantAccessControl.getTenantContext(
    principalContext,
    requestedTenantId
  );
  if (!isTenantContext(capability)) throw new Error('invalid_tenant_capability');

  const current = await tenantAccessControl.assertCurrentTenantContext(capability, {
    tenantId: requestedTenantId,
    minimumRole
  });
  if (current !== capability ||
      capability.tenantId !== requestedTenantId ||
      capability.principalId !== principalContext.id) {
    throw new Error('tenant_principal_mismatch');
  }
  return capability;
}
