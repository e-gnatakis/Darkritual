/**
 * DARK RITUAL MODULE
 * Strictly authenticated service composition for remote MCP adapters.
 *
 * This factory deliberately disables local development admission and
 * simulated-credit issuance. Identity verification remains injected by the
 * transport, and persistent storage remains supplied by the host.
 */
import { AgentEconomyDirectory } from '../core/agent-economy.js';
import { TaskNegotiation } from '../core/task-negotiation.js';
import { SimulatedEscrowLedger } from '../core/simulated-escrow-ledger.js';
import { TaskDelivery } from '../core/task-delivery.js';
import { CommercialMandateService } from '../core/commercial-mandates.js';
import { TenantAccessControl, isTenantContext } from '../core/tenant-access-control.js';
import { isAuthenticatedPrincipalContext } from '../core/principal-context.js';
import { registerEconomyTools } from './economy-tools.js';

function validateConfiguration(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)) {
    throw new TypeError('invalid_authenticated_runtime_configuration');
  }
  const descriptors = Object.getOwnPropertyDescriptors(options);
  const allowed = new Set([
    'eventStore', 'clock', 'admissionVerifier', 'platformFeeBps',
    'disputeResolverPrincipalId'
  ]);
  if (Reflect.ownKeys(descriptors).some(key =>
    typeof key !== 'string' || !allowed.has(key) ||
    !Object.hasOwn(descriptors[key], 'value') || !descriptors[key].enumerable
  )) {
    throw new TypeError('invalid_authenticated_runtime_configuration');
  }
  const config = Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => [
    key, descriptor.value
  ]));
  if (!config.eventStore || typeof config.eventStore.append !== 'function' ||
      typeof config.eventStore.read !== 'function' ||
      typeof config.eventStore.transact !== 'function' ||
      (config.clock !== undefined && typeof config.clock !== 'function') ||
      (config.admissionVerifier !== undefined && typeof config.admissionVerifier !== 'function') ||
      (config.platformFeeBps !== undefined &&
        (!Number.isSafeInteger(config.platformFeeBps) || config.platformFeeBps < 0 || config.platformFeeBps > 1000)) ||
      (config.disputeResolverPrincipalId !== undefined &&
        config.disputeResolverPrincipalId !== null &&
        (typeof config.disputeResolverPrincipalId !== 'string' ||
          config.disputeResolverPrincipalId.trim().length < 3))) {
    throw new TypeError('invalid_authenticated_runtime_configuration');
  }
  return config;
}

/**
 * Compose one tenant-aware service graph for a remote authenticated adapter.
 * Every service independently requires a module-minted principal context.
 * The caller must provide a cryptographic authenticator to the transport.
 */
export function createAuthenticatedEconomyServices(options) {
  const config = validateConfiguration(options);
  const clock = config.clock ?? (() => new Date());
  const admissionVerifier = config.admissionVerifier ?? (() => false);
  const shared = {
    eventStore: config.eventStore,
    clock,
    requireAuthenticatedPrincipalContext: true
  };
  const tenantAccessControl = new TenantAccessControl(shared);
  const directory = new AgentEconomyDirectory({
    ...shared,
    admissionVerifier,
    tenantAccessControl
  });
  const negotiation = new TaskNegotiation({
    ...shared,
    directory,
    platformFeeBps: config.platformFeeBps ?? 0,
    tenantAccessControl
  });
  const ledger = new SimulatedEscrowLedger({
    ...shared,
    allowSimulatedCredits: false,
    tenantAccessControl
  });
  const delivery = new TaskDelivery({
    ...shared,
    disputeResolverPrincipalId: config.disputeResolverPrincipalId ?? null,
    tenantAccessControl
  });
  const commercialMandates = new CommercialMandateService({
    ...shared,
    tenantAccessControl
  });

  return Object.freeze({
    eventStore: config.eventStore,
    tenantAccessControl,
    directory,
    negotiation,
    ledger,
    delivery,
    commercialMandates
  });
}

/**
 * Register the existing economy catalogue with a request-scoped authenticated
 * context. Local stdio privileges and simulated-credit switches are never
 * enabled by this remote composition helper.
 */
export function registerAuthenticatedEconomyTools(server, context, services) {
  if (!server || typeof server.registerTool !== 'function' ||
      !context || typeof context !== 'object' ||
      !isAuthenticatedPrincipalContext(context.principalContext) ||
      (context.tenantContext !== undefined && context.tenantContext !== null &&
        !isTenantContext(context.tenantContext)) ||
      !services || typeof services !== 'object' ||
      !services.directory || !services.negotiation ||
      !services.ledger || !services.delivery || !services.eventStore ||
      !services.commercialMandates) {
    throw new TypeError('invalid_authenticated_economy_tool_context');
  }

  return registerEconomyTools(server, {
    ...services,
    commercialMandates: context.tenantContext ? services.commercialMandates : null,
    principalContext: context.principalContext,
    tenantContext: context.tenantContext ?? null,
    localDevMode: false,
    simulatedCreditsEnabled: false,
    localStdioAdapter: false
  });
}
