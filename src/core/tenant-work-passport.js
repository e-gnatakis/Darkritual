/**
 * DARK RITUAL MODULE
 * Tenant-authorized Work Passport export. Membership is revalidated for every
 * export; caller-supplied tenant IDs and role labels are never authorization.
 */
import { filterTenantHistory } from './authorized-history.js';
import { createWorkPassport } from './work-passport.js';

/**
 * Create a private Work Passport for a task belonging to the active tenant.
 *
 * The supplied task and delivery views must already have been loaded through
 * tenant-aware service reads. This function independently revalidates the
 * opaque tenant capability, confirms that the tenant is a contract party, and
 * filters the event timeline before building the export.
 */
export async function createTenantWorkPassport({
  tenantAccessControl,
  tenantContext,
  taskView,
  deliveryView,
  events,
  generatedAt
} = {}) {
  if (!tenantAccessControl ||
      typeof tenantAccessControl.assertCurrentTenantContext !== 'function') {
    throw new Error('tenant_access_control_required');
  }
  if (!tenantContext || typeof tenantContext !== 'object') {
    throw new Error('tenant_context_required');
  }

  // The expected ID comes from the opaque capability itself, not request data.
  const scope = await tenantAccessControl.assertCurrentTenantContext(tenantContext, {
    tenantId: tenantContext.tenantId,
    minimumRole: 'viewer'
  });
  const contract = taskView?.contract;
  const isCustomerTenant = contract?.customerTenantId === scope.tenantId;
  const isProviderTenant = contract?.providerTenantId === scope.tenantId;
  if (!isCustomerTenant && !isProviderTenant) {
    throw new Error('work_passport_tenant_access_denied');
  }

  const visibleEvents = filterTenantHistory(events, scope.tenantId);
  return createWorkPassport({
    taskView,
    deliveryView,
    events: visibleEvents,
    ...(generatedAt !== undefined ? { generatedAt } : {})
  });
}
