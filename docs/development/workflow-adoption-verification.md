# Acceptance, commit checks and reporting verification

The user approved retro items 1, 2 and 6 on 2026-10-05. The
[requirements](../agents/workflow-adoption.md) and
[version-2 acceptance plan](../agents/acceptance/workflow-adoption.json) define
this scope. Future sessions follow the [execution workflow](../agents/execution-workflow.md).

New plans record expected behavior and setup, action and result for each case.
Independent Standards and Spec reviews account for every criterion and case.
Existing version-1 plans retain their original schema and review contract.

`pnpm check` runs types, automated tests and generated-contract consistency.
The installed local pre-commit hook checks raw staged Git blobs with their
executable modes, staged runtime pins and offline frozen-lockfile dependencies.
Unstaged edits stay intact. The hook rejects changed indexes and failed checks.
Its detailed logs survive deletion of the temporary checkout.

Status and closure use the same verification. They recheck input fingerprints,
proof, logs and review coverage. Compact output links full logs; verbose output
and JSON remain available. Duplicate reviewers and interrupted checks cannot
display accepted evidence.

## Verification record

At the delivered checkpoint, the verifier returned `accepted`. The pinned
environment, composite checks, production build and browser pilot passed.
Both independent reviews are resolved. Exact ticket inventory verification
confirms closure eligibility for every mapped ticket. Current execution paths:

- `.scratch/workflow-adoption/acceptance/manifest.json`
- `.scratch/workflow-adoption/reviews/reviews.json`
- `.scratch/workflow-adoption/hook-verification.json`
- `.scratch/workflow-adoption/issues/`

The executable changes are committed in `1b910b3` and `0a97c1c`. Original independent
reports are `reviews/standards-0a97c1c.md` and `reviews/spec-0a97c1c.md` within that
effort. The installed hook checked the real commits. It also blocked the rejected
fixture attempt, demonstrating failure enforcement in the primary checkout.

After integration into local `main`, a fresh acceptance run passed on the merged
UI. Current independent reports are `reviews/standards-e6140e1-workflow.md` and
`reviews/spec-e6140e1-workflow.md`. They verify the workflow criteria, retained
probes and current Gate-to-Lobby pilot. Current review bindings establish
acceptance and exact ticket closure eligibility. The earlier accepted execution
remains in `history/pre-scanner-ui-merge-acceptance/` within the effort.

The manifest owns counts, command outcomes and fingerprints. Review records
bind separate reports and case coverage to those same inputs. Full output and
earlier attempts remain local. Read current status with:

```sh
scripts/agent-env.sh pnpm --silent acceptance:status --plan docs/agents/acceptance/workflow-adoption.json --manifest .scratch/workflow-adoption/acceptance/manifest.json --reviews .scratch/workflow-adoption/reviews/reviews.json --tickets .scratch/workflow-adoption/issues --json
```

Independent review reproduced archive exclusions, unstaged runtime interference,
duplicate-review display and graceful-interruption display failures. The repairs
have public Git and CLI regression probes. The full suite also exposed an
existing rate-budget fixture race. Controlled polling now lets that fixture
establish its manual request budget and changed provider facts before retries.
Its original HTTP, receipt and independent effect assertions remain intact.

The browser pilot returns from Gate's Avery selection to Lobby's Noah selection,
assigns Noah seat 20B through the public UI, and inspects the service snapshot.
Avery retains the original seat and Gate selection. Browser screenshots remain
local in `test-results/`.
