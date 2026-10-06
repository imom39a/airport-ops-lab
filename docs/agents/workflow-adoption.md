# Acceptance, commit checks and reporting

The user approved retro items 1, 2 and 6 on 2026-10-05. Extend the existing
execution workflow and acceptance runner. Preserve existing version-1 plans.

## Acceptance requirements

New plans use version 2. Each ticket criterion records its expected behavior
and applicable cases. A case names its setup, action, expected result, check
IDs and evidence paths. Include failure and context changes when applicable.
Reviewers assess whether these cases cover the agreed requirement.

The runner records actual command results. Verification requires current
source and requirements, intact results and evidence, and two separate resolved
review reports. Version-2 reviewers account for every criterion and case.
Missing proof, missing review, a failed check or changed source prevents closure.
Passing checks with missing reviews means awaiting review.

## Commit requirements

`pnpm check` runs the existing type check, automated tests and generated-contract
consistency check. A repository-managed local pre-commit hook runs it through
the pinned runtime wrapper for executable or verification changes.

The hook checks an isolated export of the exact staged Git tree. Preserve raw
blob bytes and executable modes. Archive attributes cannot omit or substitute
verification files. Select bootstrap and check tools from staged runtime pins;
unstaged pin drafts do not control the checked tree. Install its
dependencies from the local pnpm cache with a frozen lockfile. Keep workspace
dependencies inside the export. Retain the user's index and working files.
Reject a changed index, failed checks or unavailable dependencies. Full browser
acceptance remains a ticket-closure check.

Install the hook explicitly with the repository setup command. Preserve an
existing custom hook configuration unless the user chooses replacement.

## Reporting requirements

`pnpm acceptance:status` reads the plan, results, review records and optional
ticket directory. Recheck current fingerprints and artifact hashes. Report
current, stale, incomplete, failed, awaiting-review or accepted state, check
outcomes, criterion coverage, review findings and evidence paths. Use one
verification implementation for status and closure.

Keep full process output in log files. Default output shows progress, bounded
failure detail and a final summary. `--verbose` streams full check output.
Offer machine-readable JSON for status. Derive counts from evidence.

## Acceptance probes

- Remove a case or criterion from its review: closure fails.
- Remove proof, fail a check or edit source after a run: status reports the
  actual condition and closure fails.
- Leave a review unresolved: passing tests still report awaiting review.
- Stage a type error, then fix only the working file: commit fails.
- Stage a failing test: commit fails. A valid staged tree can commit while
  unrelated unstaged files remain untouched.
- Change the index during checks: commit fails instead of accepting another tree.
- Export-ignore cannot omit a staged failing test. Export-subst cannot alter
  source bytes. Unstaged runtime drafts cannot block a valid staged check.
- Duplicate reviewers stay awaiting review in every displayed review row.
  An interrupted check and its criterion stay failed even if a handler exits zero.
- Successful check output stays in its log. Failed output is bounded and links
  the full log. Verbose output remains available.

Pilot the checked mapping with the existing Gate-to-Lobby traveller regression.
Its proof must check the restored UI target and the passenger actually assigned
the seat. Do not change the operational UI or source-capture pixels for this work.
