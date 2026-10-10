# Named Administration agent verification

Named Administration uses the compiled `administration.v1` profile and shared
task runtime. OpenRouter proposes typed intents. The server resolves current
resources, asks bounded questions and presents exact ordered tools. Human
approval does not execute them. Explicit execution uses current native and AI
authority, separate secure input and one original receipt per committed effect.

The [specification](../specifications/live-account-management.md) owns behavior.
The [setup guide](product-identity.md#live-account-management) covers protected
model configuration, offline bootstrap and explicit installation/grant setup.
Normal named configuration writes require the agent workflow. The trusted native
test fixture and retained Demo presentation have separate purposes.

## Current model

Administration selects OpenRouter `openai/gpt-6-luna` (GPT-6 Luna). Its forced
Chat Completions function call sets `reasoning_effort: "none"`. The
[model update plan](../agents/acceptance/administration-luna.json) and
[current model manifest](../../.scratch/administration-luna/acceptance/current.json)
record this follow-up. The
[live result](../../.scratch/administration-luna/probes/publication-01/live-openrouter-result.json)
and [typed plan](../../.scratch/administration-luna/probes/publication-01/live-openrouter-plan.json)
record the requested model, approved originals and canonical synthetic login.
The result's model field identifies the configured request, rather than a returned
provider model field. The live connection receives the exact Luna ID and has no
local model fallback.

The independent HTTP fixture rejects Luna function calls without the required
reasoning setting. Its
[failed probe](../../.scratch/administration-luna/probes/model-switch-red-02.log)
and [passing probe](../../.scratch/administration-luna/probes/model-switch-green.log)
cover the changed request, unchanged other-model behavior, approval, restart and
blocked request recovery after provider failure. Separate
[Standards](../../.scratch/administration-luna/reviews/standards-publication.md) and
[Spec](../../.scratch/administration-luna/reviews/spec-publication.md) reports assess this delta. Publication refreshes the same model proof against
the current main baseline and includes the Administration and controls browser
cohorts. The initial model run remains historical in `acceptance/attempt-01`,
with its [Standards](../../.scratch/administration-luna/reviews/attempt-01/standards.md)
and [Spec](../../.scratch/administration-luna/reviews/attempt-01/spec.md) reports.

Check the model update's freshness with:

```sh
scripts/agent-env.sh pnpm acceptance:status \
  --plan docs/agents/acceptance/administration-luna.json \
  --manifest .scratch/administration-luna/acceptance/current.json \
  --reviews .scratch/administration-luna/reviews/reviews.json \
  --tickets .scratch/administration-luna/issues
```

## Administration implementation checkpoint

The [version-2 plan](../agents/acceptance/live-account-management.json) maps each
ticket criterion and transition case to public proof. The
[accepted implementation manifest](../../.scratch/live-account-management/acceptance/current.json)
records the successful historical fixed-source run. The separate
[Standards report](../../.scratch/live-account-management/reviews/final/standards.md)
and [Spec report](../../.scratch/live-account-management/reviews/final/spec.md)
verify its evidence. Their [combined record](../../.scratch/live-account-management/reviews/review.md)
preserves both axes. The [closed ticket](../../.scratch/live-account-management/issues/01-live-accounts.md)
and [closure log](../../.scratch/live-account-management/acceptance/closure.log)
record completion. Earlier attempts and isolated probes remain historical evidence.

The Luna follow-up has its own acceptance above. It preserves the implementation
checkpoint's original provider plan and result files. Later source or requirement
changes need their own acceptance.

The public proofs cover compound configuration/onboarding, actual employee login
and traveller check-in, scoped discovery/delegation, all account lifecycle tools,
and current authority after real model/hash waits. A genuine process crash before
credential commit requires secure reentry. A second restart preserves the committed
original. Lost replies recover through protected reads and never resubmit a secret
automatically. The live provider proof uses synthetic accounts and a temporary
database, then checks canonical login and shared receipts.

## Catalog and transition evidence

Run `scripts/agent-env.sh pnpm ui:catalog`. The affected entries render actual
feature components and owned controls:

- [Administration task entry](http://127.0.0.1:6006/?path=/story/app-administration-tasks--overview).
- [Exact plan review](http://127.0.0.1:6006/?path=/story/app-administration-agent--plan-review).
- [Ambiguity question](http://127.0.0.1:6006/?path=/story/app-administration-agent--ambiguity).
- [Long agent content](http://127.0.0.1:6006/?path=/story/app-administration-agent--long-content).
- [Long directory content](http://127.0.0.1:6006/?path=/story/app-administration-directory--long-content).

`tests/browser/ui-controls.spec.ts` exercises keyboard selection, disclosure,
masked empty secure input, Agent/Inspect entry and long content at 320 pixels in
light and dark. Operational browser tests verify the real service and independent
model fixture. They hold actual responses to prove newer draft/plan preservation,
same-actor credential retirement, and authority withdrawal during approval.

The accepted browser run keeps its
[production build receipt](../../.scratch/live-account-management/acceptance/attempt-06/browser-artifacts/build-receipt.json)
and fresh local screenshots:

- [Agent at 320 pixels in dark mode](../../.scratch/live-account-management/acceptance/attempt-06/browser-artifacts/test-results/saas-14/ui-controls-Administration-86ceb-g-content-and-narrow-themes/app-administration-agent--long-content-dark-320.png).
- [Read-only directory at 320 pixels](../../.scratch/live-account-management/acceptance/attempt-06/browser-artifacts/test-results/saas-14/ui-controls-Administration-86ceb-g-content-and-narrow-themes/app-administration-directory--long-content-light-320.png).
- [Empty secure input and explicit execution](../../.scratch/live-account-management/acceptance/attempt-06/browser-artifacts/test-results/saas-14/ui-controls-Administration-86ceb-g-content-and-narrow-themes/agent-secure-input-empty-320.png).

Preflight review found a plain credential-value admission gap and stale named
recovery instructions. The original failed probe remains in
`.scratch/live-account-management/probes/credential-plain-main-red.log`.
The repaired public probes check conventional labelled credentials with zero
model requests and zero durable tasks. The cases include plain text, JSON and
escaped/Unicode quotes, Markdown, compound field keys, authorization headers,
parentheses and reverse noun phrases. Clarification answers cannot add credential
values to saved work. Typed model strings reject with a sanitized error.
The later failed format/name
probe remains in `probes/credential-formats-and-name-main-red.log`. Valid reset
requests accept unquoted full display names and use separate secure input.
The final labelled-value repairs preserve
`probes/credential-parenthetical-reverse-main-red.log` and the same passing public
probe in `probes/credential-parenthetical-reverse-main-green.log`.
The complete common-format probe preserves
`probes/credential-common-formats-main-red-02.log` and its repaired counterpart
`probes/credential-common-formats-main-green.log`. Canonical keyword-containing
usernames and email addresses remain valid.
The guide now describes shared durable originals and qualifies the retained Demo
recovery path. Review also required compiled workspace authority and precommit
credential restart proofs; both are now public tests.

Attempt-04 passed the repository, API, restart, identity and browser checks. Its
live provider check stopped before approval because overlapping onboarding and
membership intents produced a duplicate action. The public reproduction remains
in `probes/overlapping-intents-main-red-02.log`; the same repaired proof is
`probes/overlapping-intents-main-green.log`. Exact duplicate assignments now
normalize before approval. Real role/scope changes and withdrawal/restoration
sequences still produce ordered native effects and audit entries.

The safe planning capture also records a provider response that omitted a
membership role. The service correctly paused with no effect. The live verifier
can answer only that exact bounded question with `member`, which its original
goal already states. It preserves the original goal/task and initial/final typed
captures. Other question kinds still fail this proof. No compiler role default
was added.

Attempt-05 stopped after type checking found four missing SQL result projection
types in the new probes. The declarations were repaired without changing runtime
behavior or assertions. Attempt-06 supplies the historical complete implementation checkpoint;
its [live provider result](../../.scratch/live-account-management/probes/live-openrouter-result.json)
and [safe typed planning capture](../../.scratch/live-account-management/probes/live-openrouter-plan.json)
confirm the configured connection independently of the model fixture.

The accepted [shared runtime and synthetic Gate checkpoint](shared-agent-runtime-verification.md)
remains historical evidence for its fixed tree. This Administration change needs
its own current acceptance and uses the separately verified manifest above.
