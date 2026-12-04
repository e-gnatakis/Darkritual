/**
 * DARK RITUAL MODULE
 * Tenant-authorized Work Passport export. Membership is revalidated for every
 * export; caller-supplied tenant IDs and role labels are never authorization.
 */
import { filterTenantHistory } from './authorized-history.js';
import { createWorkPassport } from './work-passport.js';
import { assertAuthenticatedPrincipalContext } from './principal-context.js';
import { createTenantMutationGuard } from './tenant-access-control.js';

const ECONOMY_STREAM = 'economy:global';

/**
 * Create a private Work Passport for a task belonging to the active tenant.
 *
 * Task and delivery records are loaded through the existing authenticated,
 * tenant-aware service boundaries. The event journal is read by this trusted
 * service helper, then projected to the active tenant before export.
 */
export async function createTenantWorkPassport({
  tenantAccessControl,
  tenantContext,
  principalContext,
  taskId,
  negotiation,
  delivery,
  eventStore,
  generatedAt,
  clock = () => new Date()
} = {}) {
  if (!tenantAccessControl ||
      typeof tenantAccessControl.assertCurrentTenantContext !== 'function') {
    throw new Error('tenant_access_control_required');
  }
  if (!negotiation || typeof negotiation.getTaskForPrincipal !== 'function' ||
      !delivery || typeof delivery.getTaskForPrincipal !== 'function' ||
      !eventStore || typeof eventStore.read !== 'function') {
    throw new Error('work_passport_services_required');
  }
  if (typeof taskId !== 'string' || taskId.trim().length < 8 || taskId.length > 80) {
    throw new Error('invalid_work_passport_task_id');
  }
  if (!tenantContext || typeof tenantContext !== 'object') {
    throw new Error('tenant_context_required');
  }

  // Independently require a module-minted, unexpired authenticated identity.
  // This keeps the exporter safe even if a caller wires permissive local services.
  assertAuthenticatedPrincipalContext(principalContext, { clock });

  // The expected ID comes from the opaque capability itself, not request data.
  const scope = await tenantAccessControl.assertCurrentTenantContext(tenantContext, {
    tenantId: tenantContext.tenantId,
    minimumRole: 'viewer'
  });
  // Bind the requested principal to the authenticated identity carried by
  // the opaque tenant capability before any service is allowed to read data.
  if (!principalContext || typeof principalContext.id !== 'string' ||
      principalContext.id !== scope.principalId) {
    throw new Error('tenant_principal_mismatch');
  }

  const [taskView, deliveryView] = await Promise.all([
    negotiation.getTaskForPrincipal(principalContext, taskId, tenantContext),
    delivery.getTaskForPrincipal(principalContext, taskId, tenantContext)
  ]);
  if (!taskView || !taskView.contract) {
    throw new Error('work_passport_requires_accepted_contract');
  }
  if (taskView.id !== taskId ||
      (taskView.contract.customerTenantId !== scope.tenantId &&
       taskView.contract.providerTenantId !== scope.tenantId)) {
    throw new Error('work_passport_tenant_access_denied');
  }

  const readGuard = createTenantMutationGuard(tenantContext, {
    principalId: principalContext.id,
    minimumRole: 'viewer',
    clock
  });
  const events = await eventStore.read({
    streamId: ECONOMY_STREAM,
    guard: readGuard,
    guardStreams: ['tenancy:global']
  });
  const visibleEvents = filterTenantHistory(events, scope.tenantId);
  return createWorkPassport({
    taskView,
    deliveryView,
    events: visibleEvents,
    ...(generatedAt !== undefined ? { generatedAt } : {})
  });
}
