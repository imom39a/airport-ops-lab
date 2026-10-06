# Agent execution workflow

This workflow applies to implementation, review and ticket closure in this repo.
The user selected transition testing, checked acceptance evidence, one browser
build per run and pinned runtime setup on 2026-10-05.

## Start

Run `scripts/agent-env.sh --doctor`. The wrapper reads `.nvmrc` and `package.json`,
selects an installed matching Node and verifies pnpm on the selected PATH.
An unavailable tool returns an actionable error. Run subsequent commands through
the wrapper, for example `scripts/agent-env.sh pnpm test`.

Read the relevant specification and [tracker conventions](issue-tracker.md).
Pin the review baseline. Record the ticket's criterion IDs, public evidence paths
and required check commands in an acceptance plan. Keep the plan in `docs/agents/acceptance/`
and the execution logs in `.scratch/<effort>/`. Source and requirement inputs in
the plan define which edits invalidate acceptance.

## Implement one behavior

Use the public boundary that proves the requirement: HTTP requests, browser
actions, provider effects or the CLI. Reproduce a changed behavior before repair.
Preserve the failed probe, then make the same probe pass. Existing green checks
are regression evidence; they do not replace a probe of the changed behavior.

For asynchronous changes, control the ordering instead of waiting an arbitrary
duration. [holdNextRequest](../../tests/browser/helpers.ts) holds one browser
request while a second action changes the current context or draft. Release the
request and assert the submitted envelope as well as the visible outcome.

For provider changes, use the independent HTTP fixtures in
[source-lab](../../tests/support/source-lab.ts). The
[pending provider matrix](../../tests/api/provider-party-pending.test.ts) shows
how to change mandatory facts after admission and inspect original identities,
mixed outcomes and actual effect counts. Exercise each newly supported protocol
through its public interface with equivalent cases.

## Review transitions

The reviewer owns the judgment about whether the evidence covers the requirement.
Both Standards and Spec reviewers read this section when the change affects an
operation, asynchronous UI state, authorization or a provider protocol.

List each path that can produce the same effect. Compare its operational meaning
with the immediate path. Use this table to identify applicable probes. Mark a
nonapplicable row with a reason in the review report.

| Transition | Evidence to assess |
| --- | --- |
| Initial submission and deferred dispatch | Exact current identity, mandatory facts and authority before effects |
| Pending completion | Changed, deleted, missing or mismatched facts cannot establish an invalid effect |
| Retry and lost reply | Same original intent and receipt; no repeated effect; altered reuse rejects |
| Restart and recovery | Retained identity, interpretation and uncertainty fences; current access still applies |
| Revocation and context replacement | Unauthorized data disappears; drafts and original recovery stay bound to their actor and installation |
| Concurrent edit and refresh | The refresh updates authority without overwriting newer unsaved intent |
| Weaker provider and empty inventory | Public preview, ingestion and live views preserve unavailable ordering, timestamps and replay |

Match probes to the actual entry points across modules. A passing test at one
entry point does not demonstrate another path's behavior. Compare provider facts
and effects independently of the application's validation code.

Review a fixed source tree. Keep the Standards and Spec reports separate.
Resolve actionable findings and rerun affected checks after changes. Each review
attestation identifies its reviewer, report, source fingerprint, requirement
fingerprint and plan digest. Changed criteria or requirements require fresh review
even when the code remains the same.

## Run acceptance

Use the plan for the current scope:

```sh
scripts/agent-env.sh pnpm acceptance:run --plan docs/agents/acceptance/workflow-improvements.json --out .scratch/agent-workflow-improvements/acceptance
```

Use a fresh output directory for each attempt so earlier evidence remains intact.
The runner records actual command results and hashes the plan, requirements,
source inputs and logs. The checked-in example covers these workflow changes.
Create the next plan from that effort's agreed criteria and checks.

The browser runner builds production assets once per invocation. Each cohort
still receives fresh databases and provider processes. A prepared build receipt
binds the source and asset content. An altered receipt or changed input stops the
run. Direct Playwright use prepares its own build when no receipt is supplied.

Write review attestations after the reviewers finish, then verify:

```sh
scripts/agent-env.sh pnpm acceptance:verify --plan docs/agents/acceptance/workflow-improvements.json --manifest .scratch/agent-workflow-improvements/acceptance/manifest.json --reviews .scratch/agent-workflow-improvements/reviews/reviews.json --tickets .scratch/agent-workflow-improvements/issues
```

The verifier requires complete successful checks, current fingerprints, intact
logs, criterion evidence and separate resolved reviews. With `--tickets`, it also
compares the exact ticket checkbox text and IDs with the plan. Retain the original
reports and logs beside the manifest.

These checks establish evidence integrity and freshness. The reviewer still
assesses whether a test proves the intended behavior. A manually supplied review
attestation records that assessment; a file existing is not semantic proof.

## Close tickets

Evaluate each criterion against its evidence and resolve both review axes.
Check the applicable boxes and run manifest verification before setting a ticket
to `done`. Refresh the derived board. Preserve the completed planning parent.

Link durable verification notes to the plan and accepted manifest. Keep one current
acceptance result; retain earlier runs as history. Record only the explanation
needed to assess behavior and delivery limits in prose. Counts, fingerprints and
command outcomes belong in the manifest rather than repeated manual summaries.
