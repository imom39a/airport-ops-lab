# Canonical WorkLedger storage

Format7 keeps the format6 canonical value/order tables and native gateway. It adds
the owned nonunique `run_work_values_census_cover(run_id,occurrence,typeof(value))`
index for the unchanged physical census. No read, getter, callback or clock stage
is skipped. The extra index increases write and storage cost; a query plan is not
public latency evidence. Canonical pending value occurrences retain dense logical order.
`run_work_values.value` is the only canonical pending JSON. Its generated columns
are the same eight value-derived projections as format5. `run_work_order` owns
(run_id, ordinal, occurrence); a distinct AUTOINCREMENT occurrence is not Work.id,
an operation ID, a digest or a public identity. Equal tokens and duplicate Work
IDs remain distinct occurrences. `run_work_read` is a recognized readonly join.
`runs.work_count` is an integrity count, not another Work representation. State
and initial state remain the two canonical TEXT rows in `run_payloads`.

The new physical format has an explicit CLOSED native write seam: ordinary
publication uses INSERT(run_id,ordinal,encoded_input), UPDATE encoded_input by
run/ordinal, and DELETE of the tail. Owned triggers complete each value/map pair
and clear the transient input before that one native statement returns. A BEFORE
INSERT parent guard refuses before any owned DML, retaining zero-earlier-write
notification behavior. Committed input residue, null keys, unmapped values or
wrong-run associations always refuse admission. This is not a format5 arbitrary
SQL facade. Unchanged Store.run does not parse and actively reject every possible
raw SQL spelling; supported typed WorkLedger operations emit fixed default-policy
statements. Old5 helpers/readers retain their historical canonical SQL on actual5
fixtures. All eight generated-column assignments, including mixed/NULL/zero-row
forms, retain native preparation refusal. The join has no write triggers.

Public snapshots, exports and Authority.pending retain decoded, detached mutable
values. Public exports contain pendingWork, not aggregate physical TEXT bytes.
Inter-record whitespace is not a storage contract. Unknown properties, property
order and native numeric values remain significant. No occurrence key from an
older capture grants current write authority, even if SQLite reuses a rolled-back
allocation. Supported operations never reset or intentionally recycle committed
occurrence identities.

## Writer bootstrap and migration

Acquire the existing writer lease before constructing Store. Register the owned
`ltm_work_roundtrip_safe` scalar before schema inspection. Store admits exact
supported core DDL and descriptors before startup effects. Formats1,2,4,5 and6 migrate
atomically under the owning write transaction. Exact old6 remains an admissible
pre-upgrade shape. Store validates it before creating the index, validates the
complete new shape, then publishes7 in the same transaction. Failed creation,
validation or marker publication restores the original schema and rows. Format3 and unknown/mixed layouts
refuse. Metadata publishes7 last. Older format6-only writers/readers refuse7; this change grants no downgrade path.
New reader closure and real backup/restore qualification remain required before
integration. A later failed tenant bootstrap rolls back its
own transaction; it does not undo the completed Store migration. Shared and
dedicated tenant bootstrap both preserve the admitted physical marker; they never reinterpret6 as5.

Legacy1/2/4 migration validates the whole pending array with native JSON.parse, then retains
each element's lexical token. It does not stringify legacy records. This preserves
`1e400`, signed negative zero, unknown fields and nested property order. Every
record must be one standalone native JSON value. Invalid roots or malformed
records refuse before publication. Format5 imports already admitted ordered raw
occurrences without stringify, and preserves each original/child/state/clock byte.
Every new pair, projection, count and FK is checked before the legacy staging
marker6. The complete indexed shape is then checked before marker7 and commit.
A migration body/publication failure rolls back the complete physical change.
SQLite JSON depth eligibility is not a native
JSON validity oracle. Deep native-valid records remain available through fallback.

Generated columns and indexes derive only from each canonical value. The owned
scalar parses with captured native functions and walks own data values. Nonfinite
numbers and negative zero disable affected-only publication. It performs no IO,
SQL, logging, time reads, stringify, toJSON or caller callbacks. Startup recomputes
all stored projections from the recognized expressions, independently derives
numeric safety from each standalone native JSON value without the writer scalar,
and checks every parent,
count, ordinal, payload type and both physical inventories. A logical view count
cannot hide an orphan value or missing map. Each map has exactly one same-run value,
each value exactly one map, and input is NULL. Metadata/filtered reads and capture
retain these checks before returning values or invoking configured callbacks. The independent sealed auditor separately
recomputes every projection from all raw rows, including unselected work.

Replacing SQLite functions or aggregates, native database prototype bypasses, and
changing recognized schema or storage PRAGMAs beneath an active writer are not
supported product extension points. Direct canonical DML under recognized schema
still exercises freshness, integrity, rollback and corruption handling.

## Capture and publication

WorkLedger has two closed operation families: capture and publish. A capture ends its
SQLite savepoint before calling configured code. A settle acquisition can select
only a conservative due cohort when the configured clock is exactly the captured
native Date.now and the complete relevant native descriptor fence holds before
and after capture. It retains wall work, blocked work and due simulation work in
ordinal order. Uncertain shapes, dates, duplicate IDs, escaped known keys, numeric
roundtrip changes or native changes use a complete legacy capture. Custom clocks
always use that fallback before their callbacks. Invalid and noncanonical targets
fall back before ISO construction. No captured target or scheduler order changes.

The generated fast-shape proof includes standalone native parse admission of the
current value. A wholly eligible acquisition need not parse each token again
before constructing its raw array. Any uncertain row sends the complete acquisition
through standalone native validation. Public pending still performs its original
native JSON.parse at the original caller point.

Complete captures can acquire eager three-cell rows through a Store-owned isolated
statement. The ordinary SQL cache keeps its original lookup and eviction history;
public get/all/run statements retain named-row and default integer modes. Guards
retain the original callable, argument order and legacy path when supported
methods, getters or relevant native descriptors change. Census, fresh queries,
standalone validation and custom-clock publication rules remain unchanged.
This facility assumes owned module initialization before application configuration
and constructor-owned connection hooks and private statement modes. Qualification
uses pinned Node/loader inputs and cleared preloads; this is not authentication of
arbitrary pre-import code or hidden native configuration. The pinned identity
adapter shares the connection but prepares separate default-mode statements. The
isolated handle never escapes and loses ownership before Store closes.

A pending-only RunPersistence read can reuse its fresh physical header to avoid
executing two duplicate WorkLedger census queries. The header and complete capture
stay inside the original read savepoint. The ordinary cache still stages those two
queries in the original order. Null-occurrence checks, parent and safe-count
checks, current value facts, eager rows and standalone validation remain. No
observation survives this synchronous read.

This path requires an exact pending demand with own data properties and the
default Store methods, native descriptors and statement cache. An inherited
Object.prototype.id or changed demand uses the original path. A failed guard
after the header continues from that original row with a complete capture; it
does not repeat the header. Public callers cannot supply a validity flag.

Pending ownership is conservative for the Store lifetime. Observed interception
of relevant methods, cache stages or iterators disables this path until Store
closes. Restoring a descriptor cannot restore ownership: an interceptor may
retain a cached statement and change its integer or row mode later. Construction
under interception also leaves this path disabled. This does not authenticate
hidden native state or arbitrary pre-import configuration. Direct callers that
retain and reconfigure application-cache handles through unsupported private
access are outside the closed default-cache premise.

A pending-only RunPersistence write can reuse the metadata header within one
closed synchronous write. This requires the default receiver and serialization
producer, own-data pending change, closed Store/cache/native stages, positive
Store transaction depth and the captured native connection transaction getter.
Pinned Node 24 installs that getter on each connection. Store captures its
nonconfigurable own accessor during owned construction and checks the exact
descriptor before invoking it. Prototype presence does not prove admission.
The header stays in the existing transaction snapshot after its original read
savepoint releases. No transaction or callback scope is added to an ordinary
write. Autocommit and operation/state/clock paths retain their original behavior.

The producer performs its own fresh exact metadata read; callers cannot provide
an observation or validity flag. The lexical splitter runs after that header and
before the complete current capture. Only the duplicate census and density
executions reuse admission, with their ordinary cache stages retained. Every
other capture check and current row acquisition remains. A failed endpoint guard
continues from the checked original header with a full capture. Interceptors,
inherited callbacks and escaped statement modes keep conservative fallback.
Serialization and supported direct canonical DML before the header remain fresh.
This candidate has no established latency gain or qualification credit.

Final acquisition remains fresh and FULL after inner effects, addIntents and hooks.
Its argument carries the earlier Work only as provenance. It is not write authority.
The first current strict-ID match receives the original Object.assign semantics.
A private single-use frame permits affected publication only for the audited
satisfied-work branch with no escaped payload or intervening callback. Issued
commands and blocked context paths retain whole-array publication. A configured
commitControl callback can retain an earlier movement payload and install a
serializer; that path must preserve the original outer encoded write winning over
nested unrelated-row SQL. Do not freeze caller graphs or replay a newer capture.

Whole publication keeps state, clock, then pending serialization order. Getters,
toJSON, missing-parent no-ops, native binding failures, reentrant SQL, transactions,
savepoints, hooks and exact originals retain their order. Import reconciles the
already encoded array into canonical rows; it is not a second writable truth.
All commits, full ordered domain validation, diff and native telemetry remain.

A closed full-array producer retains the literal original
`JSON.stringify(change.pending)` stage and defers token reconciliation to its
original publication point. With unchanged native descriptors before and after
that exact owned expression, its immutable array bytes need no second native
whole parse, per-element parse or structural equality walk merely to prove their
syntax. Raw imports still use full array and standalone validation. Non-native
serializers and non-array roots keep that adapter and its old failure stage.
Fresh physical capture, native scalar projection, ordinary per-statement prefix,
archive rollback and whole-array lexical/numeric normalization stay unchanged.
No Work object is branded, no clock eligibility changes, and no current schema
or independent-reader authority is inferred from producer provenance. The claim
is about redundant syntax work, not a measured latency gain or a3s pass.

Archive retirement uses the named `Authority.saveArchiveRetirement` publication
variant. It shares ordinary event, save and serialization mechanics through an
owned private writer. `RunPersistence.writeArchiveRetirement` and
`WorkLedger.publishArchiveRetirement` each own a Store transaction even when
called directly. Synchronous body refusals roll back their scope before an outer
caller can catch them. Ordinary RunPersistence writes and WorkLedger imports
retain their caller-owned transaction scope and per-statement caught late-write
prefix. Ordinary Authority.save retains its own Store transaction. The closed
archive variant matches the already encoded outer tokens to fresh full-capture
occurrences through exact-token FIFO queues. Each occurrence is consumed once;
there is no deduplication or persistent cache. Retained matches move only map
ordinals, leaving canonical values and projections unchanged. New tokens use the
same native canonical intake. Removed pairs are deleted. Safe staging is planned
before mapping DML; if no safe integer range exists, the original value-replacement
path is chosen before any mapping write, inside the same archive rollback scope.
An observed SQL failure is never retried. No supported callback/serializer observes
the synchronous transient layout. Full native array/standalone validation, fresh
capture and state→clock→pending encoding order remain. This introduces no clock,
native eligibility, callback or accepted-original exception.

Store commit notification remains a Boolean change observation. Successfully
executed native writes still contribute to that observation when an inner
savepoint rolls them back and an outer transaction catches the refusal and
commits. This can notify even when that inner scope leaves no committed row
change. An escaping body refusal does not run that scope's commit callbacks.
After-commit observers retain existing Store behavior; they cannot undo an
already committed transaction. Exact internal counter values are not a public
parity requirement. Archive history and state/clock writes precede the pending
shift; callbacks, snapshots, occupancy, original receipts and journal order stay
under the existing owning save/maintain scopes.

Mapping reconciliation does not promise SQLite row evaluation order or exact
resource-error identity. Allocation, IO, prepare and savepoint failures can differ
from repeated statements. Rollback relies on the existing native rollback
operation succeeding. No error is retried, reinterpreted as success or used to
weaken malformed-input/binding admission. The recognized scalar and schema
contract above still applies. Capture, validation, serialization and reconciliation remain O(N) and establishes
neither a timing gain nor any qualification credit.

## Sealed independent readers

Expected format5,6 or7 must be explicit in the matching audit invocation. Missing format
is not an automatic ON retry. Historical2/4 readers retain trusted_schema OFF.

Current baseline, final and interruption effect claims use transport version4,
which selects ONLY numeric physicalFormat7. Historical version3 selects only6;
historical version2 remains strict2/4/5.
The shared producer/completion codec carries exactly seven fields, including an
explicit numeric `physicalFormat` matching its version. Completion forwards that marker to
the independent auditor. The declared format must match the sealed database.
Missing, unsupported or wrong-type markers and unknown claim versions refuse.
Exact historical version1 six-field claims retain only the legacy2/4 OFF reader;
a version1 claim cannot add a marker or select5/6/7. No transport version infers
format from a failed read or retries an unknown authority with trusted_schema ON.
The async completion decoder admits exactly nine positive safe-integer audit limits
at or below the single frozen `LTM_SOAK_EFFECT_AUDIT_LIMITS` definition. Unknown,
missing, malformed or excessive limits refuse before that claim's audit worker.
Baseline, final and interruption each await this shared admission. Valid stricter
limits remain unchanged in a fresh decoded object. The existing monotonic total
verification deadline remains at most300000ms; immediately before each audit,
its duration is the smaller of the declared duration (at most120000ms) and the
remaining total budget. Loading the transport module does not eagerly load the
auditor. The general independent reader's limits and semantics remain unchanged.
The codec does not replace sealed-file, scope, digest, deadline or capacity checks.
A successful transport audit does not earn72/48 coverage or qualification hours.

The expected5/6/7 reader verifies sealed file ownership, header, digest, immutable mode
and no WAL/SHM first. Its native readOnly constructor is followed immediately by
a deny authorizer and independently implemented bounded numeric scalar before
ANY SQL. No connection or function registry escapes. Fixed setup uses query_only,
zero busy timeout and trusted_schema ON only for the explicitly selected exact assembly. The shared
independent catalogue owner fixes5/6/7 at its separate public wrapper; no producer
schema, scalar, WorkLedger or fixture helper supplies audit authority.

Before metadata or application data, only fixed catalogue statements run. Exact
catalogue SQL, table associations and implicit autoindexes must match the declared
assembly. No scalar callback may run before admission. Private fixed statements
resolve schema-parse authorizer overlaps; the authorizer alone does not distinguish
all schema parse reads from application reads. Unknown views, triggers, virtual
objects and actions refuse. The exact recognized6/7 readonly join context is admitted
only after its full catalogue is admitted; this never permits trigger execution. No permissions are learned by trial.

After admission, bounded full raw census checks all tables, rows, cells, decoded
and indexed allocations, every Work projection and count/ordinal/orphan, accepted
origins, historical terminal interpretation and all five all-time bad counts.
Format6 counts BOTH value and mapping rows, the sequence, catalogue and derived
join/index allocations under the SAME nine ceilings. Every unselected value/map
and input residue is included. Environment restore fingerprints both inventories.
No production WorkLedger module is the independent oracle. The same frozen audit
limits apply. Backups retain every canonical record and projection. Restore binds
that inventory, migrates before publication, marks maintenance and requires exact
verification/resume. Two actual maintenance starts must preserve original effects.

## Evidence and limits

Focused component and public parity passes do not repair the retained native
500ms timing failure or earn soak hours. The old injected-clock fixture remains a
custom-clock fallback control. Default-native functional activation of three and
48 resident graphs is separate from a request-free one-times native sampler run.
Whole acceptance, browser cases, matching portable image, independent restore and
actual72/48 qualification still require separately released current evidence.
Every new imported expected6 reader/helper authority module must join the complete
fresh Sourcecopy component contract. Retaining the old count14 by omitting an
import is forbidden; old selected proof is stale once any component byte changes.

The acceptance plans bind this document and the exact external technical phase
inputs in `docs/agents/acceptance/phase15-input-bindings.json`. Those bindings are
requirements provenance, not executed acceptance or permission to launch.


Closed archive mapping may group adjacent retained rows whose old and final
ordinals both advance by one. A private Store-owned range statement changes only
ordinals inside the existing archive transaction. Exact token FIFO matching,
full capture, deletes, inserted values and final count keep their original stages.
The first point-statement cache lookup in each group preserves misses, insertion
and eviction. Omitted same-key warm native Map.get hits cannot mutate cache order.
Inserts end a group. The private range handle never enters the ordinary cache.

This path shares the closed default bootstrap and unsupported private-handle
access premise above. Default Store, connection, cache, native methods and an
existing owned native transaction are required. Uncertain or observed intercepted
stages choose the complete original loop before mapping DML. An SQL failure
propagates through the owning rollback scope without retry. Ordinary imports and
separate business effects keep their existing statement and commit boundaries.
Range activation alone does not establish public response-time qualification.


An exact default `public-all` capture may acquire uncertain/duplicate facts from
`run_work_values` directly after its own executed census, null-occurrence,
parent/count and density checks in the same savepoint. The fresh bijection makes
the value-table predicates equivalent to the original view predicates. Captures
that reused pending admission checks keep the original view query. No validation
receipt or facts survive the capture.

Entry and endpoint metadata guards require default owned ledger, demand, Store,
connection, cache and native query stages. Original receiver, get callable and
both runId reads retain their order. The original facts SQL still occupies its
original ordinary-cache stage; one private default-mode get statement stays
outside that cache. An uncertain endpoint uses the exact original callable and
bindings. No census/header replay or error retry occurs. This uses the existing
closed bootstrap/private-handle premise and provides no timing qualification.
