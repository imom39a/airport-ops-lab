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
Catalog stories contain only synthetic component examples. They do not connect
to login or operational APIs.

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
| `Table` | Native table and caption inside a keyboard reachable region that scrolls locally |
| `StatusBadge` | Neutral, success, warning and danger text treatments |
| `Notice` | Common status or alert message with optional explanatory content and action |
| `Spinner` | Labeled loading state that respects reduced motion |

The Foundation and Workflows catalog stories demonstrate the actual controls.
They cover required input, native submission and reset, refs, single and multiple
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
