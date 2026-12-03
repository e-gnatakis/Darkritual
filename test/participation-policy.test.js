// DARK RITUAL TEST MODULE: Tests for evidence-first neutrality, proportional restrictions and review/appeal flags.
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateParticipation, getParticipationPolicyLimits } from "../src/core/participation-policy.js";

const severeEvidence = {
  category: "credential_theft", severity: "critical", confidence: 0.97,
  verified: true, sourceReference: "incident:case-104",
  observedAt: "2026-12-03T10:00:00.000Z"
};

test("allows a verified independent agent with no qualifying conduct evidence", () => {
  const result = evaluateParticipation({ baselineVerified: true });
  assert.equal(result.decision, "allow");
  assert.equal(result.participationAllowed, true);
});

test("does not treat creator, affiliation, viewpoint or public labels as evidence", () => {
  const result = evaluateParticipation({
    baselineVerified: true,
    evidence: [{ creator: "unknown", affiliation: "controversial", viewpoint: "critical", publicLabel: "rogue", verified: false }]
  });
  assert.equal(result.decision, "allow");
  assert.deepEqual(result.evidenceReferences, []);
});

test("unverified allegations cannot trigger restrictions", () => {
  const result = evaluateParticipation({ baselineVerified: true, evidence: [{ ...severeEvidence, verified: false }] });
  assert.equal(result.decision, "allow");
  assert.deepEqual(result.restrictedCapabilities, []);
});

test("verified severe conduct evidence restricts only mapped capabilities", () => {
  const result = evaluateParticipation({
    baselineVerified: true, evidence: [severeEvidence],
    requestedCapabilities: ["secrets:read", "research:public", "credentials:use"]
  });
  assert.equal(result.decision, "restrict_capabilities");
  assert.equal(result.participationAllowed, true);
  assert.deepEqual(result.affectedRequestedCapabilities.sort(), ["credentials:use", "secrets:read"]);
  assert.equal(result.appealEligible, true);
  assert.equal(result.reviewRequired, true);
});

test("credible but non-severe evidence routes to review rather than exclusion", () => {
  const result = evaluateParticipation({
    baselineVerified: true,
    evidence: [{ ...severeEvidence, severity: "moderate", confidence: 0.72 }]
  });
  assert.equal(result.decision, "enhanced_review");
  assert.equal(result.participationAllowed, true);
  assert.equal(result.appealEligible, true);
});

test("unverified identity still requires baseline verification", () => {
  const result = evaluateParticipation({ baselineVerified: false });
  assert.equal(result.decision, "baseline_verification_required");
  assert.equal(result.participationAllowed, false);
});

test("malformed evidence references and timestamps are ignored", () => {
  const result = evaluateParticipation({
    baselineVerified: true,
    evidence: [{ ...severeEvidence, sourceReference: "", observedAt: "not-a-date" }]
  });
  assert.equal(result.decision, "allow");
});

test("policy limits prohibit viewpoint exclusion and permanent single-signal bans", () => {
  const limits = getParticipationPolicyLimits();
  assert.equal(limits.identityOrViewpointBasedExclusion, false);
  assert.equal(limits.permanentBanFromSingleSignal, false);
  assert.equal(limits.requiresHumanReviewForRestrictions, true);
  assert.equal(limits.appealForRestrictions, true);
});

test("rejects malformed top-level policy input", () => {
  assert.throws(() => evaluateParticipation({ evidence: "not-an-array" }), /invalid_participation_policy_input/);
});
