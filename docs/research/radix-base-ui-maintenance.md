# Radix and Base UI maintenance

Date: 2026-10-07. Status: research and recommendation.

Choosing Radix was defensible. Current upstream evidence does not establish
that Radix is abandoned or approaching an announced end of support. Base UI
deserves an explicit comparison while the UI overhaul remains in progress.
This note does not change the approved implementation specification.

## Confirmed facts

| Evidence | Finding and limit |
| --- | --- |
| [Radix repository](https://github.com/radix-ui/primitives) and [repository API](https://api.github.com/repos/radix-ui/primitives) | The project identifies WorkOS as its maintainer. The repository is neither archived nor disabled. This identifies the present maintainer; it does not promise future support. |
| [Radix publisher registry](https://registry.npmjs.org/radix-ui) | The latest stable package is `radix-ui` 1.7.0, published on 2026-10-05 at 23:09 UTC. It declares React 19 support in its peer range. Publication and declared compatibility do not prove every component works with our exact application. |
| [Radix functional commit](https://github.com/radix-ui/primitives/commit/b55dc4f6e8d4e288388d63d5283892eebba430de) | A Toast hydration fix landed on 2026-10-07 at 20:53 UTC. This is present code maintenance, rather than an inference from an open issue count. |
| [Radix documented releases](https://www.radix-ui.com/primitives/docs/overview/releases) | The latest documented entry is 2026-07-20. It includes Dialog accessibility, Tooltip rendering, form-event and tree-shaking fixes. This changelog predates the latest package publication and source commits. |
| [Base UI releases](https://base-ui.com/react/overview/releases) and [publisher registry](https://registry.npmjs.org/@base-ui/react) | Base UI became stable at 1.0.0 on 2025-12-11. Its latest stable package is 1.8.0, published on 2026-09-04. It includes Combobox, Autocomplete and Number Field, alongside common controls. |
| [Base UI homepage](https://base-ui.com/) | Base UI reports seven full-time developers, designers and managers. Its comparison says that active development is the most important difference from Radix. This is Base UI's claim about its own staffing and competitive position. It is not a WorkOS support announcement. Base UI also says it offers no formal SLA or guaranteed response times. |
| [shadcn/ui announcement](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default) and [dated source](https://github.com/shadcn-ui/ui/blob/main/apps/v4/content/docs/changelog/2026-07-base-ui-default.mdx) | On 2026-07-02, shadcn/ui made Base UI the default for new projects. It explicitly retains Radix support and says migration is unnecessary for working applications. This is shadcn/ui's policy for its own components, rather than a WorkOS lifecycle guarantee. |

## What remains unknown

I found no Radix Primitives deprecation notice or end-of-support date in the
upstream repository and release sources reviewed above. This is a bounded
search result, not a guarantee that support will continue indefinitely.
Recent commits and package releases cannot establish future staffing, response
times or a maintenance contract. Base UI's staffing statement and broader
component coverage do not independently prove better accessibility or fewer
defects in our workflows. Those outcomes require application verification.

## Local context and recommendation

The current [shared package](../../packages/ui/package.json) pins Radix 1.7.0.
[Its controls](../../packages/ui/src/controls.tsx) import Checkbox, Dialog,
Label, RadioGroup, Select and Tabs. Earlier
[UI platform research](open-source-airline-ui-platform.md) preferred Radix
partly to align with RJSF's shadcn renderer. That is a documented compatibility
rationale; it does not establish that Base UI was an unsuitable candidate.

**Judgment:** Radix was a reasonable choice. Calling it a mistake because of
an asserted future support shutdown would exceed the evidence. For a fresh
choice today, I would favor evaluating Base UI first when complex inputs and
a dedicated development team matter. Its Combobox and Autocomplete could
reduce custom composition work for searchable airline and station controls.

For this overhaul, compare Base UI within the owned shared controls before
committing to replacement. A Dialog and Select pilot can reveal differences
in focus, overlays, keyboard interaction and public component contracts.
Proceed only after parity is demonstrated and renderer compatibility is
resolved. Existing Radix behavior remains a defensible baseline while that
comparison runs. This recommendation does not authorize a code migration.
