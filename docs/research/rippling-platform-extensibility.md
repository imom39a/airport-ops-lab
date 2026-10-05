# Rippling platform extensibility and the airline application

Date: 2026-10-05. Status: primary-source research and design proposals.

This note addresses one application serving several airline customers. It does
not change approved contracts or select a new deployment dependency. The current
one pnpm repository, one Node Docker application, and SQLite baseline remain.

## Finding

Rippling offers a useful product pattern: shared business entities and
relationships support reusable permissions, workflows, reporting, and customer
interfaces. Customer extensions participate in those platform capabilities.
For this project, the defensible inference is to keep essential airline
contracts stable and add governed tenant metadata around them. This does not
require adopting Rippling, a graph database, or a full CRM engine.

The user requests customer-specific typed fields and UI, adapters for unlike
backends, easy attribute addition, and explainable rules. Those are design
requirements for this investigation. The implementation choices below remain
proposals pending a specification.

## Evidence and limits

Rippling describes its employee graph as a unified schema connecting employees
to data from other business systems. Its example traverses support tickets,
employees, timecards, and approvers. It describes platform features operating on
that connected model. This establishes the advertised relationship model, not
the physical storage engine, tenant storage topology, referential enforcement,
or migration algorithm.
[Rippling Platform introduction](https://www.rippling.com/blog/introducing-rippling-platform).

The June 2026 Custom Apps announcement says customer-defined Custom Objects
receive workflows, REST APIs, permissions, and reports. It lists Canvas Pages
using a shared component library, Functions called from pages/workflows/APIs,
multi-step Workflows, and embedded dashboards. These are advertised product
capabilities. The announcement does not establish operational transaction
guarantees or certify arbitrary customer schemas.
[Custom Apps and Rippling Data Cloud](https://www.rippling.com/blog/custom-apps-and-rippling-data-cloud).

The REST scheduling guide provides a narrower, concrete contract. Custom fields
must already be declared on the Scheduling Shift object before an API call
updates their values. Its response example includes a field name, type, and
value; its update examples include text, numeric values, and null to unset a
field. This supports separating field definitions from record values. It does
not prove the complete type system or conversion rules for every Rippling
object. The worker API also exposes employee custom-field values alongside
standard worker properties.
[Scheduling guide](https://developer.rippling.com/documentation/rest-api/guides/scheduling),
[Worker reference](https://developer.rippling.com/documentation/rest-api/reference/list-workers).

Rippling's permissions page separates the people in scope, accessible data/apps,
and permitted actions such as view, edit, and approve. Dynamic Supergroups assign
permission profiles from attributes such as level or location. Its profile
announcement describes configurable tabs, custom fields, embedded reports, and
layouts that change with the viewer's permissions. These claims support a shared
authorization model beneath configurable presentation. They do not prove how
every API, export, or live stream enforces it internally.
[Permissions](https://www.rippling.com/en-GB/platform/permissions),
[Configurable profiles](https://www.rippling.com/blog/configurable-profiles-launch).

Rippling advertises attribute mapping and integrations that bring third-party
data into reports and workflows. Its developer documentation adds an important
constraint: app-listing API scopes do not vary by customer. Installation requires
customer-admin consent to all scopes declared by that listing. UI permission
profiles and integration authorization are distinct concerns.
[Integrations](https://www.rippling.com/platform/integrations),
[App-listing scopes](https://developer.rippling.com/documentation/developer-portal/v2-guides/scopes).

Rippling also advertises persistent Formula Fields using RQL. The platform
introduction describes syntax borrowing from Excel, SQL, and Python. That supports
the idea of reusable derived business attributes. It does not establish a safe
rule interpreter for our application or justify accepting unrestricted scripts.
[RQL and Formula Fields](https://www.rippling.com/blog/introducing-rippling-platform).

Some Rippling pages rejected direct fetching. Those claims were checked against
indexed first-party page content. No authenticated administration UI, tenant,
private schema, or production behavior was inspected. No secondary review is
used as evidence. Feature availability and exact product limits would need
vendor confirmation before procurement or integration.

## Dataverse comparison: explicit governance choices

Microsoft documents schema and lifecycle mechanics more precisely. The
comparison clarifies choices; it does not recommend deploying Dataverse.

| Design concern | Publicly documented Dataverse behavior | Implication for the airline proposal |
| --- | --- | --- |
| Stable identifiers | Column display names can change; saved logical names cannot. Columns have declared types. | Keep immutable field IDs separate from labels and translations. |
| Platform and customer ownership | System/standard columns are protected; custom columns extend them. | Tenant extensions must not replace core identity or operational state semantics. |
| Relationship governance | Formal 1:N/N:N relationships define associations and cascading behavior. A lookup can reveal a related record's primary name even without access to that record. | Declare relationship targets, cardinality, deletion behavior, and label visibility. Traversal needs authorization. |
| Field permissions | Column profiles control access alongside record access. Some column types cannot be secured. Calculated/composite fields can expose secured inputs. | Enforce projection and dependency-aware derived-field access on the server. Hiding a control is insufficient. |
| Metadata precedence | Managed/unmanaged layers can override components; most use top-layer precedence, while forms/apps/site maps merge. | Publish explicit effective metadata with deterministic precedence and conflict reporting. |
| Upgrade risk | Solutions track dependencies. Managed-solution uninstall can remove custom tables/columns and their data. Updates and upgrades have different removal behavior. | Treat extension deletion and upgrades as migrations, with dependency checks and data preservation. |

Sources: [Custom columns](https://learn.microsoft.com/en-us/power-apps/maker/data-platform/data-platform-manage-fields),
[Relationships](https://learn.microsoft.com/en-us/power-apps/maker/data-platform/create-edit-entity-relationships),
[Column security](https://learn.microsoft.com/en-us/power-platform/admin/field-level-security),
[Solution layers](https://learn.microsoft.com/en-us/power-platform/alm/solution-layers-alm),
[Solution lifecycle and dependencies](https://learn.microsoft.com/en-us/power-platform/alm/solution-concepts-alm).

## Proposed airline boundaries

The local notebook describes an employee interface calling host APIs while
important transaction rules remain in the host. Its statements include
inferences. The knowledge-transfer capture describes configuration, API, cache,
and host-facing service boundaries. Pages 16–18 and architecture screenshot 029
were inspected. They describe one reference installation, not a universal
airline model. Screenshots remain unchanged and local.
[Notebook](../../context/source-captures/notebook-2026-10-04/airline-ops-lab-purpose.txt),
[Knowledge-transfer pages](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt),
[Architecture image](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/029.jpg).

**Platform contracts.** Preserve distinct passenger, reservation, itinerary
segment, entitlement, dated operating flight leg, passenger leg, acceptance,
boarding, bag acceptance, and loading concepts. Keep tenant/source identity,
provenance, revisions, capability grants, command destinations, and operation
receipts under platform control. A customer field must not redefine boarding as
check-in or substitute a booking flight number for an operating-leg identity.
These distinctions follow the existing [domain language](../CONTEXT.md) and
[provider decision](../adr/0004-tenant-scoped-operational-providers.md).

**Customer metadata.** Start with extensions on approved entity types. A field
definition would contain an immutable tenant-qualified ID, entity target,
declared type, allowed values or units, label/help text, source or local ownership,
sensitivity, read/write permissions, and definition version. Layout metadata
would reference field IDs rather than duplicate their definitions. Values would
carry schema version and source provenance. Adding an optional field should not
require a tenant-specific code fork. New independent entity types should follow
a concrete need, with a platform-reviewed relationship contract.

**Adapters.** Map unlike backend representations into those contracts. Publish
which observations and actions each adapter supports. A missing host fact stays
unavailable; a UI default must not become an authoritative assertion. Each
extension mapping needs a declared type, source owner, transformation version,
and failure behavior. Command handlers keep their typed contracts and original
destination. Generic field editing must not silently become a check-in,
boarding, or bag transaction.

**Relationship governance.** Declare target entity, tenant/source scope,
cardinality, requiredness, and allowed lifecycle behavior. Validate references
within authorized scope. Keep unresolved external references explicit. Do not
cascade-delete operational evidence or automatically inherit access merely
because entities are linked. Cross-carrier relationships need explicit authority,
not matching text labels. Prefer one authority per fact with provenance over
unqualified last-write-wins merging.

**Field and rule permissions.** Compute effective access from tenant membership,
workspace grants, airline/station scope, capability, and field policy. Apply it
to snapshots, SSE, searches, comparisons, diagnostics, exports, and command
responses. Derived values, aggregates, related labels, and explanations must not
reveal hidden inputs. Revalidate permission and metadata versions after waits
and before actual command I/O. Customer configuration may narrow authorization;
it must not grant undeclared adapter actions or override source ownership.

## Explainable rules and customer UI

These are proposals informed by Rippling's shared data/permissions and configurable
profiles; they are not claims about Rippling's internal rule implementation.

Use a small typed rule vocabulary first: comparisons, conjunction/disjunction,
explicit related-entity references, and approved derived values. Validate field
references, types, units, and permissions when publishing a rule. Keep the
backend's authoritative transaction outcome distinct from a platform advisory
rule or a local simulation decision. Unknown or stale input should yield an
explicit indeterminate result where the rule requires that evidence.

An explanation should show the stable rule ID/version, decision category,
authorized input values and provenance, missing/stale evidence, and the clause
that matched. Preserve the evaluated rule version with the operation receipt.
Use a safe explanation when an input is restricted. An AI-generated explanation
may describe this trace; it should not invent facts or decide permission.

Keep essential operational actions in a stable workstation shell. Allow customers
to select approved fields, columns, tabs, and detail sections. Use type-aware
controls, accessible labels, consistent units, and clear unavailable states.
Different visibility should reflect server access. Provide an administration
preview showing effective field definitions, relationship dependencies, source
mapping, rule explanations, and role-specific layouts before publication.

## Safe evolution

Proposal: publish customer metadata as immutable versions with draft, validation,
preview, and activation stages. Record the platform contract version and
dependencies on fields, relationships, layouts, rules, and mappings. Separate an
optional additive field from a type change, new required field, changed units,
permission change, or deletion. The latter changes need migration review.

Use new field versions and explicit conversion/backfill for incompatible changes.
Validate existing data, quarantine conversion failures, and preserve the original
value and provenance. Introduce requiredness after backfill and adapter agreement.
Check every dependent rule and view before deprecation. Retain historical metadata
needed to read earlier receipts and exports. Rollback restores configuration, but
cannot undo an already completed host transaction or automatically reverse a
destructive data conversion.

A bounded follow-up design exercise could use two synthetic airline tenants with
different optional passenger-leg fields, different source mappings, and one
explainable advisory rule. Acceptance would cover isolation, typed rejection,
field permission across HTTP/SSE/export, missing facts, definition upgrades,
dependency errors, and old receipt interpretation. This note proposes that
exercise; it adds no application implementation or approval to run it.
