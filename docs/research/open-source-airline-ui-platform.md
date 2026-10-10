# Open-source foundations for the airline UI platform

Date: 2026-10-06. Status: research and adoption proposals. No dependencies or
application behavior changed.

The useful Rippling lesson is a shared UI platform: reusable components,
business patterns, schema renderers, documented contracts and verification.
Several open-source projects supply those layers. This note compares adoption
candidates against the existing workstation and its airline command semantics.
[Rippling engineering research](rippling-ui-engineering.md).

The user also requested a sleek, modern appearance “like liner.” This note
interprets that as Linear. Compact spacing, typography, restrained colors and
keyboard interaction are relevant selection criteria. A component library's
default appearance does not establish the final design.

## Recommendation and repository fit

**Recommendation, as an interpretation:** start with shadcn/ui's Radix variant,
Tailwind tokens, TanStack Table and Storybook. Add virtualization when measured
loads require it. Evaluate RJSF's shadcn theme for authorized customer fields.
This offers a compact, original appearance without rebuilding common interaction
behavior. React Aria is an alternative foundation. Ant ProComponents is closest
to reusable business patterns; AMIS is closest to whole-page JSON rendering.
Refine and React-admin are strongest for administration.

The workstation currently uses React 19.3.0, Vite 8.3.2 and TypeScript 7.0.2,
with custom presentation code and no shared form or table library.
[Package manifest](../../legacy/workstation/package.json),
[station workspace](../../legacy/workstation/src/StationWorkspace.tsx),
[customer schema workbench](../../legacy/workstation/src/CustomerSchemaWorkbench.tsx).

The local capture review establishes persistent reservation/flight context,
passenger selection, a dense worklist beside details, next-task navigation and
an audit view distinct from boarding. These are historical workflow references,
not requirements to reproduce vendor styling.
[Reviewed UI guidance](airline-workstation-ui-references.md).

Customer fields already have published definitions, forms, layouts and
authorized projections. They distinguish null, unset, unavailable and invalid
values, preserve exact decimals and require server validation. Any generic
renderer needs an adapter to those contracts.
[Customer schema requirements](../specifications/customer-schema-requirements.md).

## Focused comparison

### shadcn/ui and Radix: the preferred visual foundation

shadcn/ui distributes editable component source. We own the assembled
components and must review updates. Its TanStack data-table documentation is a
construction guide, not a complete enterprise grid. Choose the Radix variant
to align with RJSF's shadcn renderer; the presence of other supported primitive
variants does not make their adapters interchangeable.
[Introduction](https://ui.shadcn.com/docs),
[data-table guide](https://ui.shadcn.com/docs/components/radix/data-table),
[RJSF theme dependencies](https://registry.npmjs.org/%40rjsf%2Fshadcn/latest).

Linear's historical Radix case study says its Orbiter system adopted several
primitives to reduce interaction complexity and improve accessibility. It does
not prove Linear's entire current stack. Its March 2026 design article preserves
information density while simplifying icons, separators and navigation, with
consistent headers and view controls. Its August 2026 engineering article
describes a move to StyleX. Similar visual quality does not require that stack.
[Radix case study](https://www.radix-ui.com/primitives/case-studies/linear),
[design process](https://linear.app/now/behind-the-latest-design-refresh),
[current styling engineering](https://linear.app/now/styling-linear-for-the-future-stylex).

**Airline interpretation:** preserve flight/passenger context and dense rows.
Apply quieter navigation and consistent headers while keeping readiness,
exceptions and command outcomes easy to scan.

### MUI Core and Community X: substantial ready-made coverage

Material UI supplies themed controls, dialogs, navigation and layout, with
official Vite/TypeScript examples. Its default styling would need deliberate
customization for the requested appearance.
[Installation](https://mui.com/material-ui/getting-started/installation/),
[official examples](https://mui.com/material-ui/getting-started/example-projects/).

MUI X Community is MIT licensed. Pro and Premium use commercial licenses.
The licensing page places multi-sort/filter and column pinning in Pro, and
row grouping and Excel export in Premium. Those advanced demos cannot be
treated as the free package's feature set.
[Licensing and tiers](https://mui.com/x/introduction/licensing/).

Community DataGrid requires pagination and limits each page to 100 rows.
It documents density and keyboard navigation; custom cells must cooperate with
its focus model. Paginated administration may fit better than a continuous
passenger worklist.
[Pagination](https://mui.com/x/react-data-grid/pagination/),
[accessibility](https://mui.com/x/react-data-grid/accessibility/).

**Interpretation:** choose its free grid only if the behavior fits. MUI styling
can also wrap a TanStack table. Existing passenger sections do not automatically
require a commercial grouping engine.

### React Aria and TanStack: more control, more composition

React Aria supplies unstyled components and hooks with accessibility,
internationalization and interaction behavior. Its guide demonstrates reusable
wrappers and offers Storybook starters. It supports an original design system
with more assembly than a finished component suite.
[Overview](https://react-spectrum.adobe.com/react-aria/getting-started.html),
[current getting started](https://react-aria.adobe.com/getting-started).

TanStack supplies table state/data processing and headless virtualization. We
own the finished table's accessible structure and keyboard behavior. React Aria
also supplies Table and Virtualizer: choose one virtualization mechanism rather
than assuming both are needed.
[Table overview](https://tanstack.com/table/latest/docs/overview),
[Virtual overview](https://tanstack.com/virtual/latest/docs/introduction),
[React Aria Virtualizer](https://react-aria.adobe.com/Virtualizer).

**Interpretation:** a strong alternative for compact, accessible interaction,
with a composition layer to maintain. It is not a pre-integrated enterprise grid.

### Ant Design and ProComponents: the closest business-pattern library

ProComponents supplies layout, table, form, description, card and skeleton
patterns. Tables and descriptions share configuration; table requests and
form layouts are abstracted. Ant Design has an official Vite guide.
[Component overview](https://github.com/ant-design/pro-components/blob/master/site/components/index.en-US.md),
[ProTable](https://github.com/ant-design/pro-components/blob/master/site/components/table.md),
[Vite guide](https://ant.design/docs/react/use-with-vite/).

**Interpretation:** attractive for repetitive enterprise screens. Stable
ProComponents 2 expects Ant 4/5; current Ant is 6 and Pro 3 remains beta. Ant 5
also needs the documented React 19 compatibility treatment. Unpinned latest
versions do not form a compatible pair.
[Published Pro peers](https://registry.npmjs.org/%40ant-design%2Fpro-components/latest),
[Ant 5 React 19 guide](https://5x-ant-design.antgroup.com/docs/react/v5-for-19-cn).

### Refine and React-admin: useful chiefly for administration

Refine Core adapts data, authorization and live updates through providers and
supports Vite. Its access-control provider needs explicit route checks. Core's
MIT license does not establish that separate enterprise packages are included.
[Quickstart](https://refine.dev/core/docs/getting-started/quickstart),
[data provider](https://refine.dev/core/docs/data/data-provider/),
[access control](https://refine.dev/core/docs/authorization/access-control-provider),
[live provider](https://refine.dev/core/docs/realtime/live-provider),
[separate enterprise integration](https://github.com/refinedev/refine/blob/main/documentation/docs/guides-concepts/multitenancy/index.md).

React-admin supplies resource-oriented administrative screens and a Vite setup.
Its core is MIT. The documented `ra-rbac` and `ra-realtime` packages require
Enterprise subscriptions. Standard Edit defaults to an undoable mutation: it
updates the UI immediately and delays the server request. Pessimistic mode waits
for the provider response.
[Vite](https://marmelab.com/react-admin/Vite.html),
[RBAC boundary](https://marmelab.com/react-admin/AuthRBAC.html),
[realtime boundary](https://marmelab.com/react-admin/Realtime.html),
[mutation behavior](https://marmelab.com/react-admin/Edit.html).

**Interpretation:** useful for schema administration. Refine Core could adapt
our reads and SSE; its MUI package requires older MUI versions. React-admin
introduces more screen conventions. Neither makes boarding a CRUD update.

### RJSF and JSON Forms: governed dynamic fields

RJSF generates forms from JSON Schema, with `uiSchema` and a supplied validator.
Custom fields control behavior; templates control layout; widgets control
inputs. Its MUI theme currently accepts MUI 7 or 9. These extension points could
render customer fields without creating a new component for each definition.
[Quickstart](https://rjsf-team.github.io/react-jsonschema-form/docs/quickstart/),
[customization](https://rjsf-team.github.io/react-jsonschema-form/docs/advanced-customization/custom-templates/),
[published MUI peers](https://registry.npmjs.org/%40rjsf%2Fmui/latest).

JSON Forms separates JSON data schemas from a UI schema of controls, layouts
and rules. It has pluggable renderers. Its current Material renderer expects
MUI 7 and X date pickers 8, so it does not match an unpinned MUI 9 stack.
[UI schema](https://jsonforms.io/docs/uischema/),
[custom renderers](https://jsonforms.io/docs/tutorial/custom-renderers/),
[published Material peers](https://registry.npmjs.org/%40jsonforms%2Fmaterial-renderers/latest).

**Interpretation:** use RJSF's shadcn theme for the preferred visual stack, or its
MUI theme for that alternative. Both RJSF and JSON Forms need typed adapters for
exact decimals, approved references, set/unset, restricted and source-owned
values. Defaults and coercion cannot change field meaning.

### AMIS: a larger schema-rendered page runtime

AMIS uses JSON configuration to render administrative pages, including forms
and tables. Its own README distinguishes a frontend low-code renderer from a
complete low-code platform. This is closer to whole-page server-driven UI than
a component library. Its broad React peer range is not proof of compatibility
with this workstation's React 19 and Vite 8 versions.
[Official repository](https://github.com/baidu/amis),
[published package](https://registry.npmjs.org/amis/latest).

**Interpretation:** defer it until whole screens need controlled JSON authoring.
A typed form renderer is a smaller adoption surface now.

### Twenty and Plane: open-source business-app examples

Twenty's standalone `twenty-ui` is another business-app reference: shared
primitives, components, tokens and prebuilt CSS for React 19. It is MIT despite
the broader CRM's different license boundaries. Its explicit alpha status and
changing APIs lower adoption readiness. Plane is a full AGPL application and
interaction reference, not a drop-in UI library.
[Twenty UI](https://github.com/twentyhq/twenty/blob/main/packages/twenty-ui/README.md),
[package license](https://github.com/twentyhq/twenty/blob/main/packages/twenty-ui/LICENSE),
[CRM license boundaries](https://github.com/twentyhq/twenty/blob/main/LICENSE),
[Plane repository](https://github.com/makeplane/plane).

## Published compatibility and maintenance snapshot

These are publisher registry observations on 2026-10-06, not proposed lockfile
entries. “React” summarizes declared peer ranges. A matching range is necessary
evidence, not a completed build, accessibility audit or React 19.3 compatibility
test. Release dates establish recent publication, not guaranteed support.

| Family | Latest published version | Declared React peers | Repository license |
| --- | --- | --- | --- |
| shadcn distribution CLI | [4.21.3; 2026-10-06](https://registry.npmjs.org/shadcn) | Copied components inherit selected primitives' requirements | [MIT](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) |
| Radix UI | [1.7.0; 2026-10-05](https://registry.npmjs.org/radix-ui) | 16.8/17/18/19 | [MIT](https://github.com/radix-ui/primitives/blob/main/LICENSE) |
| Tailwind / Vite plugin | [4.3.3; 2026-07-16](https://registry.npmjs.org/%40tailwindcss%2Fvite) | CSS tool; Vite 5.2/6/7/8 | [MIT](https://github.com/tailwindlabs/tailwindcss/blob/main/LICENSE) |
| Ant Design | [6.6.5; 2026-09-20](https://registry.npmjs.org/antd) | >=18 | [MIT](https://github.com/ant-design/ant-design/blob/master/LICENSE) |
| ProComponents | [2.8.10; 2025-07-17](https://registry.npmjs.org/%40ant-design%2Fpro-components) | >=17; Ant 4/5 | [MIT](https://github.com/ant-design/pro-components/blob/master/LICENSE.md) |
| MUI Core / X DataGrid | [9.4.0; 2026-08-27](https://registry.npmjs.org/%40mui%2Fmaterial) / [9.15.0; 2026-10-06](https://registry.npmjs.org/%40mui%2Fx-data-grid) | 17/18/19 | [Core MIT](https://github.com/mui/material-ui/blob/master/LICENSE), [Community Grid MIT](https://github.com/mui/mui-x/blob/master/packages/x-data-grid/LICENSE) |
| React Aria Components | [1.21.1; 2026-09-04](https://registry.npmjs.org/react-aria-components) | 16.8/17/18/19 | [Apache-2.0](https://github.com/adobe/react-spectrum/blob/main/LICENSE) |
| TanStack Table / Virtual | [9.2.6; 2026-10-04](https://registry.npmjs.org/%40tanstack%2Freact-table) / [3.14.13; 2026-09-14](https://registry.npmjs.org/%40tanstack%2Freact-virtual) | Table >=18; Virtual 16.8/17/18/19 | [Table MIT](https://github.com/TanStack/table/blob/main/LICENSE), [Virtual MIT](https://github.com/TanStack/virtual/blob/main/LICENSE) |
| Refine Core | [5.0.12; 2026-04-02](https://registry.npmjs.org/%40refinedev%2Fcore) | 18/19 | [MIT](https://github.com/refinedev/refine/blob/master/LICENSE) |
| React-admin | [5.15.4; 2026-09-25](https://registry.npmjs.org/react-admin) | 18/19 | [MIT](https://github.com/marmelab/react-admin/blob/master/LICENSE.md) |
| JSON Forms React | [3.8.0; 2026-06-16](https://registry.npmjs.org/%40jsonforms%2Freact) | 16.12/17/18/19 | [MIT](https://github.com/eclipsesource/jsonforms/blob/master/LICENSE) |
| RJSF Core / shadcn theme | [6.11.0; 2026-09-29](https://registry.npmjs.org/%40rjsf%2Fshadcn) | >=18; Node >=20 | [Core Apache-2.0](https://github.com/rjsf-team/react-jsonschema-form/blob/main/LICENSE.md); [theme declares MIT](https://github.com/rjsf-team/react-jsonschema-form/blob/main/packages/shadcn/package.json) |
| Twenty UI | [2.45.0; 2026-10-02](https://registry.npmjs.org/twenty-ui) | 19; alpha APIs | [MIT](https://github.com/twentyhq/twenty/blob/main/packages/twenty-ui/LICENSE) |
| AMIS | [6.13.0; 2025-08-12](https://registry.npmjs.org/amis) | >=16.8.6; exact compatibility unproved | [Apache-2.0](https://github.com/baidu/amis/blob/master/LICENSE) |
| Storybook React-Vite | [10.6.1; 2026-09-29](https://registry.npmjs.org/%40storybook%2Freact-vite) | 16.8/17/18/19; Vite 5/6/7/8 | [MIT](https://github.com/storybookjs/storybook/blob/next/LICENSE) |

Important pair constraints:

| Pair | Published constraint | Adoption consequence |
| --- | --- | --- |
| Ant 6 + stable ProComponents 2 | Pro expects Ant 4/5 | Use a tested Ant 5 pairing or await stable Pro 3; beta is not stable compatibility. |
| MUI 9 + JSON Forms Material 3.8 | Material renderer expects MUI 7, icons 7, X date pickers 8 | Match older versions or implement another renderer. |
| MUI 9 + Refine MUI 8.0.2 | Adapter expects MUI 6 and X DataGrid 8 | Consider headless Core; do not force incompatible peers. |
| MUI 9 + RJSF MUI 6.11 | Theme accepts MUI/icons 7 or 9 and React >=18 | Coherent declared pairing; still verify exact pinned tools. |
| Radix shadcn + RJSF shadcn 6.11 | Theme uses Radix; React >=18, Core/utils ^6.11 | Match styling and custom widgets; preserve the selected primitives' APIs. |

[Refine adapter metadata](https://registry.npmjs.org/%40refinedev%2Fmui/latest)
supports its row; the other pair metadata is linked above. Published package
metadata takes precedence over broad landing-page compatibility descriptions.

Vite evidence includes Ant/MUI examples, Refine/React-admin guides, Tailwind's
published Vite peers and Storybook's dedicated framework. RJSF uses Vite for its
playground; React Aria describes framework-neutral integration. None proves the
complete candidate stack against Vite 8.3.2 and TypeScript 7.0.2.
[RJSF development setup](https://rjsf-team.github.io/react-jsonschema-form/docs/contributing/),
[Storybook React-Vite](https://storybook.js.org/docs/get-started/frameworks/react-vite).

## The platform layer we would still own

The following are proposals, not new requirements or implementation approval.

- One theme and control vocabulary, with shared status, empty, error and loading
  states. Measure density through readable labels and keyboard operation.
- A passenger worklist pattern with stable identity, visible context, controlled
  selection and an adjacent action/detail region. Local sorting must not change
  a pending party command's targets.
- A customer-field renderer registry generated from authorized published
  definitions. Preserve field-state distinctions and server errors across edits.
- Shared permission-aware actions and multi-step presentation. The service still
  decides readiness, grants and command outcomes; step navigation adds no authority.
- Component contracts and stories for ordinary and exceptional states.
  Storybook supplies isolated development, documentation and tests. Keep service
  and full-workflow Playwright verification as the operational acceptance layer.

React Aria's testing guidance also provides event simulation and ARIA-pattern
test utilities. This is useful evidence that interaction behavior needs explicit
verification beyond visual snapshots.
[Testing guidance](https://react-aria.adobe.com/testing).

Operational requests remain with the existing service: check-in, boarding,
provider routing, immutable party/item identity, original receipts, lost-reply
recovery and SSE context updates. Render a committed airline action only when
the command receipt establishes that outcome. Generic CRUD providers can wrap
administrative reads and local edits where their semantics match. Preserve the
operational contracts in their existing service boundary.
[Established request and field rules](../specifications/customer-schema-requirements.md).

## Radix assessment for current and future work

On 2026-10-06, the user expressed a preference for Radix Primitives and asked
whether the approach fits the current workstation and future evolution.

**Judgment:** Radix is a good foundation for our web UI. It supports incremental
adoption and supplies common focus, keyboard and control behavior. The published
React 19 peers match our React major; the exact workstation integration remains
unverified. Use shadcn's Radix components as starting implementations when useful.
Radix also works with our existing CSS.
[Introduction](https://www.radix-ui.com/primitives/docs/overview/introduction),
[published metadata](https://registry.npmjs.org/radix-ui/latest),
[styling](https://www.radix-ui.com/primitives/docs/guides/styling).

Future resilience should come from shared theme tokens, common controls and
airline patterns with explicit contracts. Screens should reuse those contracts.
Keep domain authority in the existing service. A future primitive replacement
would still need interaction verification, but these boundaries would contain
much of the change.

The maintenance cost includes styling, reviewed updates and composed behavior.
Custom controls must preserve Radix's handlers, refs and accessible semantics.
Passenger grids, configurable field meaning and seat-map interaction need their
own engines and patterns. Avoid a wrapper that merely duplicates every Radix prop.
[Composition requirements](https://www.radix-ui.com/primitives/docs/guides/composition).

**Adoption proposal:** prove the shared controls in one passenger workspace,
including its detail panel and dialogs. Verify keyboard operation, scanner focus,
live updates and original command recovery. Extend the same patterns across
screens after that pilot passes.

## Candidate acceptance checks

A bounded compatibility spike should answer these questions before migration:

1. Does one dense worklist and one detail panel achieve the requested modern
   appearance while preserving context and readable exception reasons?
2. Do the exact React, Vite, TypeScript, Node and pnpm pins build cleanly with
   matched peers, working overlays, focus restoration and no duplicate runtimes?
3. Can employees select multiple synthetic passengers, navigate by keyboard,
   retain focus during live updates and keep selection after sorting or filtering?
4. Does the table support the required page/row model without relying on paid
   features? Use measured synthetic loads before adding virtualization.
5. Can dynamic fields round-trip false, zero, empty text, null, unset and exact
   decimals without coercion, hidden metadata leaks or accidental source edits?
6. Do revision conflicts, validation errors, SSE reconnects and pending command
   recovery preserve the existing service's outcomes and original identity?

This research did not install or execute candidate packages. It establishes a
shortlist, licensing boundaries and compatibility constraints. The visual and
workflow spike must resolve the final selection.
