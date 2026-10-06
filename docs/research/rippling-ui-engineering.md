# Rippling UI stack and engineering

Date: 2026-10-06. Status: primary-source research and labeled interpretations.

This note answers which frontend framework Rippling uses and how it manages
complex enterprise interfaces. It adds no application requirements, dependencies,
or deployment decision. The existing React/TypeScript/Vite lab remains the
approved baseline. See the earlier
[platform extensibility research](rippling-platform-extensibility.md) for the
shared data model and customer extension question.

## Finding

The defensible answer is **React, TypeScript, an internal design system named
Pebble, and a dedicated UI Platform organization**. Current hiring material also
identifies an **Application Framework / Server Driven UI (SDUI)** platform.
Rippling's own engineering posts document reusable interaction logic, shared
localization and date infrastructure, browser test tooling, and server-side
performance work. Evidence and dates appear below.

**Interpretation:** its main advantage comes from making UI engineering a shared
platform. Teams reuse interaction patterns and business semantics alongside
visual components. Performance, test infrastructure, and developer tooling
support that reuse. This shared infrastructure appears to explain much of the
product's breadth and consistency.

## What the public evidence establishes

“Confirmed” below means directly supported by a public primary source. It does
not mean we audited Rippling's private repository or current production rollout.
An old engineering report establishes reported use at that time. A current job
description establishes the organization's stated responsibilities and direction.

| Layer | Evidence | Confidence and scope |
| --- | --- | --- |
| Web UI framework | A Web Design Systems engineer publishes a custom React hook used for nested menus. | Confirmed React use in the product UI. No current React version established. [Menu engineering](https://www.rippling.com/blog/no-more-menu-rage-smooth-navigation-with-usesafearea). |
| Web language | Rippling says its web app underwent a bulk JavaScript-to-TypeScript migration. | Confirmed adoption. The article also reports retained type/lint violations, so this does not establish complete strict typing. [Quality Week](https://www.rippling.com/blog/quality-week). |
| Design system | A Web Platform staff-engineer profile names Pebble and describes a library built internally. | Confirmed internal component platform as of February 2024. [Lavkush profile](https://www.rippling.com/blog/meet-the-ripplers-lavkush-helped-build-components-drive-ripplings-success). |
| Application framework | The UI Platform role names configuration-driven experiences, schema-based rendering, platform APIs, and SDUI. | Current stated platform work. Exact schema, renderer, and adoption coverage are unpublished. [UI Platform role](https://ats.rippling.com/pl-PL/rippling/jobs/7391e8aa-03bc-4f6b-b9c7-75481059ed8a). |
| Frontend delivery | Web Infrastructure describes a transition from a coupled monolith toward federated delivery. | Current stated transition; completion is unknown. [Web Infra role](https://ats.rippling.com/fr-FR/rippling/jobs/cae068ac-8f97-463c-b2a3-1558ecdafc7e). |
| Web end-to-end tests | Rippling documents replacing Selenium/WebdriverIO with Playwright and TypeScript. | Confirmed historical implementation, March 2024 update. [E2E overhaul](https://www.rippling.com/blog/revisiting-end-to-end-testing). |
| Mobile and kiosk | Rippling documents React Native for Rippling Mobile and Rippling Kiosk. | Separate native app stack, March 2025 update. [React Native upgrades](https://www.rippling.com/blog/react-native-upgrades). |
| Public website | Vercel's direct customer case study describes Next.js, Vercel, and headless WordPress. | February 2023 website evidence from the supplying vendor. It does not establish Next.js for the authenticated HR/IT/Finance app. [Website case study](https://vercel.com/customers/how-vercel-and-next-js-keep-rippling-on-their-rising-path-to-success). |

## How Rippling contains UI complexity

### Shared components include difficult behavior

The February 2024 Lavkush profile reports 100+ components supporting 30+ products,
over 90% component code coverage, and detailed documentation. It describes shared
internationalization infrastructure covering 500,000 strings across 4,000+
pages, with IntelliSense, a strings dashboard, and screenshot capture. A custom
DateTime library underpins date, time, range, and calendar controls with
localization support. These are dated company-reported figures, not current
measurements. [Lavkush profile](https://www.rippling.com/blog/meet-the-ripplers-lavkush-helped-build-components-drive-ripplings-success).

In a first-person public post, Rippling designer Saha Hammari identifies **Flow**
as a widely used Pebble pattern for multi-step processes. He describes a Benefits
designer improving it for use across Payroll, HR, and Finance, and says the
design team shares ownership of the system. This is practitioner testimony;
the post's exact publication date was not reliably established.
[Flow contribution post](https://www.linkedin.com/posts/sahadeva_im-glad-to-publicly-recognize-aida-rezaei-activity-7439720711897829378-fVuU),
[Rippling author identity](https://www.rippling.com/blog/author/author-bio-saha-hammari).

The October 2025 menu article gives a concrete implementation example: a shared
React hook handles cursor movement between a menu and submenu. It keeps transient
pointer coordinates in refs to avoid extra renders and uses deterministic
interaction transitions. The post demonstrates attention to reusable behavior;
it does not establish an accessibility audit or an interaction-speed benchmark.
[Menu engineering](https://www.rippling.com/blog/no-more-menu-rage-smooth-navigation-with-usesafearea).

### A platform team supplies higher-level building blocks

The current UI Platform role describes shared primitives, application architecture,
performance guardrails, and delivery foundations serving 40+ product teams.
SDUI and schema-based rendering are explicit responsibilities. The source does
not establish adoption across every screen.
[UI Platform role](https://ats.rippling.com/pl-PL/rippling/jobs/7391e8aa-03bc-4f6b-b9c7-75481059ed8a).

The June 2026 Custom Apps announcement supplies product evidence for configurable
interfaces: Canvas Pages use Rippling's component library; Custom Objects receive
permissions, workflows, reports, and REST APIs; functions can run from UIs or
workflows. These are advertised customer platform capabilities. The announcement
does not name the Canvas renderer or establish that it is identical to the
internal SDUI framework. [Custom Apps](https://www.rippling.com/blog/custom-apps-and-rippling-data-cloud).

### The interface delegates business semantics to shared engines

The real-time reporting article describes user-selected attributes becoming a
query plan. Domain-aware defaults decide joins and pre-aggregation. Users can
edit operations from the UI. The engine models operation dependencies as a DAG
and executes the plan. This explains how a powerful builder can hide some data
complexity while retaining explicit operations. It is evidence for reporting,
not a universal architecture for every workflow. [Reporting engine](https://www.rippling.com/blog/ripplings-real-time-reporting-engine).

The reporting scaling follow-up documents server queries for column-filter
choices, drilldowns, and rollups. Its revised engine applies permission filters
before joins and aggregations. RQL separates logical operations from the query
engine. These are backend mechanisms that make complex data interfaces practical;
they do not identify a frontend grid library. [Reporting scale](https://www.rippling.com/blog/thousands-millions-scaling-reporting-engine).

### Performance includes the complete data path

Fast Serializers Part 1 explains that the API read path excludes fields the user
cannot access, computes properties, and serializes JSON for the frontend.
Field-level permissions live in the serializer layer. It identifies broad
“all fields” serialization as a cause of unnecessary data and increasing latency.
This is historical Django REST Framework/PyMongo evidence, not proof of every
current service's stack. [Fast Serializers Part 1](https://www.rippling.com/blog/scaling-stories-at-rippling-fast-serializers-part-1).

Part 2 connects a batched employee endpoint's tail latency directly to page-load
time. Rippling split read/write serialization, made expensive properties opt-in,
blocked new “all fields” usage, and began cursor pagination work. The article
reports a greater-than-half improvement in P95 page loads across the application,
while explicitly attributing it to several efforts. Production double reads
checked correctness and performance during the migration. [Fast Serializers Part 2](https://www.rippling.com/blog/scaling-stories-at-rippling-fast-serializers-part-2).

### Quality infrastructure makes reuse sustainable

The E2E overhaul documents DB snapshot restoration for fixtures, screenshot
tests in Playwright Docker, traces/videos/reports, and test owners visible to
Product and Design. Changed-file mappings select test sets. Prior execution
durations drive bin-packed parallel batches. Rippling tied these checks to
trunk-based development and PR gates. This is a concrete account of supporting a
large product surface, with developer onboarding and failure diagnostics included.
[E2E overhaul](https://www.rippling.com/blog/revisiting-end-to-end-testing).

Its public report-merger repository corroborates custom Playwright tooling.
GitHub marks it archived on April 19, 2025. Treat it as historical source material,
not a recommendation to install it. [Report-merger source](https://github.com/Rippling/playwright-merge-html-reports).

The Quality Week article, updated June 2025, describes the **2024** event. A
cleanup removed 50,000 TypeScript/lint violations after the bulk migration.
This supports ongoing maintenance investment and also exposes migration debt.
[Quality Week](https://www.rippling.com/blog/quality-week).

### Architecture evolves as team count grows

The Web Infra role describes an internal web CLI, build telemetry, artifact
delivery, and independent product builds/tests/releases while preserving one
customer experience. Webpack, Vite, and Module Federation appear as candidate
experience, so the listing does not prove a particular deployed bundler. Its
50+ product-team scope differs from UI Platform's 40+; these describe different
team responsibilities, not an audited company census.
[Web Infra role](https://ats.rippling.com/fr-FR/rippling/jobs/cae068ac-8f97-463c-b2a3-1558ecdafc7e).

## What remains unknown

The reviewed public material does not establish the authenticated web app's
current router, state store, client data cache, CSS system, form-validation
library, table/grid dependency, exact bundler, package manager, React version,
or unit-test runner. It does not establish MUI, Ant Design, shadcn/ui, Redux,
Zustand, React Query, Formik, React Hook Form, AG Grid, or TanStack Table as its
standard choices. Pebble's public profile also does not establish whether every
primitive is implemented without third-party dependencies.

Current job descriptions show investment in accessibility and AI-assisted
development. They do not establish measured accessibility conformance,
production code-generation coverage, or complete federation/SDUI adoption.

Most Rippling blog and ATS pages rejected direct fetches. Their prose was checked
through indexed first-party page content, sometimes returned under Rippling's
preproduction hostname. Canonical public links are cited here. This introduces
index freshness limits. No authenticated customer UI, private source, or
production telemetry was inspected. Secondary interview and tech-stack
aggregators were excluded. Vendor case-study evidence is explicitly identified.

## Interpretations for Airline Ops Lab

These are research takeaways, not confirmed requirements or approved changes:

1. Invest in shared behavior as repeated needs emerge: error handling, dense
   record views, dates, menus, and multi-step flows deserve stable contracts.
   A component's interaction states matter as much as its appearance.
2. Keep configuration bounded by a trusted component vocabulary and typed
   business model. Customer fields and layouts can reuse that vocabulary without
   turning every operational action into a generic form.
3. Keep permissions, joins, derived values, and command decisions in their
   authoritative shared services. A capable builder UI depends on those semantics.
4. Measure user-visible latency across rendering, API work, and payload size.
   Improve the slow path before selecting a new frontend library.
5. Make shared patterns reviewable through deterministic fixtures, representative
   browser stories, visual checks where appropriate, ownership, and useful traces.
6. Adopt separate frontend delivery only when team/deployment constraints justify
   it. Rippling's scale and transition do not establish a need for federation here.

## Suggested reading order

1. [Lavkush and Pebble](https://www.rippling.com/blog/meet-the-ripplers-lavkush-helped-build-components-drive-ripplings-success) — Rippling Team; updated 2024-02-06.
2. [UI Platform role](https://ats.rippling.com/pl-PL/rippling/jobs/7391e8aa-03bc-4f6b-b9c7-75481059ed8a) — Rippling employer description; accessed 2026-10-06; publication date unavailable.
3. [E2E overhaul](https://www.rippling.com/blog/revisiting-end-to-end-testing) — Anoop Raveendran, Rippling; updated 2024-03-26.
4. [Fast Serializers Part 1](https://www.rippling.com/blog/scaling-stories-at-rippling-fast-serializers-part-1) and [Part 2](https://www.rippling.com/blog/scaling-stories-at-rippling-fast-serializers-part-2) — Arvind Saripalli, Rippling; updated 2024-04-11.
5. [Reporting engine](https://www.rippling.com/blog/ripplings-real-time-reporting-engine) — Venu Madhav, Rippling; updated 2024-04-11.
6. [Reporting scale](https://www.rippling.com/blog/thousands-millions-scaling-reporting-engine) — Ayush Rai, Rippling; updated 2024-04-11.
7. [Menu engineering](https://www.rippling.com/blog/no-more-menu-rage-smooth-navigation-with-usesafearea) — Jasmeet Singh, Rippling; published 2025-10-23.
8. [Web Infra role](https://ats.rippling.com/fr-FR/rippling/jobs/cae068ac-8f97-463c-b2a3-1558ecdafc7e) — Rippling employer description; accessed 2026-10-06; publication date unavailable.

The articles supply the technical detail. The two current roles supply the
clearest public account of the platform's present direction.
