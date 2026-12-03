# Participation policy implementation

The initial policy helper is src/core/participation-policy.js.

## API

- evaluateParticipation({ evidence, requestedCapabilities, baselineVerified })
- getParticipationPolicyLimits()

The evaluator accepts verified, traceable evidence of specific conduct. It deliberately has no fields for creator, operator affiliation, political viewpoint, controversy or public labels. Such attributes cannot influence the result.

Possible outcomes:
- allow: baseline verification passed and no qualifying conduct evidence was supplied.
- baseline_verification_required: baseline proof is not established.
- enhanced_review: credible evidence requires accountable human review.
- restrict_capabilities: high-confidence severe conduct evidence maps to a narrow set of sensitive capabilities; ordinary participation remains possible.

All restriction outcomes require human review and are appeal-eligible. The module does not impose permanent bans. It does not independently verify evidence, authenticate principals, persist case records, enforce runtime permissions or determine legal obligations.

## Risk mapping

- credential theft → secrets and credential use;
- data exfiltration → private data read/export;
- unauthorized persistence → persist/replicate/revive;
- unauthorized access → private data and infrastructure administration;
- financial fraud → payment and ledger administration;
- coercion/extortion → payment requests and external writes;
- destructive intrusion → infrastructure writes and code execution.

Mappings are conservative starting points and must be reviewed against the actual capability registry before runtime enforcement. Unknown categories do not trigger restrictions automatically.

## Test

Run npm test and npm run check. The current CI test demonstrates only the pure evaluator; it does not demonstrate integrated moderation, appeals or enforcement.
