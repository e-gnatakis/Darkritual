# Repository governance requirements

**Inspection date:** 2026-12-08  
**Inspected branch:** `main` at `ed6fe867b3efbfcf303c7aca1c8449e3ee1bb09f`

The GitHub API inspection reports:

- `main.protected = false`
- Classic branch protection is disabled.
- Required status-check enforcement is off and the required-check list is empty.
- Repository/inherited rulesets query returned an empty list.
- The available GitHub connector can inspect these settings but does not expose a branch-protection or ruleset mutation action. No settings have been changed.

## Required owner configuration

In GitHub, open **Settings → Branches → Add branch protection rule** (or create a repository ruleset targeting the default branch `main`).

Configure:

1. Branch name pattern: `main`.
2. Require a pull request before merging.
3. Require at least one approving review.
4. Dismiss stale approvals when new commits are pushed.
5. Require conversation resolution before merging.
6. Require status checks to pass before merging; select the job checks:
   - `test`
   - `postgres-integration`
   - `browser-e2e`
   - `Analyze JavaScript and GitHub Actions` (CodeQL)
7. Require branches to be up to date before merging.
8. Block force pushes and branch deletion.
9. Apply the rule to administrators as well; do not allow routine bypass.
10. If available, enable secret scanning and push protection under **Settings → Code security and analysis**.

Do not require a check context that is not present in the selected branch's actual check-run list. After configuring the rule, push a harmless test commit on a disposable branch and open a PR to verify that each required check is recognized and that direct pushes to `main` are blocked.

## Evidence and limits

The latest integration CI run is recorded in the security matrix. Successful CI on a feature branch does not protect `main` until the rule is actually enabled. Secret-scanning availability/state was not confirmed by the repository metadata response and must be checked in the UI.

Until these settings are enabled and verified, repository governance remains a Phase One blocker.
