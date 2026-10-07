# Native Sources administration

Sources opens at `/app/workspaces/:workspaceId/sources` for a currently admitted
named employee. It works in a connected workspace without a simulator run. The
shell supplies its existing operational transport and context capture. The
module owns one source observation stream under that lease.

Each React effect setup creates and starts a fresh controller. Cleanup disposes
that same owner and its stream. Development StrictMode and return navigation
therefore obtain current observations under a live owner. Disposal stays terminal.

`sources.available`, `sources.enabled`, the `ui.sources` rollout, current source
permissions and provider readiness remain separate. Rollout defaults off.
Approved connection profiles and credential references stay server-owned.
Preparation selects a profile identifier. The browser supplies no endpoint,
adapter namespace or secret value.

Native source routes are under
`/api/v1/app/operations/platform/workspaces/:workspaceId`. Reads include
connections, exact connection detail, snapshot, comparison and source events.
Configuration actions include create, update, Test, Preview, Sync, Rotate,
independent ingestion/dispatch pause, activation, explicit owner transfer and
rollback. Mutations require the exact current named credential, configured
Origin and its own CSRF value. Native requests do not substitute a valid legacy
cookie when the named credential fails.

Test updates connectivity evidence. Preview returns permitted provider facts
without ingesting them. Sync is explicit ingestion. Complete empty inventory
removes absent records; partial inventory preserves known facts and its actual
coverage limits. Flat inventory has no fabricated checkpoint, replay, upstream
time or revision. The public contracts retain these distinctions.

Current bindings retain capability, carrier, station, connection, installation,
namespace, configuration version/fingerprint, mapping and policy. Transfer and
rollback use a current comparison and create a fresh source generation. A
primary display connection cannot replace another capability owner's identity.
Review shows the active and candidate carrier/station scopes and every actual
current capability/carrier/station/connection row from the returned comparison.

Each card owns its prepared scope/capabilities, masked credential draft, feedback
and action completion. Raw carrier/station text stays editable until explicit
Save. Accepted older replies cannot clear newer draft revisions. Source evidence
changes retire Preview and Review. Restoring the same server fingerprint cannot
revive an abandoned comparison. Obsolete completion cannot clear a newer action.

Configuration actions keep their existing result semantics. A lost or denied
reply does not create an original-operation receipt and never triggers resend.
A decoded success remains confirmed if a later current-state refresh fails.

Native09 controls reject dispatch resume, activation or synchronization only
when they would wake unsupported unresolved originals. The temporary bridge
returns `RECONCILIATION_REQUIRED` before the relevant mutation. Explicitly paused
dispatch still permits ordinary observation ingestion. The retained legacy
original probe has no durable realm or user credential reference in its old
dispatch schema. Its provider secret reference identifies the provider account.
Source10 owns supported exact-original recovery and explicit lawful resumption.
Source09 does not reinterpret the original UUID, body, actor, key or destination.

## Public verification

The [scoped plan](../agents/acceptance/ui-platform-migration-09.json) maps the
original criteria and six case IDs to the public API and compiled browser probes.
Use the repository execution workflow and coordinate complete builds, browser
runs, broad checks and staged hooks with the integration owner. Native setup and
independent provider inspection live in `tests/support/product-sources-fixture.ts`
and `tests/browser/support/product-sources.ts`.

The dedicated development regression starts the actual Vite/React entry on a
dynamic port with a real named native Sources grant. It checks visible native
observations, one current stream, teardown and remount, exact retained owners
and effect-neutral reads. Run it with
`scripts/agent-env.sh pnpm exec playwright test --config tests/development/sources.config.ts`.
Each invocation keeps fresh reports and owned resource facts under
`.scratch/sources09-development/`. It uses temporary provider/service stores and
has no production build or fixed browser port.

| Transition | Source09 proof and boundary |
| --- | --- |
| Initial submission and deferred dispatch | Native current admission, body checks and approved configuration policy; native09 bridge rejects unsupported original wake-up. Actual airline-original dispatch belongs10. |
| Pending completion | Held provider/body continuation checks exact credential, rollout and configuration. Returned comparison/preview/configuration bytes remain under their originating lifetime. |
| Retry and lost reply | Actual committed configuration drop/denial is read back independently; no automatic repeat or invented receipt. Airline-original retry remains10. |
| Restart and recovery | Existing source restart reconciliation remains in the shared domain. Native09 bridge preserves unresolved original evidence; actual supported original restoration remains10. |
| Revocation and context replacement | Exact device/grant/rollout/workspace changes withdraw protected data and streams. Another authorized device remains independent. |
| Concurrent edit and refresh | Held accepted rotation/save and old Review/Preview completion preserve newer same-context intent, unrelated cards and current action ownership. |
| Weaker provider and empty inventory | Independent controlled and flat HTTP providers prove complete empty preview, partial retention, complete removal, missing facts and no invented provider chronology. |

The narrow native source audit projection supports administration attribution.
It contains no original-command identities or recovery authority. Full source
original/evidence/retention views, imported-flight application, party actions,
Station handoffs and demo entry remain in their respective migration tickets.
Parent acceptance and independent Standards/Spec reviews establish ticket closure.
