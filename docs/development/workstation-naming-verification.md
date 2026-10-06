# Workstation naming verification

The [specification](../specifications/workstation-and-mobile-naming.md) fixes
the two 14-character formats and the user-confirmed acceptance boundaries.
The [version-2 acceptance plan](../agents/acceptance/workstation-naming.json)
maps the implementation tickets to public behavior and transition cases.

The primary journey uses the real employee browser against the service. It
checks setup, visible names, actual work location, movement, persistence, fixed
reassignment, and held submissions. Public API/process tests support precise
allocation conflicts, authorization, retained-data upgrade, and restart probes.
The controlled provider supplies independent original-destination and effect
evidence. Scanner browser/API/process behavior remains established regression
coverage; persisted names cannot restore reader authority.

Execution logs, the current manifest, red/green probes, and separate Standards
and Spec reports live in the local `.scratch/workstation-naming/` tracker.
The acceptance CLI verifies the actual source and requirement fingerprints,
case coverage, proof files, checks, and review attestations before closure.
The local `acceptance/current.md` record identifies the accepted attempt after
that verification succeeds. This document does not substitute for that record.

Run the plan through the pinned environment:

```sh
scripts/agent-env.sh pnpm acceptance:run --plan docs/agents/acceptance/workstation-naming.json --out .scratch/workstation-naming/acceptance/run-01
```

Read the implementation board before claiming work. Ticket criteria close only
after both review axes resolve and the manifest verifies. Application names
represent logical profiles. Synthetic and controlled-provider success does not
establish physical device identity or certified common-use compatibility.
