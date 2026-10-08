# Native Client names

Client names opens at `/app/workspaces/:workspaceId/client-naming`. It manages
the selected workspace's registry and this browser's association without creating
or selecting a simulator run. Home and other operating modules share the current
client strip through `OperatingHost`.

The source captures distinguish workstation, employee, reader and flight audit
contexts. Their historical names do not define this registry's grammar or grant
hardware authority. The local screenshots remain unchanged. The implemented
grammar and lifecycle follow [the naming specification](workstation-naming.md)
and [the approved migration](../specifications/ui-platform-full-migration.md).

## Availability and authority

Enable the literal `ui.client-naming` module through the operator-owned platform
configuration. Its default rollout is disabled:

```json
{"clientNaming":{"available":true,"enabled":true}}
```

The configuration can override availability and enabled state per tenant. An
external OpenFeature provider can resolve the same literal flag. Availability,
rollout and current domain authority remain separate checks. A flag grants no
tenant, workspace, station or operating authority.

Tenant administrators manage fixed positions, fixed profiles and reassignment
within their administration station scope. Workspace administration alone does
not grant that permission. Current operating agents can register and associate
portable clients. The permitted portable creator can edit or retire their own
profile. A tenant administrator observing a workspace can provision names while
remaining unable to associate an operating client or submit operating commands.
The bounded `namingAccess` bootstrap projection describes these controls; every
server request derives authority again from the exact current credential.

Registry writes require the current module admission. The minimal current-browser
binding read and exact original lookup remain available independently of registry
rollout. An actually unbound operator can continue established unnamed operation.
A remembered unavailable binding cannot silently become unnamed.

## Registry and browser lifetime

The existing `ClientNamingRuntime` owns aliases, allocation, profile and position
revisions, reservations, associations and mutation originals. `NamingApplication`
adapts the canonical native credential and Tenancy access to that owner. It creates
no legacy session and copies no domain mutation dispatcher.

Fixed codes retain the station, terminal alias, location alias and logical position
grammar. New canonical mapping IDs are opaque UUIDs generated once at submission.
Matching raw maps reuse their exact IDs and reserved aliases. Gate and Lobby remain
separate locations. Alias suggestion pads only a legal short raw label and requires
an available alias. It does not truncate or normalize raw labels. Portable NOMAD
allocation is atomic, bounded and keeps retired reservations.

Profile labels can change without changing a portable code. Fixed reassignment
keeps the profile identity and changes its assigned position and code. Same-station
reassignment refreshes the association epoch and capture reference; the first
explicit forget uses that current revision. Cross-station reassignment leaves the
old station association unavailable until explicit setup. Fixed station selection
derives from the selected active position and remains disabled. Portable movement
changes this browser's current station while retaining the profile and code.

Names outlive run reset and service restart. Forget detaches this browser; it does
not delete the profile, position, reserved code or original evidence. Retirement
removes fresh choices and capture authority while preserving reservations and
admitted originals. Another device's binding remains separate.

The native browser reference belongs to its actor and credential realm. Same-browser
signout and relogin retain only harmless reference metadata and revalidate current
access and binding. Another actor or realm cannot adopt it. The exact device
credential independently fences all fresh and deferred requests. Original lookup
never installs another device's association cookie.

## Public protocol and original recovery

The native resource prefix is
`/api/v1/app/operations/platform/workspaces/:workspaceId/client-naming`:

| Method and relative path | Purpose |
| --- | --- |
| `GET /` | Current permitted registry and administration controls |
| `GET /current` | Bounded unnamed, named or remembered-unavailable browser state |
| `GET /browser-reference` | Current harmless binding identity and revisions |
| `POST /positions`, `POST /profiles` | Register one exact original mapping or profile |
| `POST /profiles/:id/update`, `POST /profiles/:id/retire` | Edit, reassign or retire the exact profile revision |
| `POST /positions/:id/retire` | Retire the exact logical position revision |
| `POST /associations`, `POST /associations/forget` | Explicitly replace or detach this browser's expected binding |
| `GET /associations/:id` | Current authorized association context |
| `GET /operations/:operationId` | Existing naming receipt compatibility lookup |
| `GET /operations/:operationId?original=1` | Authoritative absent or exact committed original |

Origin, CSRF, credential, current module and domain authority are checked through
body completion and protected delivery. Naming mutations use their existing
protocol receipts. They do not invent a run-style pending receipt.

The existing actor/realm `OriginalOperations` index now retains a strict union of
run-command and naming-request summaries. Its run snapshot, subscription and resolve
interfaces remain intact. Naming summaries retain exact operation, path intent,
input, targets and applicable browser reference, plus bounded interpretation.
They retain no receipts, arbitrary error messages, cookies, CSRF or credential
bytes. A one-way credential-reference digest fences explicit unsent replay.
Recognized old v1 rows are sanitized. Unknown opaque bytes remain unchanged and
block new dispatch until recovery.

Registry mutations have no browser-binding expectation. Association save and forget
retain their exact reference and expected revisions. Recovery checks exact
realm, actor, tenant, workspace, action, target, operation and input before installing
a receipt under the current `ContextLease`. Current-authorized same-actor lookup
can remain lawful after fresh fixed-edit authority is withdrawn; it does not restore
that fresh authority or a retired private draft.

Transport failure and denied postcommit delivery remain uncertain. A strict
`namingRejection` with exact operation, action, target, input and `effect:none` can
settle rejection only at an actual rollback boundary. Generic errors and malformed
or mismatched outward markers cannot establish absence. Explicit replay requires
typed authoritative absence, the same exact credential digest, unchanged input and
targets, and current lease, module and domain checks. Replacement devices reconcile
committed originals only. No automatic replay or bare-404 absence inference exists.

## Shared capture and protected UI lifetime

`OperatingHost` owns one bounded naming controller beside the existing operational
context. It exposes naming through the public runtime and module context. It adds
no second operational subscription, original index or context authority.

`OperatingRuntime.command` retains its fifth optional `NamingCapture | null`
argument. Omission captures the current browser once; explicit null is deliberate
unnamed input. UUID, body, revisions and workstation freeze before capture awaits.
The originating lease is checked again before original persistence and dispatch.
Capture headers remain outside the unchanged v1 command body. Original recovery
uses the saved capture and never recaptures a current name. Concurrent capture
awaits recheck the existing original owner before another request can be retained.

Changing actor, credential realm/device, naming scope or module ownership closes
private intent. The host also tracks bounded naming scope stamps for workspaces
whose originals were recovered globally without mounting Client names. Actual
membership or administration-station withdrawal retires volatile naming receipts
through the existing Originals owner while preserving safe terminal intent and
interpretation. It does not alter run-original ownership.

Current registry refresh can update saved authority without overwriting a newer
draft. Confirmed saves remain confirmed when the follow-up read fails. Original
recovery preserves the original submitted label and exact newer local selection.
Held association and forget responses reread the current browser binding; their
old returned binding cannot replace another tab's newer setup.

The view uses public `@airline/ui` controls, semantic tokens and local CSS Modules.
It imports no legacy UI, global feature styles, raw Radix controls or another
feature's private implementation. Feature selections accept only current active
option IDs. This prevents an empty option-installation notification from erasing
an exact selected intent. Explicit discard and label clearing remain deliberate
actions. Moving that guard into the shared Select would require separate proof
for controlled and uncontrolled values, removed options and form reset; this slice
does not change that public control contract.

## Verification boundaries

The [scoped acceptance plan](../agents/acceptance/ui-platform-migration-14.json)
retains the original three criteria and all six case identities. Public proof is
in `product-client-naming.test.ts`, `product-naming-ownership.test.ts`,
`product-naming-realm.test.ts`, `product-naming-restart.test.ts` and the complete
`platform-client-naming.spec.ts`. `product-naming-imported.test.ts` covers the
existing native imported-flight apply protocol through checked Sources setup.
Independent reads inspect registry, binding, original requests, receipts and actual
synthetic store effects. Restart tests kill and restart the real service. Retained
pre-naming originals keep their exact bytes through two real upgrades.

| Original case | Evidence assessed |
| --- | --- |
| `naming.registry.public` | Native run-independent fixed/NOMAD registry, raw/canonical aliases, authority contrasts, derived fixed station, movement, reassignment, forget and retirement |
| `naming.registry.transition` | Held native bodies, exact expected revisions, retired reservation, lost allocation/retirement delivery, real restart and one exact effect |
| `naming.transitions.public` | Actual compiled two-tab drafts, confirmed-save read failures, lost registration/save recovery, keyboard/mobile/theme and newer selected intent |
| `naming.transitions.transition` | Membership/station narrowing, failed first current read, held returned bytes, exact credential replacement, global private receipt retirement and same-credential replay fences |
| `naming.attribution.public` | Current naming headers outside unchanged command body; exact actor/profile/code/raw location/route in original and export, immutable bounded naming facts in history; unchanged pre-naming compatibility |
| `naming.attribution.transition` | Old fresh capture fenced by reassignment, station move, forget, retirement and credential replacement; admitted lost originals retain immutable attribution and one effect |

Registry operations are synchronous local transactions. They have no remote
provider cursor, background ingestion or remote pending settlement. A held committed
HTTP response represents delivery uncertainty. Native simulator proof does not
establish later provider or reader behavior.

Imported-flight apply has a separate existing original input and captured source
pin. Its public regression provisions an actual native training workspace and
source connection, tests, syncs and activates the independent synthetic provider,
then imports its real record. Missing naming and a body held across association
replacement produce no saved original or local effect. A dropped committed reply
recovers one exact input, derived envelope and immutable attribution after profile
retirement, forget and a later source revision. History retains the original
bounded facts; export retains the exact raw naming evidence. The effect changes
the local synthetic flight and creates no provider write.

Source gate and connected party commands, local customer fields, scanner arm/ingress,
Gate presentation, training presentation and deliberate demo continuations retain
their respective migration owners. Final feature proof must assess those actual
consumers instead of substituting a naming registry assertion.

Full logs, source/probe snapshots, certified build receipts and raw browser artifacts
remain under `.scratch/ui-platform-full-migration/naming14-evidence/`. Compiler,
fixture and incorrect-expectation failures remain diagnostics. In particular,
the initial cross-station automatic-follow expectation, stale sibling setup and
membership-only original-GET403 expectation do not receive implementation RED
credit. The first imported probe expected an attribution DTO in history; the
established contract exposes bounded facts, so that expectation is diagnostic.
Controlled outward receipt and marker faults are labeled as such; they do
not claim the native server produced foreign original data. Parent acceptance,
separate Standards and Spec review, and the verifier determine closure.
