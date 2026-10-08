# Native schema administration

Customer fields opens at `/app/workspaces/:workspaceId/customer-fields` for a
currently admitted named employee. Its metadata editor uses the shell's existing
operational transport and module context. It works without a simulator run.
The implemented ADR0014 remains the UI foundation.

Fields availability, the `ui.customer-fields` rollout, current workspace access
and explicit installation rights remain separate. Rollout defaults off. Tenant
or workspace administration permits metadata changes. It grants no preview,
field read/write/search/export/AI, scoped staff-reference or upstream-approval
right. The grant editor names each registered right and labels the saved grant
separately from newer editable choices.

The module owns its controller, request lease, current-context watch and retained
configuration intent. Every React effect setup creates a fresh controller; cleanup
closes that owner. Shared `@airline/ui` controls own primitive behavior, while
`Fields.module.css` owns this module's semantic layout and bounded table regions.

## Public paths and authority

Native routes use
`/api/v1/app/operations/platform/workspaces/:workspaceId/customer-schema`.
The allowlist contains GET context, registry and grants; POST registry permission
registration, drafts, preview, publish and grants; and DELETE the exact actor grant.
The existing Legacy path uses
`/api/v1/platform/workspaces/:workspaceId/customer-schema` with its own credential.
Both entrypoints delegate to the same SchemaApplication and CustomerSchemaRuntime
semantics. The Native path never substitutes a Legacy credential.

Native mutations require their current device, configured Origin and CSRF value.
The application captures actual tenant/workspace authority and exact installation,
then checks it again before effects and returned bytes. Connected installation
identity includes the selected namespace and environment. Source-generation and
permission-revision metadata invalidate held reads; they confer no authority.
Revocation exposes empty rights and revision zero, while restored grants expose
their current version. Optional run context remains compatible with the Legacy
synthetic path; the Native metadata editor does not manufacture a run.

The operational client prepares bounded text, boolean, integer, decimal,
measurement, date, instant, enum and reference definitions. It retains stable
field identities, explicit meaning, applicability, local required forms and list
or details layout. Provider mappings use bounded flat selectors and quarantine
invalid values. The rendered preview filters fields and rows by the selected
record kind and distinguishes known, null, unset, unavailable and quarantined
values. Complete empty inventory leaves an empty authorized preview.

Publication prepares registered customer rights, saves its captured draft, then
uses the captured expected-active revision for an immutable release. A random
bundle identity is configuration metadata. It is not an airline command UUID,
operational naming snapshot or authorization token. Field preparation never adds
check-in, bag, pass, Party or provider action authority.

## Configuration uncertainty

Permission intent captures its actor, exact installation, original input, expected
version, grant/revoke phase and draft revision before submission. Revoke captures
the saved grant being revoked rather than the editable checkbox draft. Publication
intent captures its complete bundle, installation, expected-active revision and
permissions/draft/publication phase.

Originals stay in browser session storage under their realm, actor, credential,
tenant and workspace owner. A lost reply keeps that exact original. Read-only
recovery reads current context, exact grants or registry, then current context
again. It confirms only the captured payload, version and completed phase. A
later different grant/release does not confirm the original or rebase its CAS.
Neither recovery path repeats a mutation. A newer same-context live draft remains
separate from the original. Leaving and returning restores that browser owner's
uncertainty; another signed-in device does not acquire it.

Unreadable own retained permission or publication evidence fences a fresh mutation
and preserves its stored bytes. The visible hint explains the unresolved evidence.
Current grants still describe present authority. Transient previews and metadata
requests are cancelled when their owner loses duty, rights, current source context
or module admission. Neutral newer definition intent survives a same-context
refresh; ordinary module departure disposes that transient editor.

## Public verification and transitions

The [original11 plan](../agents/acceptance/ui-platform-migration-11.json) preserves
the literal publication and permission criteria and their four case IDs. Public
proof lives in `tests/api/product-customer-schema.test.ts` and
`tests/browser/platform-customer-fields.spec.ts`. The API fixture uses canonical
Native/Legacy credentials, disposable SQLite and independent dynamic-port HTTP
providers. Its restart probe targets only its own process and reads supplementary
audit attribution only while that disposable writer is stopped.

The browser fixture uses real Native login, an activated controlled installation
and separately enabled Fields rollout. Its public stories cover local publication,
separate grants/newer choices, lost grant readback, typed provider/empty preview,
lost publication readback, current scope/source change, original remount/device
isolation and actual non-tenant-admin duty/rights/rollout withdrawal. Held replies
use the existing request-entry-claim helper and record actual wire completion.
Cancelled old replies demonstrate withdrawal guards; they do not establish a
completed-late-finally failure.

| Transition | Whole11 proof and boundary |
| --- | --- |
| Initial submission and deferred dispatch | Exact Native credential/body/installation authority, nine administration endpoints after real source-owner transfer and separate Native/Legacy configuration paths. No airline dispatch path is added. |
| Pending completion | Real held replies and body continuations check current device, workspace duty, field rights, source owner and installation before effects or private data installation. |
| Retry and lost reply | Committed grant/revoke/publication replies are lost deliberately. Exact read-only confirmation preserves newer intent without another mutation; later grants/releases keep uncertainty. |
| Restart and recovery | Graceful and owned forced service restart retain immutable releases/grants and audit attribution. Browser remount restores owner-bound originals; unreadable originals fence writes and another device stays independent. |
| Revocation and context replacement | A real tenant member loses workspace administration while explicit field rights remain. Grant revocation withdraws preview bytes; independent rollout withdrawal disposes Fields before old release. Separate installation and source-generation changes remain guarded. |
| Concurrent edit and refresh | Saved grants and immutable publication originals remain distinct from newer checkbox/definition drafts. Current access refresh preserves same-context neutral intent. Old request/action ordering is recorded without claiming an unexecuted late-finally path. |
| Weaker provider and empty inventory | Public selected-kind previews retain known/missing/quarantined values, then empty inventory. Ordered source ingestion, query/catalog/cursor/SSE and actual contribution/Party actions remain their existing authorities and later migration tickets. |

Run the original public commands through `scripts/agent-env.sh` and coordinate
complete builds, browser runs, broad checks and staged hooks with the integration
owner. Author logs and indexes stay under `.scratch/schema11/`; changed-behavior
RED/GREEN and preparation diagnostics remain separate. Normal checked branch
delivery, current Root acceptance and independent Standards/Spec reviews establish
closure. This developer note records behavior and proof boundaries; it is not a
review attestation. Tickets12 and13 remain unactivated by whole11.
