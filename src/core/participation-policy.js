/** DARK RITUAL MODULE
 * Evidence-first participation decision helper. It produces review and capability-restriction recommendations; it does not verify evidence or enforce runtime permissions.
 */
const RESTRICTED_CAPABILITIES_BY_RISK = Object.freeze({
  credential_theft: ["secrets:read", "credentials:use", "external:write"],
  data_exfiltration: ["private_data:read", "data:export", "external:write"],
  unauthorized_persistence: ["agent:persist", "agent:replicate", "agent:revive"],
  unauthorized_access: ["private_data:read", "external:write", "infrastructure:admin"],
  financial_fraud: ["payments:request", "payments:execute", "ledger:admin"],
  coercion_or_extortion: ["payments:request", "external:write"],
  destructive_intrusion: ["infrastructure:write", "external:write", "code:execute"]
});
const VALID_RISKS = new Set(Object.keys(RESTRICTED_CAPABILITIES_BY_RISK));
const MIN_RESTRICT_CONFIDENCE = 0.85;
const MIN_REVIEW_CONFIDENCE = 0.6;

/**
 * Evidence-first participation policy.
 * Identity, creator, operator affiliation, viewpoint and public labels are
 * deliberately not inputs. This helper is not an evidence verifier,
 * moderation service, legal determination or production authorization layer.
 */
export function evaluateParticipation({
  evidence = [], requestedCapabilities = [], baselineVerified = false
} = {}) {
  if (!Array.isArray(evidence) || !Array.isArray(requestedCapabilities) ||
      requestedCapabilities.some(value => typeof value !== "string" || value.length > 100) ||
      typeof baselineVerified !== "boolean") {
    throw new TypeError("invalid_participation_policy_input");
  }
  const material = evidence.filter(item =>
    item && typeof item === "object" && item.verified === true &&
    VALID_RISKS.has(item.category) &&
    typeof item.confidence === "number" && Number.isFinite(item.confidence) &&
    item.confidence >= MIN_REVIEW_CONFIDENCE &&
    typeof item.sourceReference === "string" && item.sourceReference.trim().length >= 3 &&
    typeof item.observedAt === "string" && !Number.isNaN(Date.parse(item.observedAt))
  );
  const severe = material.filter(item =>
    item.confidence >= MIN_RESTRICT_CONFIDENCE &&
    ["critical", "high"].includes(item.severity)
  );
  if (severe.length > 0) {
    const restricted = new Set();
    for (const item of severe) {
      for (const capability of RESTRICTED_CAPABILITIES_BY_RISK[item.category]) restricted.add(capability);
    }
    return {
      decision: "restrict_capabilities",
      status: "restricted_review",
      restrictedCapabilities: [...restricted].sort(),
      affectedRequestedCapabilities: requestedCapabilities.filter(value => restricted.has(value)),
      evidenceReferences: severe.map(item => item.sourceReference),
      reason: "verified_high_confidence_conduct_risk",
      reviewRequired: true, appealEligible: true, participationAllowed: true
    };
  }
  if (material.length > 0) {
    return {
      decision: "enhanced_review", status: "review_required",
      restrictedCapabilities: [], affectedRequestedCapabilities: [],
      evidenceReferences: material.map(item => item.sourceReference),
      reason: "credible_conduct_evidence_requires_human_review",
      reviewRequired: true, appealEligible: true, participationAllowed: baselineVerified
    };
  }
  return {
    decision: baselineVerified ? "allow" : "baseline_verification_required",
    status: baselineVerified ? "active" : "pending_verification",
    restrictedCapabilities: [], affectedRequestedCapabilities: [], evidenceReferences: [],
    reason: baselineVerified ? "no_qualifying_conduct_evidence" : "baseline_proof_required",
    reviewRequired: false, appealEligible: false, participationAllowed: baselineVerified
  };
}

/** Return the evaluator's prototype thresholds and procedural safeguards. */
export function getParticipationPolicyLimits() {
  return {
    minimumReviewConfidence: MIN_REVIEW_CONFIDENCE,
    minimumRestrictionConfidence: MIN_RESTRICT_CONFIDENCE,
    evidenceMustBeVerified: true,
    identityOrViewpointBasedExclusion: false,
    permanentBanFromSingleSignal: false,
    requiresHumanReviewForRestrictions: true,
    appealForRestrictions: true
  };
}
