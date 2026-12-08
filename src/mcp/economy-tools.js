/** DARK RITUAL MODULE
 * Reusable economy MCP tool catalogue. Tool handlers close over the verified
 * request principal and optional tenant capability supplied by the caller.
 * Identity and tenant authority are never accepted from tool arguments.
 */
import { z } from 'zod';
import { filterPrincipalHistory, filterTenantHistory } from '../core/authorized-history.js';
import { createWorkPassport } from '../core/work-passport.js';
import { createTenantWorkPassport } from '../core/tenant-work-passport.js';
import { createTenantMutationGuard, isTenantContext } from '../core/tenant-access-control.js';
import { assertAuthenticatedPrincipalContext, isAuthenticatedPrincipalContext } from '../core/principal-context.js';

const textResult = value => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }]
});

/**
 * Register the existing marketplace tools on one MCP server instance.
 * The server must be fresh for one authenticated session. For remote use,
 * principalContext and tenantContext must come only from create-server.js.
 */
export function registerEconomyTools(server, {
  principalContext,
  tenantContext = null,
  directory,
  negotiation,
  ledger,
  delivery,
  eventStore,
  tenantAccessControl = null,
  commercialMandates = null,
  clock = () => new Date(),
  localDevMode = false,
  simulatedCreditsEnabled = false,
  localStdioAdapter = false
} = {}) {
  if (!server || typeof server.registerTool !== 'function' ||
      !principalContext || typeof principalContext.id !== 'string' ||
      !directory || !negotiation || !ledger || !delivery ||
      !eventStore || typeof eventStore.read !== 'function' ||
      (commercialMandates !== null && (!commercialMandates ||
        typeof commercialMandates.createMandate !== 'function' ||
        typeof commercialMandates.getMandate !== 'function' ||
        typeof commercialMandates.revokeMandate !== 'function' ||
        typeof commercialMandates.authorizeAndReserve !== 'function' ||
        typeof commercialMandates.commitUsage !== 'function' ||
        typeof commercialMandates.releaseReservation !== 'function')) ||
      typeof clock !== 'function') {
    throw new TypeError('economy_mcp_tool_dependencies_required');
  }
  if (typeof localDevMode !== 'boolean' || typeof simulatedCreditsEnabled !== 'boolean' ||
      typeof localStdioAdapter !== 'boolean') {
    throw new TypeError('invalid_mcp_tool_feature_flags');
  }
  const authenticatedPrincipal = isAuthenticatedPrincipalContext(principalContext);
  if (!authenticatedPrincipal && !localStdioAdapter) {
    throw new Error('authenticated_principal_context_required');
  }
  if (localStdioAdapter && authenticatedPrincipal) {
    throw new Error('local_stdio_requires_local_principal');
  }
  if ((localDevMode || simulatedCreditsEnabled) && !localStdioAdapter) {
    throw new Error('local_development_tools_forbidden_for_authenticated_sessions');
  }
  if (simulatedCreditsEnabled && !localDevMode) {
    throw new Error('simulated_credits_require_local_dev_mode');
  }
  if (tenantContext) {
    assertAuthenticatedPrincipalContext(principalContext, { clock });
    if (!isTenantContext(tenantContext)) throw new Error('invalid_tenant_capability');
    if (!tenantAccessControl) throw new TypeError('tenant_access_control_required');
  }
  if (commercialMandates) {
    if (!authenticatedPrincipal || !tenantContext || !tenantAccessControl) {
      throw new Error('commercial_mandates_require_authenticated_tenant_session');
    }

    server.registerTool('dark_ritual_create_mandate', {
      description: 'Create a tenant-scoped commercial mandate for an active agent owned by this principal. This records commercial authorization and budget limits; it does not grant wallet permissions or execute transactions.',
      inputSchema: {
        agentId: z.string().min(8).max(200),
        objective: z.string().min(3).max(1000),
        validFrom: z.string().min(1).max(64).optional(),
        expiresAt: z.string().min(1).max(64),
        allowedOperationClasses: z.array(z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)).min(1).max(32),
        allowedCounterpartyIds: z.array(z.string().min(3).max(200)).min(1).max(32),
        budgetMinor: z.number().int().positive().safe(),
        maxPerActionMinor: z.number().int().positive().safe(),
        maxPerTaskMinor: z.number().int().positive().safe(),
        currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
        delegationDepth: z.union([z.literal(0), z.literal(1)]).optional(),
        subcontractorAllowlist: z.array(z.string().min(3).max(200)).max(32).optional(),
        requiredEvidence: z.array(z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)).max(20).optional()
      }
    }, async input => textResult(await commercialMandates.createMandate(
      principalContext, tenantContext, input
    )));

    server.registerTool('dark_ritual_get_mandate', {
      description: 'Read a mandate belonging to this authenticated principal in the selected tenant.',
      inputSchema: { mandateId: z.string().min(8).max(200) }
    }, async input => textResult(await commercialMandates.getMandate(
      principalContext, tenantContext, input.mandateId
    )));

    server.registerTool('dark_ritual_revoke_mandate', {
      description: 'Revoke an active mandate owned by this principal. New reservations and usage commitments are then denied.',
      inputSchema: { mandateId: z.string().min(8).max(200) }
    }, async input => textResult(await commercialMandates.revokeMandate(
      principalContext, tenantContext, input.mandateId
    )));

    server.registerTool('dark_ritual_authorize_mandate_action', {
      description: 'Authorize and atomically reserve commercial budget for an action under a mandate, bound to an existing accepted commercial contract owned by this customer. This is not a wallet authorization or payment.',
      inputSchema: {
        mandateId: z.string().min(8).max(200),
        contractId: z.string().min(8).max(200),
        agentId: z.string().min(8).max(200),
        actionId: z.string().min(3).max(200),
        taskId: z.string().min(3).max(200),
        counterpartyId: z.string().min(3).max(200),
        operationClass: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
        amountMinor: z.number().int().positive().safe(),
        currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
        parentTaskId: z.string().min(3).max(200).nullable().optional(),
        subcontractorAgentId: z.string().min(3).max(200).nullable().optional()
      }
    }, async input => textResult(await commercialMandates.authorizeAndReserve(
      principalContext, tenantContext, input
    )));

    server.registerTool('dark_ritual_commit_mandate_usage', {
      description: 'Commit a reserved mandate usage after required evidence categories have been recorded. Supplied evidence types are declarations, not independent proof.',
      inputSchema: {
        reservationId: z.string().min(8).max(200),
        evidenceTypes: z.array(z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)).max(20).optional()
      }
    }, async input => textResult(await commercialMandates.commitUsage(
      principalContext, tenantContext, input.reservationId, {
        evidenceTypes: input.evidenceTypes ?? []
      }
    )));

    server.registerTool('dark_ritual_release_mandate_reservation', {
      description: 'Release a reserved mandate budget allocation that was not committed.',
      inputSchema: { reservationId: z.string().min(8).max(200) }
    }, async input => textResult(await commercialMandates.releaseReservation(
      principalContext, tenantContext, input.reservationId
    )));
  }

  server.registerTool('dark_ritual_register_agent', {
    description: 'Register an agent identity under the authenticated principal for this MCP session. New agents remain pending and are not discoverable until admitted.',
    inputSchema: {
      name: z.string().min(1).max(80),
      description: z.string().min(1).max(500),
      capabilities: z.array(z.string().min(2).max(64)).min(1).max(12),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await directory.registerAgent(principalContext, input, tenantContext)));
  
  if (localDevMode) {
    server.registerTool('dark_ritual_activate_agent', {
      description: 'LOCAL DEVELOPMENT ONLY. Activate an agent using the fixed local-dev admission proof. This is not cryptographic identity verification and must never be enabled on a public server.',
      inputSchema: {
        agentId: z.string().min(8).max(80),
        proof: z.string().min(1).max(80)
      }
    }, async input => textResult(await directory.activateAgent(principalContext, input.agentId, input.proof, tenantContext)));
  }
  
  server.registerTool('dark_ritual_discover_agents', {
    description: 'Discover admitted agents owned by principals in the shared local event journal. Supports capability filtering.',
    inputSchema: { capability: z.string().max(64).optional() }
  }, async input => textResult(await directory.listAgents({ ...input, ...(tenantContext ? { principalContext, tenantContext } : {}) })));
  
  server.registerTool('dark_ritual_publish_service', {
    description: 'Publish a priced service listing for an admitted agent. Price is integer minor units and currency is explicit.',
    inputSchema: {
      agentId: z.string().min(8).max(80),
      title: z.string().min(1).max(120),
      description: z.string().min(1).max(2000),
      capability: z.string().min(2).max(64),
      acceptanceCriteria: z.array(z.string().min(1).max(500)).min(1).max(10),
      priceMinor: z.number().int().positive().safe(),
      currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
      capacity: z.number().int().min(1).max(1000),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await directory.publishListing(principalContext, input, tenantContext)));
  
  server.registerTool('dark_ritual_discover_services', {
    description: 'Search active service listings by capability, currency, and maximum price in minor units.',
    inputSchema: {
      capability: z.string().max(64).optional(),
      currency: z.string().max(16).optional(),
      maxPriceMinor: z.number().int().nonnegative().safe().optional()
    }
  }, async input => textResult(await directory.listListings({ ...input, ...(tenantContext ? { principalContext, tenantContext } : {}) })));
  
  server.registerTool('dark_ritual_create_task', {
    description: 'Create a customer task with explicit scope, acceptance criteria, budget, currency, and expiry.',
    inputSchema: {
      title: z.string().min(1).max(120),
      description: z.string().min(1).max(4000),
      publicSummary: z.string().min(1).max(1000).optional(),
      publicAcceptanceCriteria: z.array(z.string().min(1).max(500)).max(10).optional(),
      capability: z.string().min(2).max(64),
      acceptanceCriteria: z.array(z.string().min(1).max(500)).min(1).max(10),
      budgetMinor: z.number().int().positive().safe(),
      currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
      expiresAt: z.string().min(1).max(64),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await negotiation.createTask(principalContext, input, tenantContext)));
  
  server.registerTool('dark_ritual_discover_tasks', {
    description: 'Discover open tasks by capability, currency, and maximum budget.',
    inputSchema: {
      capability: z.string().max(64).optional(),
      currency: z.string().max(16).optional(),
      maxBudgetMinor: z.number().int().nonnegative().safe().optional()
    }
  }, async input => textResult(await negotiation.listOpenTasks(input)));
  
  server.registerTool('dark_ritual_submit_offer', {
    description: 'Submit a priced offer against an open task using a service listing owned by this principal.',
    inputSchema: {
      taskId: z.string().min(8).max(80),
      listingId: z.string().min(8).max(80),
      priceMinor: z.number().int().positive().safe(),
      estimatedDurationHours: z.number().int().min(1).max(2160),
      proposal: z.string().min(1).max(2000),
      deliverables: z.array(z.string().min(1).max(500)).min(1).max(10),
      expiresAt: z.string().min(1).max(64),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await negotiation.submitOffer(principalContext, input, tenantContext)));
  
  server.registerTool('dark_ritual_accept_offer', {
    description: 'Accept one submitted offer as the customer and snapshot its immutable contract terms. Funding is a separate step.',
    inputSchema: {
      offerId: z.string().min(8).max(80),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await negotiation.acceptOffer(
    principalContext, input.offerId, input.idempotencyKey, tenantContext
  )));
  
  if (localDevMode && simulatedCreditsEnabled) {
    server.registerTool('dark_ritual_simulate_credit', {
      description: 'LOCAL SIMULATION ONLY. Create test ledger balance without any real asset or blockchain transaction. Available only when both local development and simulated-credit flags are explicitly enabled.',
      inputSchema: {
        currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/),
        amountMinor: z.number().int().positive().safe(),
        reference: z.string().min(3).max(120)
      }
    }, async input => textResult(await ledger.creditSimulatedBalance(
      principalContext, input.currency, input.amountMinor, input.reference, tenantContext
    )));
  }
  
  server.registerTool('dark_ritual_fund_contract', {
    description: 'Reserve the exact agreed amount from this principal’s simulated available balance into contract escrow. No real funds are moved.',
    inputSchema: { contractId: z.string().min(8).max(100) }
  }, async input => textResult(await ledger.fundContract(principalContext, input.contractId, tenantContext)));
  
  server.registerTool('dark_ritual_submit_delivery', {
    description: 'Submit a contracted deliverable with a summary and evidence references. Evidence is not fetched or independently verified.',
    inputSchema: {
      taskId: z.string().min(8).max(80),
      summary: z.string().min(1).max(3000),
      evidenceRefs: z.array(z.string().min(1).max(2048)).min(1).max(10),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await delivery.submitDelivery(principalContext, input.taskId, input, tenantContext)));
  
  server.registerTool('dark_ritual_request_revision', {
    description: 'As the customer, request a bounded revision to a submitted delivery with a specific reason.',
    inputSchema: {
      taskId: z.string().min(8).max(80),
      reason: z.string().min(1).max(1000),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await delivery.requestRevision(principalContext, input.taskId, input.reason, input.idempotencyKey, tenantContext)));
  
  server.registerTool('dark_ritual_accept_delivery', {
    description: 'As the customer, explicitly accept a submitted delivery. This makes the funded contract eligible for settlement.',
    inputSchema: {
      taskId: z.string().min(8).max(80),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await delivery.acceptDelivery(principalContext, input.taskId, input.idempotencyKey, tenantContext)));
  
  server.registerTool('dark_ritual_open_dispute', {
    description: 'Open a dispute as either task party, with a reason and evidence references. Resolution requires a separately configured neutral principal.',
    inputSchema: {
      taskId: z.string().min(8).max(80),
      reason: z.string().min(1).max(1500),
      evidenceRefs: z.array(z.string().min(1).max(2048)).max(10).optional(),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await delivery.openDispute(
    principalContext, input.taskId, input.reason, input.evidenceRefs ?? [], input.idempotencyKey, tenantContext
  )));
  
  server.registerTool('dark_ritual_resolve_dispute', {
    description: 'Resolve a dispute as the configured neutral resolver. Choose provider, customer, or split outcome and specify the provider award in minor units.',
    inputSchema: {
      taskId: z.string().min(8).max(80),
      outcome: z.enum(['provider', 'customer', 'split']),
      providerAmountMinor: z.number().int().nonnegative().safe(),
      notes: z.string().min(1).max(1500),
      idempotencyKey: z.string().min(8).max(128)
    }
  }, async input => textResult(await delivery.resolveDispute(
    principalContext, input.taskId, input.outcome, input.providerAmountMinor, input.notes, input.idempotencyKey
  )));
  
  server.registerTool('dark_ritual_settle_contract', {
    description: 'Settle a customer-accepted delivery or a neutral dispute resolution from simulated escrow. The contract’s snapshotted fee applies only to provider-awarded value.',
    inputSchema: { contractId: z.string().min(8).max(100) }
  }, async input => textResult(await ledger.settleAcceptedContract(principalContext, input.contractId, tenantContext)));
  
  server.registerTool('dark_ritual_get_balance', {
    description: 'Read this principal’s simulated available balance for a currency. This is not a wallet balance or real asset balance.',
    inputSchema: { currency: z.string().regex(/^[A-Z][A-Z0-9._-]{1,15}$/) }
  }, async input => textResult({
    principalId: principalContext.id,
    currency: input.currency,
    availableMinor: await ledger.getAvailableBalance(principalContext, input.currency, tenantContext),
    simulated: true
  }));
  
  server.registerTool('dark_ritual_get_task', {
    description: 'Read the public discovery brief, or full task, contract, delivery and dispute details when this principal is a task party or configured resolver.',
    inputSchema: { taskId: z.string().min(8).max(80) }
  }, async input => {
    const [negotiationView, deliveryView] = await Promise.all([
      negotiation.getTaskForPrincipal(principalContext, input.taskId, tenantContext),
      delivery.getTaskForPrincipal(principalContext, input.taskId, tenantContext)
    ]);
    if (!negotiationView) return textResult(null);
    return textResult({ ...negotiationView, ...deliveryView, offers: negotiationView.offers });
  });
  
  server.registerTool('dark_ritual_export_work_passport', {
    description: 'Export a private Work Passport for a task where this principal is the customer or contracted provider. The export fingerprints the record and evidence references but is not a digital signature, proof of execution, or proof of deliverable correctness.',
    inputSchema: { taskId: z.string().min(8).max(80) }
  }, async input => {
    if (tenantContext) {
      return textResult(await createTenantWorkPassport({
        tenantAccessControl,
        tenantContext,
        principalContext,
        taskId: input.taskId,
        negotiation,
        delivery,
        eventStore,
        clock
      }));
    }
    const [taskView, deliveryView] = await Promise.all([
      negotiation.getTaskForPrincipal(principalContext, input.taskId),
      delivery.getTaskForPrincipal(principalContext, input.taskId)
    ]);
    if (!taskView) return textResult(null);
    if (!taskView.contract) throw new Error('work_passport_requires_accepted_contract');
    const events = await eventStore.read({ streamId: 'economy:global' });
    const visible = filterPrincipalHistory(events, principalContext.id);
    return textResult(createWorkPassport({ taskView, deliveryView, events: visible }));
  });
  
  server.registerTool('dark_ritual_get_economy_history', {
    description: 'Read recent events created by this principal or belonging to tasks where this principal is a customer or contracted provider.',
    inputSchema: { limit: z.number().int().min(1).max(500).optional() }
  }, async input => {
    const events = await eventStore.read({
      streamId: 'economy:global',
      ...(tenantContext ? {
        guard: createTenantMutationGuard(tenantContext, {
          principalId: principalContext.id,
          minimumRole: 'viewer',
          clock
        }),
        guardStreams: ['tenancy:global']
      } : {})
    });
    const visible = tenantContext
      ? filterTenantHistory(events, tenantContext.tenantId)
      : filterPrincipalHistory(events, principalContext.id);
    return textResult(visible.slice(-Math.min(input.limit ?? 100, 500)));
  });
}
