# Shared UI controls and primary platform

The main platform opens at `/app/`, and `/` redirects there. Explicit Demo opens
at `/app/demo`; the reader uses `/app/scanner`. Development and production use
one origin. The archived stylesheet stays outside the platform and Docker image.

Run commands through `scripts/agent-env.sh` when working as an agent:

```sh
pnpm dev
pnpm build
pnpm start
pnpm ui:catalog
pnpm ui:catalog:build
pnpm ui:catalog:check
pnpm ui:boundaries
```

Development opens the platform at `http://127.0.0.1:4317`. Its Vite server
proxies API, WebSocket and health traffic to the service on port 4318.
Production serves platform assets through that Node service. Deep links under
`/app/` use the platform document. Missing assets return 404 rather than HTML.
`OPS_UI_PORT` overrides the development platform port; `OPS_PORT` selects the
backend port. The [archive guide](../../legacy/README.md) describes comparison.

The catalog runs at `http://127.0.0.1:6006`. Its production output lives in the
ignored `packages/ui/storybook-static` directory. The root build also builds the
catalog. Default browser acceptance certifies platform and catalog outputs in
one receipt. Explicit comparison also certifies the archived workstation assets.
Catalog stories use synthetic fixtures. App entries render the actual feature
components and their CSS Modules. Actions update local preview state. They do
not connect to login or operational APIs.

## Storybook workflow

Follow these steps when adding UI, changing a control or composing a new screen.

1. Start the catalog with `scripts/agent-env.sh pnpm ui:catalog`. Open
   `http://127.0.0.1:6006`. Search its Controls and App entries. Read the matching
   implementation and current app usage before choosing a component.
2. Reuse public `@airline/ui` controls for buttons, inputs, choices, dialogs,
   panels, tables, disclosures and feedback. Compose domain presentation in its
   feature. Add a shared control before introducing a native duplicate of these
   controls. Move a pattern into the shared package when multiple features need the
   same contract. Keep policy, authentication and request controllers in the app.
3. Add or update stories in the same change. Put shared stories beside their
   controls in `packages/ui/src`. Give each control a `Controls/ComponentName`
   title, a public import and `component` metadata. Register compound parts with
   `subcomponents`. Put app stories beside the feature they render. Import the
   actual component and its styles; use fixed synthetic fixtures and local
   callbacks. Document ownership, app usage and any reuse limits.
4. Cover the states the component supports. Include relevant empty, invalid,
   pending, unavailable, disabled and read-only states. Check the theme toolbar
   in light and dark, narrow browser sizes, long content and keyboard interaction.
   Reuse the workflow stories for form reset, modal focus and retained scroll.
5. Run the checks below. For behavior changes, also run affected browser tests.
   Record relevant story links and visual or interaction checks in review
   evidence. Catalog examples cover presentation; operational browser tests
   still verify permissions, requests, recovery and provider effects.

```sh
scripts/agent-env.sh pnpm ui:catalog:check
scripts/agent-env.sh pnpm typecheck
scripts/agent-env.sh pnpm ui:boundaries
scripts/agent-env.sh pnpm ui:catalog:build
```

The catalog coverage check compares public runtime exports with dedicated
control story metadata. It also follows real imports and JSX compositions from
`App/` stories to app presentation files. A new control or app presentation file
without a discoverable story fails `pnpm check` and the root catalog build.
Native duplicates of shared buttons, inputs, choices, tables and disclosures
also fail. Type exports need no entry. Compound parts can share their parent's
entry. This check proves discoverability, not complete state or visual coverage;
review the actual rendering and app composition as well.

`apps/platform-ui/src/catalog/coverage.json` records the few live bootstrap and
admission exclusions. Give each a concrete reason. The check rejects missing or
stale exclusions. Add view stories when a new presentation seam becomes available.

Use the Developer mode toolbar beside the theme toolbar. Components that hide lab
or diagnostic detail render differently in each mode. Check both. Add a
`DeveloperMode` story variant when a component differs. The
[agent view guide](agent-view-and-developer-mode.md) has the rules.

## Catalog structure and current app coverage

| Entry | What it represents | Source owner |
| --- | --- | --- |
| Catalog / Start here | Lookup and maintenance guide | `packages/ui/src/Catalog.stories.tsx` |
| Controls / named control | Public props, usage and component states | `packages/ui/src/*.stories.tsx` |
| Controls / Foundation and Workflows | Combined form, keyboard, focus and scroll examples | `packages/ui/src` |
| App / Platform | Shell, responsive navigation, overview, sign-in, Demo access and original operations | `apps/platform-ui/src/platform` |
| App / Home | Search, worklists, flight and reservation tasks, invitations and desk overview | `apps/platform-ui/src/modules/home` |
| App / Passenger Desk | Roster, party check-in, seats, bags, documents, holds and history | `apps/platform-ui/src/modules/passenger-desk` |
| App / Gate | Boarding, manifest, closeout, traveller facts and paired reader controls | `apps/platform-ui/src/modules/gate` |
| App / Station Board and Station | Filters, movement tables, exact-flight dialog and source context | `apps/platform-ui/src/modules/station-board` |
| App / Sources | Observations, connection administration, review, requests and audit | `apps/platform-ui/src/modules/sources` |
| App / Client Naming | Positions, profiles, association setup and current client | `apps/platform-ui/src/modules/client-naming` |
| App / Customer fields | Records, query controls, local capture, schema definition and permissions | `apps/platform-ui/src/modules/customer-fields` |
| App / Lab | Run creation, clock, workstations, flights, invitations, members and training | `apps/platform-ui/src/modules/lab` |
| App / Administration | Named agent workbench, read-only directory/configuration, retained Demo setup and invitation redemption | `apps/platform-ui/src/modules/administration` |
| App / Scanner | Paired reader, issued pass and PDF417, faults, feedback and retained history | `apps/platform-ui/src/scanner` |
| App / Runtime | Training comparison and protocol-specific original request results | `apps/platform-ui/src/runtime` |

Full task stories compose the real app components. Open their normal tabs,
dialogs, record rows and disclosures to inspect nested UI. Each preview owns
its router, in-memory storage, fixtures and local callbacks. A story-only runtime
uses the production selection owner. Schema, naming and source controllers can
decode local reads without starting live delivery. Station and scanner views
accept their existing public view contracts. Route adapters keep authentication,
polling and operational connections. Browser acceptance still verifies those
complete flows and authority rules.

## Public controls

Import controls from `@airline/ui`. Import `@airline/ui/styles.css` exactly once
in the application document entry. The UI package exports these controls:

| Control | Contract |
| --- | --- |
| `Button` | Native button props; primary, secondary, ghost and danger variants; loading disables repeat input and sets busy state |
| `Input` | Native input props and ref; associate a `Label`, error description and invalid state |
| `Textarea` | Native multiline input, ref, required validation, form values and reset |
| `Checkbox` | Radix checkbox with native form name/value, required and disabled props, mixed state and button ref |
| `RadioGroup` | Labeled single choice with Radix roving focus, name/value, disabled options and root ref |
| `MultiChoice` | Labeled checkbox fieldset, repeated native form values, controlled or default selection and fieldset ref |
| `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | Owned Radix parts with refs, disabled tasks and manual activation by default |
| `Label` | Radix label with `htmlFor` |
| `Select` | Radix selection with value, change callback, options, disabled options and accessible label/description |
| `Dialog` | Radix modal with title and description, controlled open state or a trigger, explicit focus callbacks, content ref and a fixed close control above its scrolling body |
| `FormField` | Label, hint and error wired to the rendered control through stable IDs and ARIA props |
| `Panel` | Labeled section with contextual heading, description and wrapping actions |
| `Table` | Native table and caption inside a keyboard reachable region that scrolls locally; `regionLabel` can preserve a distinct region name |
| `Disclosure` | Native details and summary, open state, toggle events, keyboard behavior and details ref; feature classes remain scoped |
| `StatusBadge` | Neutral, success, warning and danger text treatments |
| `Notice` | Common status or alert message with optional explanatory content and action |
| `Spinner` | Labeled loading state that respects reduced motion |
| `Switch` | Labelled on/off setting that applies immediately, such as Developer mode in Settings. Pair it with `Label`. |
| `DeveloperOnly`, `useDeveloperMode`, `setDeveloperMode` | Display gate for lab and diagnostic detail. It hides content and grants no permission. See the [agent view guide](agent-view-and-developer-mode.md). |

Dedicated entries document each public control and its supported states.
Foundation and Workflows compose the same implementations. They cover required
input, native submission and reset, refs, single and multiple
choices, mixed and disabled states, task tabs, local worklists and pending saves.
Light and dark stories use the same implementations. The asynchronous example
holds a local promise until the user completes it. It makes no operational request.

`Textarea` keeps native props such as `rows`, `readOnly`, `required`, `form` and
`onChange`. `Checkbox` submits only checked, enabled values. `MultiChoice` uses
one repeated `name` for its choices, so read it with `FormData.getAll(name)`.
An uncontrolled group returns to `defaultValue` on an uncanceled native form
reset. A controlled group leaves reset policy with its caller, as a controlled
input does. The group does not invent a minimum selection requirement. A workflow
that needs one validates it and supplies its own described error.

Use `FormField` to share label and feedback wiring without putting validation
policy in the UI package:

```tsx
<FormField id="review-note" label="Review note" hint="Use synthetic details." error={error}>
  {props => <Textarea {...props} name="note" ref={noteRef} required />}
</FormField>
```

Tabs use manual activation. Arrow keys move focus; Enter or Space selects the
task. Set `activationMode="automatic"` deliberately for panels whose immediate
activation is appropriate. Keep workflow controllers outside the tab panel so
changing presentation does not replace an operational request or scope.

When a controlled dialog has no Radix trigger, or its trigger can disappear,
provide `onOpenAutoFocus` and `onCloseAutoFocus`. Prevent the default focus action
and focus a current, enabled target through its ref. The caller owns the pending
request and decides when to close. `Button loading` disables repeated input and
exposes busy state; it does not decide whether a result remains authorized.
The dialog header stays outside the bounded scrolling body on short displays.
Features can compose tables and forms inside it without moving the close action.

The document owns `html[data-theme="light"]` or `html[data-theme="dark"]`.
Semantic tokens define surfaces, foreground, borders, focus, accent and status
colors. This also themes Radix portals attached to `body`. Features use Tailwind
semantic utilities for ordinary layout and CSS Modules for specialist rules.
Change shared tokens rather than copying control styles into screens.

## Boundaries

`pnpm ui:boundaries` discovers the whole platform source tree, UI source tree and
the operational client source tree when present. New runtime, module and scanner
files receive the same rules without a filename allowlist. Existing legacy code
is excluded from the migration rule. Features use public UI and operational client
exports and public module entries. Only the UI package imports raw Radix
primitives. UI controls cannot depend on platform authentication, domain services
or operational clients. The client imports public contracts and its own files;
it cannot depend on applications, service code, UI or presentation styles.
Browser sources cannot import Node server modules, legacy workstation code or
service code. JSX and direct DOM iframe composition are rejected.

Only a local module-script entry referenced by a platform HTML document imports
`@airline/ui/styles.css`. A scanner folder alone grants no global-style exception.
Other styles use CSS Modules. Every selector branch needs positive local scope;
classes only in negations, relational conditions or one branch of `:is` do not
scope a global rule. Imports, export-from, literal dynamic imports, requires and
TypeScript type imports receive the same ownership checks. Nonliteral module
imports reject. The repository `pnpm check` runs this checker. The public CLI
fixtures in `tests/system/ui-boundaries.test.ts` prove both allowed composition
and rejected dependencies/styles as new source paths appear.

Radix owns keyboard and form mechanics for
[Checkbox](https://www.radix-ui.com/primitives/docs/components/checkbox),
[Radio Group](https://www.radix-ui.com/primitives/docs/components/radio-group)
and [Tabs](https://www.radix-ui.com/primitives/docs/components/tabs).
[Dialog's focus callbacks](https://www.radix-ui.com/primitives/docs/components/dialog#content)
provide the explicit asynchronous handoff. Use the public owned wrappers so
styles and accessibility behavior keep one owner.
