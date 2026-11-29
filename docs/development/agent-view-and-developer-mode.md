# Agent view and Developer mode

Date: 2026-11-23. This guide records what the
[agent usability specification](../specifications/agent-usability-and-developer-mode.md)
delivered and how to work with it. The evidence behind it is the
[agent usability audit](../research/workstation-ux-audit-2026-11-23.md).

## What a participant sees

The platform opens in the agent view. It shows what a lobby agent or gate agent
needs to serve a passenger or a flight.

- First entry asks for a desk: Lobby or Gate. The browser remembers it.
- Lobby lands on "Find a passenger". Gate lands on "Departures".
- The sidebar holds Lobby, Gate, Station Board and AI tasks. Manage areas appear
  with their existing grants.
- The header search works from any screen.
- Settings, in the account area, holds Theme and Developer mode.

Developer mode adds lab and diagnostic detail in place. It adds Overview, Lab
and "Original operations" to navigation. It shows run and environment tooling,
emulator controls, sample passes, record identifiers and revisions. A header
badge shows that it is on and turns it off.

Developer mode changes what is shown. It grants no permission. The service and
the existing grants still decide every request.

## Running a demo

1. Open `/app/demo` and start a private demo.
2. Choose a desk.
3. Turn on Developer mode in Settings to reach Lab, the simulation clock and
   sample passes.

A Gate desk opens its own boarding pass reader in the agent view, with
"Open reader". The user decided this on 2026-11-28, as decision 08 of the
[white-label operations format](../specifications/white-label-operations-format.md).
Reader setup details and scan history stay in Developer mode. Boarding always
needs a pass. No manual boarding path exists.

A hands-on session with a facilitator follows the
[POC facilitator guide](poc-facilitator-guide.md).

## Building UI

Use the owned mechanism from `@airline/ui`:

- `DeveloperOnly` wraps detail that only Developer mode shows. Use `inline` for
  text inside a sentence.
- `useDeveloperMode()` reads the choice when wording or a control differs.
- `setDeveloperMode()` changes it. Only Settings and the header badge call it.

Rules:

1. Put identifiers, revisions, run and environment tooling, emulator controls
   and recovery internals behind Developer mode.
2. Keep every fact an agent acts on outside it.
3. Never use Developer mode as an authorization check.
4. Say what happened in agent wording, for example "Seat 14C assigned." Keep
   the service message for Developer mode.
5. State a prerequisite before the action. Do not let the agent learn it by
   failing.
6. Give time-gated blockers their time, for example "Boarding opens at 13:30."
7. Use the terms in the specification: Passenger, Lobby, Passenger list,
   Closeout, Boarding pass, AI tasks, Checked in, Pause boarding.

The desk choice lives in `apps/platform-ui/src/platform/desk.ts`. It decides
where the agent lands. Workstation registration is unchanged.

## Unconfirmed requests

One unconfirmed request blocks further actions in the operation, as before. In
the agent view the action shows "Not confirmed" with a "Check again" button, or
`UnconfirmedRequests` shows one notice when the request came from another
screen. "Check again" asks the service for the original receipt. It never
repeats the effect. Developer mode keeps the original wording and the "Original
operations" page.

Recovery after a paired-reader scan works the same way. If the page reloads
while a scan is unresolved, the reader notice offers "Check again" from the
retained scan history.

## Stories and tests

- The catalog toolbar has a Developer mode switch. A story can pin it with
  `parameters: { developerMode: "on" }`. Stories whose components differ by mode
  have a `DeveloperMode` variant.
- Browser stories start with Developer mode on at the Lobby desk. The Playwright
  configuration sets this, because the existing stories exercise lab controls
  and original identities.
- `tests/browser/platform-agent-view.spec.ts` covers the agent view. It opts out
  with an empty storage state.
- Existing catalog-driven stories pass `globals=developerMode:on`.
- `tests/client/agent-wording.test.ts` covers SSR codes, history wording and
  scan next steps.
- Home stories pin their desk in memory with `previewDesk`. They do not read or
  write the browser's stored desk.
- `clientNavigate` in `tests/browser/support/product-home.ts` opens the Home
  flight and reservation tasks by address without a reload.

## Limits

- The Home flight and reservation tasks still exist. They open by address and
  from a Station Board handoff.
- "Request gate change" is a link from Gate to Sources. The form did not move.
- The Gate passenger list is measured at 1280 × 800: twelve rows of at least
  36 px. Lobby rows were already taller than 36 px and are not measured. Narrow
  layouts keep their earlier compact sizes, including some text below 14 px.
- The agent view of AI tasks is checked in the catalog, with the generic
  workbench and with the Gate's own presenters. The Visitor demo has no AI task
  access, so no live run covers it.
- Lab, "Original operations" and the reader emulator leave navigation only.
  They still open by address under their own grants.
- Action counts for the core tasks were measured by hand on 2026-11-23. No
  automated check counts actions.
