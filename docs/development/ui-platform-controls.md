# Shared UI controls and parallel entry

The platform UI has its own document at `/app/`. The existing workstation remains
at `/`, including `/scanner`. Both use the same development and production
origin. Their styles never load into the same document.

Run commands through `scripts/agent-env.sh` when working as an agent:

```sh
pnpm dev
pnpm build
pnpm start
pnpm ui:catalog
pnpm ui:catalog:build
pnpm ui:boundaries
```

Development opens both application entries at `http://127.0.0.1:4317`. The
workstation proxy forwards `/app` assets and hot reload to the platform Vite
server on port 4319. Production serves both builds through the Node service on
port 4318. A deep link under `/app/` uses the platform document. Missing asset
URLs return 404 rather than an HTML fallback.
`OPS_UI_PORT` and `OPS_PLATFORM_UI_PORT` override the development ports while
preserving the single browser origin. `OPS_PORT` selects the backend port.

The catalog runs at `http://127.0.0.1:6006`. Its production output lives in the
ignored `packages/ui/storybook-static` directory. The root build also builds the
catalog. Browser acceptance certifies all three output trees in one receipt.
Catalog stories contain only synthetic component examples. They do not connect
to login or operational APIs.

## Public controls

Import controls from `@airline/ui`. Import `@airline/ui/styles.css` exactly once
in the application document entry. The UI package exports these controls:

| Control | Contract |
| --- | --- |
| `Button` | Native button props; primary, secondary, ghost and danger variants; loading disables repeat input and sets busy state |
| `Input` | Native input props and ref; associate a `Label`, error description and invalid state |
| `Label` | Radix label with `htmlFor` |
| `Select` | Radix selection with value, change callback, options, disabled options and accessible label/description |
| `Dialog` | Radix modal with required title and description, controlled open state or a trigger, close control and restored focus |
| `StatusBadge` | Neutral, success, warning and danger text treatments |
| `Notice` | Common status or alert message with optional explanatory content and action |
| `Spinner` | Labeled loading state that respects reduced motion |

The Foundation catalog demonstrates the actual compact controls, keyboard
selection, modal focus, loading, disabled, invalid and error states. The dark
story uses the same control implementations.

The document owns `html[data-theme="light"]` or `html[data-theme="dark"]`.
Semantic tokens define surfaces, foreground, borders, focus, accent and status
colors. This also themes Radix portals attached to `body`. Features use Tailwind
semantic utilities for ordinary layout and CSS Modules for specialist rules.
Change shared tokens rather than copying control styles into screens.

## Boundaries

`pnpm ui:boundaries` checks the new platform and UI package. Existing legacy code
is excluded from the migration rule. Features use public UI exports and public
module entry points. Only the UI package imports raw Radix primitives. UI controls
cannot depend on platform authentication, domain services or operational clients.
The platform cannot import service code or the workstation stylesheet.

Only the platform document entry imports shared global styles. Feature rules use
CSS Modules without global escapes. The repository `pnpm check` command runs the
same boundary check. Adding a folder does not create a new public contract; export
the intended API through its public entry first.
