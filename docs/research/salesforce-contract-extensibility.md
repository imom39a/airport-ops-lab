# Salesforce patterns for a stable airline platform contract

Date: 2026-10-05. Status: research and proposed design boundaries.
Official documentation was checked on this date. No application, specification,
capture, or deployment change follows from this note.

## Finding

**Engineering inference:** Use Salesforce's separation of product behavior,
tenant metadata, presentation, and permissions as a design reference. Keep the
airline platform's operational subjects and command contracts explicit. Add
typed extension definitions and values around those subjects. A customer can
change a label or add a handling attribute without changing what acceptance,
boarding, or an external confirmation means. We do not need Salesforce's
complete application platform, packaging ecosystem, query language, or physical
storage design to obtain this benefit.

## Confirmed project boundaries and local source evidence

The [SaaS specification](../specifications/airline-operations-saas.md) and
[ADR 0004](../adr/0004-tenant-scoped-operational-providers.md) govern current
authority, tenancy, capability grants, source identity, reviewed mappings,
restore, and external request recovery. A tenant is a customer organization;
an airline is a business party. Several airlines can be served by one tenant.
Connected fields remain attributed observations of designated systems.
Unsupported actions remain unavailable. Synthetic training remains separate.
These are approved requirements, not Salesforce-derived recommendations.

The [knowledge-transfer capture](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt)
on pages 30–31 separates initial flight/passenger state and subsequent FPES/PIDS
events from workstation delivery. This is evidence about one reference system,
not a universal schema or permission to connect to that system. The source does
not establish that customer-added fields may alter authoritative DCS eligibility.

## What Salesforce actually provides

The following are **source claims** from official Salesforce material. Each
paragraph's link supports its claims. Recommendations appear separately below.

### Object and field definitions are metadata

Salesforce has standard objects and lets administrators add custom objects and
custom fields to standard or custom objects. Fields have types, including
checkbox, date/time, and formula. API names distinguish custom fields and objects
with `__c`; relationship traversal uses `__r`. A field's display label is not its
API identity. [Data modeling](https://trailhead.salesforce.com/content/learn/modules/data_modeling/objects_intro),
[custom relationship names](https://developer.salesforce.com/docs/platform/salesforce-soql-sosl/guide/sforce-api-calls-soql-relationships-and-custom-objects.html),
[labels and API names](https://developer.salesforce.com/blogs/2017/03/soql-sql-developer).

Creating a custom field includes selecting its type, naming and formatting it,
and configuring visibility/edit access. Limits depend on Salesforce edition;
custom fields are not an unlimited untyped payload. [Custom field creation](https://trailhead.salesforce.com/content/learn/modules/custom-fields-quick-look/create-a-custom-field).

Salesforce's architecture documentation describes an org-scoped metadata
dictionary and a shared runtime that interprets metadata for applications and
APIs. Org identity scopes records and metadata. It also describes shared
physical storage, virtual objects, metadata caches, and governors that bound
tenant execution. This is Salesforce's implementation, not a required storage
architecture for this repository. [Platform multitenant architecture](https://architect.salesforce.com/docs/architect/fundamentals/guide/platform-multitenant-architecture.html).

### Definition, discovery, and UI APIs have different jobs

REST object metadata resources retrieve definitions. Salesforce directs creation
or modification of object metadata to the Metadata API. The REST Describe
endpoint is `GET /services/data/vXX.X/sobjects/{object}/describe/`; it describes
fields and child relationships and supports conditional metadata requests.
Describe is discovery, not a schema editor. [Working with object metadata](https://developer.salesforce.com/docs/platform/api-rest/guide/using-resources-working-with-object-metadata.html),
[sObject Describe](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-describe.html).

`getObjectInfo` returns fields, child relationships, record types, and theme.
Salesforce's GraphQL object metadata exposes type, label, required/create/update
flags, numeric precision/scale, relationship targets, and picklist metadata.
Some metadata features depend on API version. [getObjectInfo](https://developer.salesforce.com/docs/platform/lwc/guide/reference-wire-adapters-object-info.html),
[GraphQL object metadata](https://developer.salesforce.com/docs/platform/graphql/guide/query-objectinfo.html).

Lightning Data Service sits on UI API. UI API returns data and metadata and
honors object CRUD, field-level security, and record sharing. LDS caches data and
metadata, invalidates dependencies, and deduplicates requests. Layout changes
may appear after a cache timeout rather than immediately.
[Lightning Data Service](https://developer.salesforce.com/docs/platform/lwc/guide/data-ui-api.html).

Metadata-driven record forms are one option; custom UI remains supported.
Salesforce recommends selecting specific fields when possible because full
layouts can return more data. LDS supports custom objects and supported standard
objects, but not custom metadata types. LDS itself does not incur API usage
calls, although it has other limits. Multiple record mutations through these
functions are independent transactions; an atomic multi-record operation needs
another transaction mechanism. [Data guidelines](https://developer.salesforce.com/docs/platform/lwc/guide/data-guidelines.html).

### Optional data is distinct from access permission

`getRecord.fields` fails if a requested field is inaccessible to the context
user. `optionalFields` includes accessible fields and omits inaccessible ones
without failing the request. This is a request behavior for field access. It
does not say that a missing field is false, that the business fact does not
exist, or that the user has permission to execute a related action.
[getRecord](https://developer.salesforce.com/docs/platform/lwc/guide/reference-wire-adapters-record).

Salesforce explicitly distinguishes page layouts from security: hiding a field
on a layout does not secure it against reports, search, or API access. Field-level
security controls access across those channels. [Ways to control field access](https://help.salesforce.com/s/articleView?id=sf.customize_layoutoverview.htm&language=en_US&type=0).

Dynamic Forms adds conditional field/section visibility. Salesforce states that
hidden fields remain accessible elsewhere; visibility rules are not field-level
security. Field visibility and section visibility also evaluate differently.
Page-level Required/Read-Only settings apply to that field instance, while a
universally required field can prevent save even when hidden. [Visibility rule
limitations](https://help.salesforce.com/s/articleView?id=platform.lightning_page_components_visibility_considerations.htm&language=en_US&type=5),
[Dynamic Forms required fields](https://help.salesforce.com/s/articleView?id=sf.dynamic_forms_req_fields.htm&language=en_US&type=5).
**Inference:** These rules organize record entry; they are not evidence of DCS
authorization, business eligibility, transaction atomicity, or completion.

Server-side execution paths need their own security treatment. Current Apex
documentation distinguishes API 67+ user-mode defaults from API 66-and-earlier
system-mode defaults. It recommends explicit sharing/access modes across
versions. `with sharing` governs record access, not field/object permissions;
`WITH USER_MODE` and `stripInaccessible()` address those permissions, with the
latter supporting graceful degradation. Do not generalize a default across API
versions or bypass modes. [Secure Apex classes](https://developer.salesforce.com/docs/platform/lwc/guide/apex-security).

### Namespaces and package versions protect extensions

Package namespaces prevent custom object/field name collisions. For example,
`example_ns__MyCustomObject__c` includes the package namespace. Namespacing alone
does not make client response keys stable: Salesforce's GraphQL packaging
guidance recommends aliases where query rewriting would otherwise break client
references. [Namespaces and aliases](https://developer.salesforce.com/docs/platform/graphql/guide/graphql-wire-lwc-namespace.html).

A managed second-generation package version is an immutable snapshot of
metadata. Upgrades follow ancestry, not merely increasing version numbers;
abandoning an installed ancestry branch can leave subscribers without an
upgrade path. [Package concepts](https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-dev2gp-key-concepts.html),
[package ancestors](https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-dev-dev2gp-package-ancestor-intro.html).

Manageability rules control which components and attributes developers or
subscribers can modify. Upgrades do not uniformly replace customer configuration:
the documented example says existing subscribers do not receive changed page
layouts on upgrade, while code and formula changes can update. [Manageability and upgrades](https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-dev2gp-rules-ancestry-upgrades.html).

Custom metadata types describe application configuration. Their configuration
records are metadata and can be packaged/deployed along with definitions;
ordinary business records on custom objects do not travel with object metadata
deployment. They can represent mappings and business configuration. They are
distinct from custom attributes attached to passenger or flight records.
[Custom metadata types](https://trailhead.salesforce.com/content/learn/modules/custom_metadata_types_dec/cmt_overview).

### Tenant extensibility comes with budgets

Salesforce distinguishes concurrent request limits, timeouts, and total API
allocations. Org API allocations aggregate callers, rather than granting every
user an independent allowance. Edition, licenses, and API family affect limits.
Use actual entitlement rather than a universal number. [API limits](https://developer.salesforce.com/docs/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html).

REST's `Sforce-Limit-Info` reports org usage/allocation. The Limits resource
returns maximum and remaining allocations and can lag consumption by five
minutes. It requires an appropriate permission. Salesforce's first-party
explanation distinguishes daily soft allowances from system-protection blocking;
headroom is not a guarantee that another request will succeed.
[Limit Info header](https://developer.salesforce.com/docs/platform/api-rest/guide/headers-api-usage.html),
[Limits resource](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-limits.html),
[API monitoring](https://developer.salesforce.com/blogs/2024/11/api-limits-and-monitoring-your-api-usage).

## Engineering inferences for the airline platform

These conclusions are **inferences**, not Salesforce claims or approved changes.

| Useful pattern | Consequence here | Boundary |
| --- | --- | --- |
| Product behavior reads versioned metadata | One employee UI can adapt fields and columns by tenant/workspace. | Metadata cannot redefine what boarding completion means. |
| Stable API identity differs from a label | Use immutable field IDs and qualified keys; labels can change. | A package namespace is not a tenant permission or a source-authority namespace. |
| Schema discovery differs from editing configuration | Give the UI an authorized describe response; use separate admin operations to publish definitions. | Provider discovery does not automatically approve new fields. |
| Layout differs from permission | Return authorized field definitions and values; revalidate writes on the server. | Hidden UI controls provide no API protection. |
| Packages/configuration have lifecycle rules | Validate dependencies and migrations before publishing a tenant schema or mapping generation. | An integer version alone does not prove compatible evolution. |
| Shared runtime needs bounded extensions | Budget fields, values, metadata requests, queries, and rendering. | Do not inherit Salesforce's quotas or storage internals. |

## Recommendations to discuss before implementation

**Proposal:** Retain three distinct layers:

1. **Canonical domain:** Stable typed flight, reservation, entitlement,
   passenger-leg, acceptance, seat, document, output, baggage, boarding, and
   closeout contracts. Relationships and source ownership remain explicit.
   Optional standard facts are declared extensions of this contract rather
   than new customer meanings for an existing field. Keep raw provider records,
   authorized UI read projections, and employee command envelopes distinct.
   Reusable optional standard packs can publish approved fields and renderers
   under stable product IDs; enabling a pack cannot grant its write capabilities.
2. **Tenant extension definitions:** Each definition has an immutable ID,
   qualified key, subject kind, type, constraints, labels/help, read/write
   permissions, classification/retention, origin/owner, and lifecycle status.
   Begin with text, boolean, decimal with precision/scale and units, date,
   timestamp, and finite enum. Add references only with approved subject and
   tenant boundaries. Separate definitions from per-record values.
3. **Presentation metadata:** Allow approved sections, columns, ordering, labels,
   and renderer choices. Preserve designed workflows for seat assignment,
   check-in, boarding, and recovery. Tenant metadata should select from a small
   renderer registry, not supply arbitrary JavaScript, HTML, URLs, or commands.

Keep custom values in a bounded `extensions` collection, separate from canonical
fields. A typed JSON value can be an initial storage option; it is not approval
for an unvalidated JSON bag or a decision to replace the operational schema with
an entity-attribute-value database. Search/index/reporting requirements must be
decided before promising arbitrary custom-field queries.

Represent field support, current value, freshness, and permission independently.
An authorized optional field can be supported but unavailable, unset, stale,
or not applicable. Unknown is not `false` or zero. Do not reveal hidden field
definitions or sensitive denial reasons unless policy permits them. A denied
field should not appear in API, SSE, export, diagnostics, search, or AI context.
Reject unauthorized or unknown write fields; do not silently strip a field whose
omission would change an employee command's meaning.

An airline capability still requires the intersection of adapter support,
binding ownership, user grant, workspace policy, scope, freshness, and upstream
preconditions. Field editability is only one part of that decision. A custom
attribute such as `tenant.handlingNote` can be a local staff contribution. A
source-mapped boarding result must remain provider evidence; renaming that field
or rendering a checkbox cannot grant boarding authority.

Mappings should identify approved source paths, target definition IDs, enum/unit
conversions, null handling, sensitivity, relationship targets, and ownership.
Preview and quarantine malformed values. Provider fields unknown to the current
mapping should remain quarantined/unexposed until reviewed; do not convert them
automatically into tenant custom fields. Secrets, endpoints, and authentication
remain server controlled. Bind a mapping/schema version to observed facts and
accepted requests so historical evidence remains interpretable after change.

Version the product API, tenant schema, presentation, adapter mapping, and policy
separately. Additive optional definitions are the normal path. A type change,
enum contraction, new required value, or ownership change needs impact review,
data migration, and compatible command handling. Retire definitions before
deletion; retain IDs/history needed by receipts and exports. Keep vendor-managed
defaults separate from tenant overrides so an upgrade does not erase customer
configuration. Metadata cache keys must include tenant, schema/presentation
version, and visibility generation; grant or context changes must invalidate
stale UI and AI views.

Before implementation, agree on extension ownership, allowed types, requiredness
by workflow, indexing, permission granularity, metadata publication/rollback,
and backwards compatibility. Then specify synthetic two-tenant examples,
authorized describe/record/command behavior, grant revocation, adapter mapping
errors, migration/restore, and budget exhaustion. This would extend the approved
specification deliberately rather than treating the research as an approval.

### A normal add-field lifecycle

**Proposed example:** Customer A wants a local flight handling note; Customer B
does not. The same UI can serve both without a fork.

1. An authorized administrator drafts a text definition with an immutable ID,
   a tenant-qualified key, length limit, ownership, classification, and label.
2. The server checks reserved names, tenant/subject boundaries, quotas,
   read/write grants, and workflow dependencies. Existing records can lack the
   value; this addition does not make flight import or boarding require it.
3. If a provider will supply the value, configure and preview a reviewed mapping
   to that definition. Otherwise record it as an attributed local contribution.
   A display label never chooses the provider path or field owner.
4. Publish an immutable schema/presentation version. The authorized describe
   response includes the definition for permitted users in Customer A only.
5. A registered text renderer displays the note in an approved details section.
   Reads and writes still validate server-side field permissions. The field's
   appearance does not add a boarding or acceptance command.
6. Save typed values with attribution and audit. Change the label without changing
   identity. Change type or requiredness through explicit migration and review.
7. Retire the definition before removal. Preserve interpretation of historical
   values and evidence; replace stale metadata and visibility generations.

## Major pitfalls and remaining gates

- A generic metadata form can display fields but cannot replace domain command
  preconditions or external transaction recovery.
- Optional response omission cannot distinguish unsupported, unavailable, denied,
  and unset data without an additional authorized contract.
- Runtime field names lose compile-time guarantees. Validate mappings and field
  IDs at publication and requests at execution.
- Customer-required fields can make a workflow impossible when a provider lacks
  them. Requiredness must be scoped to a workflow and authority, not all imports.
- Schema, permissions, layout, and mapping caches can disagree. Version changes
  must replace the authorized view, not merely refresh a component label.
- Tenant definitions create storage, indexing, privacy, retention, and migration
  obligations. Set budgets before offering arbitrary extensibility or scripting.
- Salesforce's platform scale, package mechanics, and physical storage are not
  evidence that this repository needs the same architecture.

Actual airline/DCS identity, schema, permission, and retry/confirmation contracts
remain external prerequisites. This proposal does not authorize production
passenger writes. PostgreSQL and multiple writable application instances remain
the separate growth stage recorded in ADR 0004; metadata-driven UI alone does
not justify moving that stage forward.
