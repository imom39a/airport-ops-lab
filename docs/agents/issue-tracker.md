# Local Markdown issue tracker

The user selected `.scratch/` for local ticket tracking on 2026-10-04.
No external issue tracker is needed for this workflow. The folder is excluded
from Git; its files are shared by local sessions in this checkout.

## Implementation tickets

The user invoked `to-spec`, then `to-tickets`, and authorized implementation
without routine confirmation on 2026-10-04. The delivery parent and one-file
vertical tickets live in `.scratch/airline-operations-implementation/`.
The lasting synthesis is `docs/specifications/airline-operations-delivery.md`.
It does not replace the detailed approved baseline contracts.

The SaaS execution effort lives in `.scratch/airline-operations-saas/`. Its
lasting contract is `docs/specifications/airline-operations-saas.md`. Ten tickets
cover tenant foundation and controlled-provider acceptance. Four later tickets
need external source/customer or deployment prerequisites. Keep those gates
explicit; synthetic provider success does not close real airline integration.

Use the triage label and initial status `ready-for-agent`. Claim an available
ticket with `Status: in-progress` and an assignee. Blockers must be `done` before
the whole slice begins. Supporting module preparation may run in parallel for
the current slice, but does not close dependent tickets. Mark a ticket `done`
only after the parent verifies its acceptance criteria and records evidence.
For new implementation efforts, use the checked acceptance plan and manifest in
[Agent execution workflow](execution-workflow.md#run-acceptance) before closure.
The derived board reads these implementation statuses. Do not reopen or close
the completed planning map as a side effect of implementation.

## Layout

- One effort per directory: `.scratch/<effort>/`.
- Canonical wayfinder map: `.scratch/<effort>/map.md`.
- One child ticket per file: `.scratch/<effort>/issues/NN-<slug>.md`.
- Optional derived board: `.scratch/<effort>/board.md`.
- An agreed specification can be saved as `.scratch/<effort>/spec.md` at handoff.
  A research proposal is not automatically an agreed spec.
- Keep lasting research and domain interpretations in `docs/`. Link those
  assets from tickets. The existing glossary is `docs/CONTEXT.md`; ADRs live in
  `docs/adr/`.

The completed baseline map is [Plan the first operational airline baseline](../../.scratch/airline-operations-baseline/map.md).
Its [handoff index](../../.scratch/airline-operations-baseline/spec.md) links
the lasting approved specification. It has no remaining open decisions.

## Wayfinding operations

The local Markdown tracker has no native issue relationships. Metadata fields
express parentage, claims, labels, and blocking.

- **Identity:** the numeric filename prefix identifies a ticket within its map.
  Number tickets from `01`. Do not renumber or reuse an existing identity.
- **Names:** use the full title and a named link when referring to a ticket in
  human-facing prose. IDs belong in metadata and dependency fields.
- **Parent:** a named `Parent:` link points to the map.
- **Labels:** the map has `Labels: wayfinder:map`. A child has a `Type:` field
  and `Labels: wayfinder:<type>`, with type `research`, `prototype`, `grilling`,
  or `task`. A `Mode:` field identifies `HITL` or `AFK`.
- **Open:** use `Status: open` and `Assignee: unassigned` for an unclaimed ticket.
- **Claim:** reread the ticket and its blockers. Before work, save
  `Status: claimed` and assign it to the developer driving the map. Record the
  current session in a comment. A claimed ticket is unavailable to other
  sessions. Release an unfinished claim explicitly; do not steal one.
- **Blocking:** use `Blocked by: NN, NN`. Use `none` when there are no blockers.
  Create all affected tickets before wiring dependency IDs.
- **Frontier:** scan the child files. A ticket is available when it is open,
  unassigned, and every blocker has `Status: resolved`. Order by filename number.
- **Resolution:** append the answer under `## Answer`, save `Status: resolved`
  and the resolution date, then add its named gist and link to the map's
  `Decisions so far`. The answer is the resolution record. Use `## Comments` for
  later conversation and claim history.
- **Out of scope:** close an existing ticket with `Status: resolved` and
  `Resolution: out-of-scope`. Record why. Link it from the map's `Out of scope`
  rather than `Decisions so far`.
- **Board:** refresh its frontier, claims, blocker links, and dependency view
  after a change. The board is a projection, not another source of answers.

## Session rules

Read the map before selecting a ticket. In a charting session, create questions
and wire dependencies without answering them for the human. Earlier human
answers may be imported with their provenance; that is not a new resolution.

Work through one decision ticket per session. Research tickets are the exception.
Claim before work. HITL tickets require the human's participation. Recommendations
and unanswered questions do not count as agreement. Use `grilling` and
`domain-modeling` for discussion and `prototype` for review artifacts.

For the airline baseline map, the user authorized automatic approval of
the remaining recommendations on 2026-10-04. Its Notes record that override.
Routine choices may be resolved in sequence in one session under delegated
authority. Escalate only a material unresolved product choice or an action that
needs actual user access, spending, or publishing authorization. Do not record
delegation as an individual human reply or a completed human prototype review.

Delegate a new research ticket using `research`. Save its findings in `docs/`
on a throwaway `research/<name>` branch, and link its context and assets from
the ticket. Existing completed research can be reused without repeating it.

The map body indexes resolved decisions. Find open decisions by scanning child
metadata; do not paste the open ticket list into the map. Graduate newly sharp
questions from `Not yet specified` into child tickets, then wire their blockers.
After the route is clear, hand off the agreed specification for implementation.
