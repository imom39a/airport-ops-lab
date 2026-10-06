# Fixed workstation names and portable NOMAD profiles

Date: 2026-10-05. Status: ready-for-agent; naming formats and test boundaries confirmed.

## Problem Statement

Airport agents need recognizable client names in Lobby and Gate work. The
current operating registration has an opaque identifier but no lasting readable
name. A browser may restore its actor-owned registration after refresh, while a
new demo run creates a new registration. Neither provides lasting readable client
identity. That makes desks harder to distinguish during shared work and
troubleshooting.

A fixed workstation can use its service position as a default name. A portable
client moves between stations and gates, so its name must stay independent of
its current assignment. Both formats must have a constant length. Airport
terminal and gate labels vary, and simple padding can collapse distinct labels.

The new names must not replace employee identity, operating registration,
reader binding, operational authority, or original-request evidence.

## Solution

Provide a small tenant-scoped naming registry and persistent client profiles.
An authorized administrator configures fixed service positions and their
aliases. An authorized airport agent can associate a client with a permitted
profile. Authorized portable-profile registration allocates its name once.
Ordinary unregistered browsers continue to support the existing lab journey.

A fixed workstation's default code has exactly 14 characters: station 3,
terminal alias 3, location alias 5, and position 3. The accepted example is
`JFKT04B12XXP01`.

A portable profile's code also has exactly 14 characters: `NOMAD` plus nine
Crockford Base32 characters. The accepted example is `NOMAD7K3M9X2Q4`.
Its name remains the same when its authorized work assignment moves.

Show the readable code beside the actual work location and current operating
context. Keep an immutable profile ID and the existing operating registration
separate. Preserve names through refresh, demo reset, and service restart.
Revalidate access and establish fresh operating and reader contexts as required.

## User Stories

1. As an airport agent, I want a readable client code on Home, so that I can identify the desk I am using.
2. As an airport agent, I want that code visible in Lobby and Gate, so that I retain client context while serving passengers.
3. As a facilitator, I want different clients to have recognizable codes, so that I can distinguish participants in a shared demonstration.
4. As an airport agent, I want a fixed workstation code to contain station, terminal, location, and position aliases, so that I can recognize its configured service position.
5. As an airport agent, I want every fixed workstation code to contain exactly 14 uppercase letters or digits, so that its width remains predictable.
6. As an airport agent, I want every portable code to contain NOMAD and a nine-character suffix, so that portable clients have a distinct recognizable name.
7. As an airport agent, I want portable codes to remain exactly 14 characters, so that mobility does not require a different identifier width.
8. As a tenant administrator, I want station aliases to identify configured IATA airport records, so that a city code cannot silently become an airport assignment.
9. As a tenant administrator, I want three-character terminal aliases, so that numerical, alphanumeric, and named terminals fit the chosen format.
10. As a tenant administrator, I want the official terminal label retained beside its alias, so that compact formatting does not discard source meaning.
11. As a tenant administrator, I want distinct terminal records to have distinct aliases, so that labels such as 4 and 04 cannot merge accidentally.
12. As a tenant administrator, I want each gate or counter to have a registered five-character location alias, so that the code width is constant.
13. As a tenant administrator, I want short gate labels to suggest readable X-padded candidates, so that routine setup is quick.
14. As a tenant administrator, I want collisions between B12, B12X, and B12XX rejected or resolved explicitly, so that padding cannot select the wrong location.
15. As a tenant administrator, I want longer or punctuated location labels mapped explicitly, so that their names fit without truncating source data.
16. As a tenant administrator, I want numerical, multi-letter, three-digit, trailing-letter, and leading-zero gate labels retained, so that airport-specific conventions remain usable.
17. As a tenant administrator, I want repeated setup of the same canonical location to reuse its existing mapping, so that it does not create a duplicate location.
18. As a tenant administrator, I want Gate and Lobby location aliases checked together, so that different service positions cannot produce the same full code.
19. As a tenant administrator, I want positions P01 through P99 accepted, so that each podium or counter position has a predictable suffix.
20. As a tenant administrator, I want position zero and position 100 rejected, so that invalid positions cannot silently widen or wrap the format.
21. As an airport agent, I want an unconfigured location shown honestly, so that the application does not invent a terminal, gate, or position.
22. As an airport agent, I want a fixed workstation name to stay at its configured position when a flight changes gate, so that equipment does not appear to move automatically.
23. As an airport agent, I want a NOMAD name generated once for my portable profile, so that moving between stations does not rename it.
24. As an airport agent, I want a compact alphanumeric portable suffix using the selected alphabet, so that I do not need a long decimal sequence.
25. As a tenant administrator, I want NOMAD suffixes to use the selected Base32 alphabet, so that generated names avoid the excluded suffix characters.
26. As a tenant administrator, I want generated portable aliases checked atomically for uniqueness, so that concurrent registrations cannot receive one alias.
27. As a tenant administrator, I want a conflicting generated candidate retried, so that a random collision does not expose duplicate portable names.
28. As a tenant administrator, I want retired portable aliases kept reserved, so that an old name cannot identify replacement equipment.
29. As an airport agent, I want my portable profile to retain its name when I change gate, so that its identity remains stable.
30. As an airport agent, I want my portable profile to retain its name when I move to another authorized station, so that the name does not impose a permanent airport assignment.
31. As an airport agent, I want unauthorized station assignments rejected, so that mobility does not expand my grants.
32. As an airport agent, I want the current station and work location shown separately from my NOMAD code, so that I can verify where I am servicing an operation.
33. As an airport agent, I want registration and association requests recoverable after a lost reply, so that retry does not allocate a second profile or name.
34. As an airport agent, I want my associated name restored after refresh, so that a new operating registration does not lose the client label.
35. As a facilitator, I want demo reset to preserve client names, so that replacing a synthetic run does not replace the clients.
36. As a tenant administrator, I want profiles and aliases to survive service restart, so that names are durable application records.
37. As an airport agent, I want signout to remove operational access while retaining only a harmless profile reference, so that a remembered name cannot restore my session.
38. As an authorized airport agent, I want profile association revalidated after signing in again, so that the current employee's grants control the new work.
39. As an airport agent, I want two tabs using one profile to show the same client name while keeping separate operating contexts, so that one tab cannot redirect another tab's work.
40. As an airport agent, I want an explicit authorized association when using another browser, so that the application cannot assume both browsers are the same physical device.
41. As a visitor, I want an unregistered browser to retain the existing private demo journey, so that naming setup does not block the demonstration.
42. As a visitor, I want any synthetic profile I register limited to my authorized demo scope, so that I cannot list or claim another customer's profiles.
43. As a tenant administrator, I want naming administration separate from airline transaction grants, so that provisioning a name cannot grant boarding permission.
44. As an observer, I want only permitted naming context displayed, so that read access does not imply permission to register or modify an operating profile.
45. As a tenant administrator, I want profile lookup and mutation checked against current tenant access, so that knowing a code cannot expose another tenant's registry.
46. As an airport agent, I want a friendly label separate from the generated code, so that a label edit does not alter the fixed-width identifier.
47. As a tenant administrator, I want a fixed profile reassigned explicitly to another registered service position with current revisions and uniqueness checks, so that stale administrative edits cannot overwrite newer assignments.
48. As an airport agent, I want a current assignment refresh to preserve newer unsaved setup intent, so that background updates do not overwrite my draft.
49. As an airport agent, I want profile changes to leave existing workstation IDs unchanged, so that commands and receipts retain their established meaning.
50. As an airport agent, I want names to provide attribution without granting authority, so that reader and passenger checks still protect each action.
51. As an airport agent, I want a reader to retain its explicit dated-flight, gate, readiness, and arming requirements, so that a new name cannot silently enable scanning.
52. As an airport agent, I want reader exclusivity enforced independently of shared profile names, so that another tab cannot take over my reader.
53. As an airport agent, I want profile or location replacement to fence stale new submissions, so that an old draft cannot execute under a different assignment.
54. As an airport agent, I want admitted work to retain its original actor, client attribution, target, and destination, so that movement cannot retarget a pending request.
55. As an airport agent, I want a lost simulator reply recovered through the original envelope and receipt, so that a name change cannot produce a replacement effect.
56. As an airport agent, I want connected party requests to retain original profile attribution and per-provider destinations, so that changing a client name cannot redirect external work.
57. As an airport agent, I want original request recovery checked against current access, so that a remembered profile cannot reveal revoked records.
58. As an airport agent, I want Gate refresh, signout, and service restart to retain the accepted scanner lifecycle, so that persisted names cannot revive expired pairing or arming.
59. As a facilitator, I want scan history and previous-pairing recovery to retain their original identities, so that newer names cannot rewrite an earlier presentation.
60. As an airport agent, I want historical activity to retain the code and label recorded when the action was admitted, so that later edits do not change past attribution.
61. As a tenant administrator, I want profile retirement to stop new association and input while preserving authorized original recovery, so that retirement does not erase committed work.
62. As a maintainer, I want old unnamed registrations and receipts to remain valid after upgrade, so that existing data can still recover without new mandatory fields.
63. As a maintainer, I want existing v1 command and party-request schemas preserved, so that naming does not break old clients or canonical retry equality.
64. As a facilitator, I want permitted diagnostic views and exports to include names and immutable references, so that troubleshooting can distinguish profile identity from operating registration.
65. As a tenant administrator, I want exports to omit private browser credentials and association secrets, so that a readable name does not expose access material.
66. As an airport agent, I want allocation, association, and save failures to show their actual outcome, so that a local display cannot claim a name was durably registered.
67. As an airport agent, I want profile setup and association usable with keyboard and mobile layouts, so that both supported clients can complete the same naming flow.
68. As a maintainer, I want synthetic examples to exercise both accepted formats, so that demos remain repeatable without real passenger or device data.
69. As a maintainer, I want names and raw provider workstation identifiers kept separate, so that our display convention is not mistaken for certified common-use compatibility.
70. As an airport agent, I want check-in, output, boarding, and original-request recovery to retain their verified behavior, so that naming does not change operational authority.

## Implementation Decisions

- Deliver one bounded naming feature inside the existing employee application,
  portable service, shared contracts, and persistent store. Keep the deployment,
  single command authority, tenant/workspace scopes, and simulator/provider
  boundaries already selected by the project.
- Introduce a tenant-owned client profile with an immutable opaque ID, kind
  fixed or portable, optional friendly label, lifecycle state, revision, and
  authorized associations. A portable profile owns an immutable NOMAD code
  reservation. A fixed profile references a registered service position and
  displays that position's code. A profile is a logical client record. It does
  not attest physical hardware.
- Keep service position, profile, browser association, authenticated actor,
  operating registration, dated-flight selection, reader binding, and source
  installation distinct. A fixed position provides a default code; a portable
  profile owns a NOMAD code. Many authorized operating contexts can intentionally
  refer to one profile or service position without creating duplicate records.
- Ordinary unregistered browsers continue to work. Show an unregistered client
  state; do not fabricate a fixed position or claim physical asset enrollment.
  Portable registration creates a real server-held logical profile, including
  for synthetic demonstrations where permitted. It does not register peripherals.
- Use existing tenant and workspace authorization for visibility and attachment.
  An authorized tenant administrator configures locations and fixed profiles.
  Airport agents can register or associate permitted portable profiles under
  their existing operational scope. Visitors are limited to their own isolated
  demo scope. Observers cannot mutate operating profiles. Administrative rights
  do not confer airline command capability.
- Associate the browser or application client through a server-validated
  association record. Browser storage retains only a reference or display hint.
  An opaque profile ID or readable code alone cannot authorize attachment,
  mutation, record access, or device use. Current authentication and association
  policy apply on each request. Exact API routes and association mechanics are
  implementation choices within these requirements.
- Preserve the same authorized browser association across refresh and run reset.
  A separate tab may reuse that profile association while retaining its own
  page and operating context. Signout clears active actor/session authority and
  scanner access. A later login revalidates the profile association; cached
  names do not restore grants. Clearing site data, including cookies, or explicitly
  forgetting the browser association leaves an unregistered client until an
  explicit authorized association or new profile registration. Clearing a local
  display hint alone does not remove the durable browser association or permit
  named input to fall back to unnamed admission.
- Fixed codes are exactly 14 uppercase ASCII letters/digits: assigned station
  code 3, terminal alias 3, location alias 5, position 3. The accepted example
  is `JFKT04B12XXP01`. Resolve station codes to configured airport records.
  Use terminal aliases beginning with T followed by two letters/digits.
- Terminal and location aliases are explicit registry mappings to canonical
  location records. Suggested terminal mappings include 4 to T04 and 2E to T2E.
  They are product conventions. Distinct source records must not collapse
  because of padding, punctuation removal, case conversion, or leading zeroes.
  Terminal aliases are unique within tenant and station. Location aliases are
  unique within tenant, station, and terminal. Gate and Lobby share that location
  namespace. The same gate label can appear in different terminals.
- Suggest X-right-padding for short eligible gate labels; B12 proposes B12XX.
  Reserve the final five-character location alias atomically. The same canonical
  location reuses its mapping. Different locations that propose one alias need
  a distinct explicit mapping. Complete service-position codes are unique within
  the tenant. Longer or incompatible raw labels need aliases; do not truncate
  or tighten the raw operational gate field to five characters.
- A fixed code belongs to its service-position mapping. Explicit reassignment
  selects another registered position for the fixed profile. It can change the
  displayed default code while preserving profile and operating registration
  IDs. The previous position retains its code and historical attribution.
  Retired mappings and codes remain reserved. Do not rename an existing mapping
  implicitly when a client or flight moves.
- Positions use P plus two decimal digits. Accept 01 through 99 and reject 00
  or 100. Do not widen, wrap, or encode overflow automatically. The user selected
  the constant-width P01/P02 format. Any future capacity change needs an explicit
  versioned format decision before provisioning.
- Portable codes are exactly NOMAD plus nine uppercase Crockford Base32 suffix
  characters. The accepted example is `NOMAD7K3M9X2Q4`. The suffix uses digits
  0–9 and letters A–H, J–K, M–N, P–T, V–Z. I, L, O, and U are excluded only
  from the suffix; the literal prefix NOMAD contains O. Do not append separators
  or check symbols or change the prefix case.
  Any nine characters from the suffix alphabet are valid, including all-letter
  or all-digit suffixes. The format does not require at least one of each.
- Generate NOMAD suffixes server-side using cryptographic randomness. Atomically
  enforce complete-code uniqueness within the tenant and retry candidate
  collisions within a bounded allocation attempt. Keep retired aliases reserved.
  Exhaustion or allocation failure reports unavailability, never a longer code.
  Random appearance does not substitute for a unique constraint.
- Freeze allocated NOMAD codes. Do not derive them from station, terminal, gate,
  employee, airline, date, flight, hardware address, or a sequential counter.
  Friendly-label edits and changes in work assignment do not regenerate them.
  Retired or replaced endpoints retain historical identity; a new profile gets
  a new opaque ID and code reservation.
- Persist profiles and alias reservations independently of demo-run lifecycle.
  Run reset can replace operational registrations and revoke reader contexts.
  It cannot delete tenant-owned naming records or attach old work to a new run.
  A browser claim is not a physical-device attestation. Managed hardware
  enrollment and cross-browser physical matching remain separate future work.
- Provide a small naming administration view in the existing tenant/workspace
  administration surface. Show configured positions, profiles, code, actual
  location labels, lifecycle state, permitted associations, and actionable
  conflict/unavailable messages. Use existing administration patterns; do not
  build a hardware fleet-management system.
- Provide setup/association and current profile display in the existing employee
  context strip. Show code, actual location, station, Lobby/Gate work mode,
  workspace Demo/Training/Connected mode, and dated flight where relevant.
  Boarding is a task/view, not a new work-mode enum value.
- A fixed position remains at its physical location when a flight changes gate.
  A portable profile can select another authorized station or location without
  changing its code. Current operational grants, target facts, reader binding,
  readiness, and arming still constrain new work. Changing assignment does not
  establish physical presence or grant another station's capabilities.
- Keep tabs independent. The persistent name is shared profile metadata; flight
  selection, fresh Gate page identity, reader ownership, and pending drafts are
  not global profile state. Existing exclusive scanner pairing remains
  authoritative. No new generic device lease system follows from naming.
- Preserve v1 workstation IDs and strict existing command/party inputs. Attach
  new client attribution beside canonical operational envelopes. Do not insert
  a readable code in place of a workstation ID, make an old optional field
  newly mandatory, or rewrite saved envelopes to add naming metadata.
- At admission, save immutable attribution where available: tenant/profile IDs,
  service position and association revision, actual assignment references,
  readable code/friendly-label snapshot, and existing actor and operating scope.
  Connected operations also preserve original source installation, interpretation,
  and each item/provider-group destination. Resolve attribution server-side from
  the authorized context rather than trust client assertions.
- A named client's fresh submission captures a server-issued context reference
  or association/assignment revision outside the unchanged canonical v1 body.
  Validate that captured context and current authority at admission. Resolving
  only the newest browser association is insufficient: a held request must not
  acquire the replacement profile or assignment. Keep legacy requests without
  naming attribution supported under their existing operating-context checks.
  A named association cannot fall back to unnamed work by omitting its captured
  context or presenting a stale reference.
- Name-only metadata edits do not change command authority. Replacing a profile
  association or operational assignment fences stale fresh submissions at the
  relevant admission boundary. An action admitted before replacement retains
  its original context and receipt. Recovery never recreates it using a newer
  name, actor, source, reader, flight, or run.
- Profile retirement invalidates new associations and input under that profile.
  It does not erase admitted operations or committed outcomes. Recover originals
  only under their original scope and current access. Pending uncertainty remains
  subject to the existing provider and scanner reconciliation boundaries.
- Existing unlabeled data upgrades add nullable attribution without replacing
  IDs, actor ownership, reader IDs, or canonical receipts. Historical unnamed
  records remain unnamed or explicitly marked unavailable. Do not infer past
  physical locations or backfill current labels as historical fact.
- Diagnostics and permitted exports can expose readable names and immutable
  references. Keep private association tokens, session secrets, provider
  credentials, and unauthorized tenant metadata out of UI and exports.
- Registry saves, allocation, association, reassignment, retirement, and their
  retries need original operation identity and durable results. A lost response
  must recover the original result rather than allocate another profile.
  Reject altered reuse and use revision checks for conflicting administrative
  changes. Live refresh must not overwrite a newer unsaved setup draft.

## Testing Decisions

- Confirmed primary acceptance seam: the existing real employee browser against
  the service, using authorized administration and employee setup, then Home,
  Lobby, and Gate. Observe visible names, actual public responses, snapshots,
  receipts, and live updates. This is one product journey; a local formatter
  assertion or browser-storage value alone cannot prove the feature.
- Use desktop and mobile browser layouts, isolated browser profiles, multiple
  tabs, and two authorized participants. Configure a fixed position, register
  a portable profile, move it across permitted stations, and verify persistence
  through refresh, reset, signout/relogin, and a process restart.
- Prefer existing public API/process harnesses only for ordering and failure
  cases the browser cannot control cleanly: allocation races, conflicting or
  retired NOMAD candidates, retained-database upgrade, crash/lost-reply recovery,
  and scanner lifecycle. Read durable records as corroborating evidence without
  replacing public-boundary assertions.
- Use the independent controlled provider for connected-operation effects.
  Inspect original item/group destinations, actual effect counts, and recovered
  results. Simulator success does not establish real external compatibility.
- Tests cover behavior and boundaries, not tables, helper functions, or the
  implementation's own formatting logic. Independently assert 14-character
  length, expected field positions, allowed suffix alphabet, original raw
  labels, identity stability, uniqueness, authorization, and actual receipts.
- Format cases include the accepted examples, terminal 2E and A, distinct 4/04
  terminal mappings, AB01, A334, 511, 1A, leading-zero labels, long/punctuated
  labels, B12/B12X/B12XX padding conflicts, Gate/Lobby alias conflicts, repeated
  same-location setup, the same gate label in two terminals, and P99 acceptance
  plus P00/P100 rejection. Valid all-letter and all-digit NOMAD suffixes retain
  the selected alphabet and length.
- Reassign a fixed profile explicitly to another registered service position.
  Verify its displayed code changes to that position's code, profile and
  workstation IDs remain intact, and the previous position's reservation and
  historical receipts remain unchanged.
- Allocation cases force one candidate to collide with an active alias and one
  with a retired alias. Reuse the existing service test harness for a
  test-only candidate source or deterministic barrier. No production bypass,
  predictable production random generator, or public allocation-fault endpoint
  is permitted. Concurrent submissions must allocate one durable original
  profile per original registration request.
- Transition cases hold a new request before admission while another action
  changes association, station, current grants, actor, run, or source. Assert
  rejection or fencing under its exact original submission and captured
  transport context. Include two tabs sharing a profile/cookies: replace the
  association in one, then release the other's held fresh request. It must not
  gain replacement attribution. Separately hold admitted work and verify
  original-result recovery after the same changes.
  A friendly-label-only edit must not retarget or unnecessarily invalidate
  otherwise valid operational work.
- Persist a named profile through restart and prove new scanner input still
  follows accepted fresh pairing/arming rules. Verify previous-pairing recovery
  and old admitted scan payloads, identities, and receipts remain unchanged.
  Use the established browser and public HTTP/WebSocket scanner seams; naming
  must preserve the scanner delivery already accepted on the integration baseline.
- Prove old unnamed databases upgrade repeatedly without changing saved receipt
  bytes or operational IDs. Exercise a new optional-attribution record and a
  legacy no-attribution request. Preserve strict v1 retry equality for both
  simulated and connected operations.
- Verify cross-tenant lookup, association, mutation, allocation, and retired
  history access denial. A profile code, UUID, cached reference, or administration
  role cannot replace current transaction grants. Browser-copy attempts cannot
  take over a reader or another participant's operational registration.
  Within one tenant, deny observer registration/association and airport-agent
  edits to fixed registries. Workspace administration alone cannot grant
  tenant-wide naming administration. A tenant administrator without operational
  grants cannot board passengers.
- Retain the established Normal departure, core recovery, output, delayed
  request, run replacement, shared-desk, tenant/source, and scanner acceptance
  behavior. Test only affected public paths beyond that established coverage.
- Check keyboard navigation, readable labels, context visibility, focus after
  errors, and narrow/mobile layout with the existing usability patterns.
- The implementation acceptance plan must bind criteria to the selected
  specification, source tree, actual command logs, and separate Standards and
  Spec review reports under the repository execution workflow. This
  specification does not claim implementation or test completion.
- The user confirmed the primary browser seam and supporting API/process/provider
  probes on 2026-10-05. These are the implementation acceptance boundaries.

## Out of Scope

- Application implementation or execution-ticket decomposition in this
  publication task.
- A hardware fleet-management system, MDM, OS hostname changes, browser
  fingerprinting, MAC-derived names, managed-device attestation, or automatic
  cross-browser physical matching.
- Real airport hardware enrollment, a common-use peripheral bridge, CUPPS/CUSS
  certification, proprietary DCS identifiers, and production airport deployment.
- A worldwide terminal/gate naming directory or a claim that our 14-character
  format is an IATA standard. Existing provider raw fields retain their actual
  versioned contracts and external aliases.
- New workstation-ID semantics, a mandatory naming field in legacy operational
  requests, a reader redirected by profile name, or restored scanner authority
  from persisted profile metadata.
- Offline boarding queues, automatic replay into changed contexts, broadened
  employee permissions, or a new global per-profile selected flight.
- Automatically expanding the Pdd field beyond 99 positions, changing the
  14-character width, or adding prefixes and checksum characters silently.
- Extra general inventory/fallback code formats. This specification locks only
  fixed-position and NOMAD codes; an unregistered state needs no fabricated code.
- New infrastructure or kernel dependencies and changes to the existing
  simulator, provider authority, deployment, or persistence topology.

## Further Notes

The user explicitly locked both formats on 2026-10-05 and invoked to-spec.
The user also confirmed the browser and supporting test boundaries that day.
The preceding conversation also selected constant length, no spaces or
punctuation, station-independent mobile names, and NOMAD with a compact suffix.
Alias registration, collision handling, profile attribution, and compatibility
are the technical synthesis needed to deliver those decisions faithfully.
They are not additional human interview answers.

Terms used here:

- **Client profile:** a durable tenant-scoped naming record for a logical
  fixed or portable endpoint.
- **Service position:** a fixed podium/counter position with explicit location
  mappings and its readable default code.
- **Operating context:** the current authorized employee/client work. Existing
  v1 workstation registration is part of that context and keeps its current
  lifetime and identity.
- **Profile association:** the authorized link between a browser/application
  client and a profile. It is distinct from authentication and reader pairing.

The repository currently has per-run actor-owned workstation registration,
strict original-request equality, persistent simulator/provider receipts, and
server-side scanner Gate/pairing/attempt records. It has no durable naming
registry or managed asset identity. Scanner browser delivery was accepted and
merged before implementation began on 2026-10-06. This specification preserves
its accepted requirements and the current refresh/restoration behavior.

Relevant authority and source references:

- [Domain glossary](../CONTEXT.md).
- [Isolated runs](../adr/0001-isolated-demo-runs.md),
  [single command authority](../adr/0003-single-command-authority.md), and
  [tenant-scoped providers](../adr/0004-tenant-scoped-operational-providers.md).
- [Reader pairing](../adr/0007-scoped-online-gate-reader-pairing.md) and
  [durable scanner admission](../adr/0009-durable-scan-admission-and-recovery.md).
- [Scanner requirements](boarding-pass-scanner-requirements.md).
- [Workstation identity research and naming history](../research/airport-workstation-identity.md).
- [Crockford Base32 definition](https://www.crockford.com/base32.html).
- [Execution workflow](../agents/execution-workflow.md) and
  [local issue tracker conventions](../agents/issue-tracker.md).

Existing public-boundary test prior art:

- [Employee and shared-desk journeys](../../tests/browser/workstation.spec.ts),
  [recovery journeys](../../tests/browser/recovery.spec.ts), and
  [tenant/workspace administration](../../tests/browser/saas-workspaces.spec.ts).
- [Browser request-order barriers](../../tests/browser/helpers.ts),
  [public service harness](../../tests/api/helpers.ts), and
  [scanner API/WebSocket behavior](../../tests/api/scanner.test.ts).
- [Connected original recovery](../../tests/api/saas-party-recovery.test.ts),
  [postadmission provider changes](../../tests/api/provider-party-pending.test.ts),
  and [retained database migration](../../tests/api/saas-tenancy.test.ts).
