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

## Story evidence map

Each numbered story maps below to public cases in the acceptance plan. The plan
contains each case's setup, action, expected outcome, check IDs, and proof files.
Registry cases use HTTP and process tests. UI cases use the employee browser
against the service. Attribution cases inspect canonical receipts, persisted
history, scanner lifecycle, and independent provider effects. The acceptance
manifest supplies the actual command logs; the separate review reports assess
these mappings before the local current result can claim acceptance.

| Story | Public cases |
| --- | --- |
| 1 | `naming.ui.01.fixed-journey`, `naming.ui.01.portable-journey` |
| 2 | `naming.ui.01.fixed-journey`, `naming.ui.01.portable-journey` |
| 3 | `naming.ui.02.shared-tabs` |
| 4 | `naming.registry.01.accepted-format`, `naming.ui.01.fixed-journey` |
| 5 | `naming.registry.01.accepted-format`, `naming.ui.01.fixed-journey` |
| 6 | `naming.registry.02.suffix-format`, `naming.ui.01.portable-journey` |
| 7 | `naming.registry.02.suffix-format`, `naming.ui.01.portable-journey` |
| 8 | `naming.registry.01.accepted-format`, `naming.registry.01.position-bounds`, `naming.ui.01.fixed-journey` |
| 9 | `naming.registry.01.accepted-format`, `naming.registry.01.terminal-identity`, `naming.ui.01.fixed-journey` |
| 10 | `naming.registry.01.terminal-identity`, `naming.registry.01.raw-labels`, `naming.ui.01.fixed-journey` |
| 11 | `naming.registry.01.terminal-identity` |
| 12 | `naming.registry.01.accepted-format`, `naming.registry.01.raw-labels`, `naming.ui.01.fixed-journey` |
| 13 | `naming.registry.01.accepted-format`, `naming.ui.01.fixed-journey` |
| 14 | `naming.registry.01.alias-collisions`, `naming.ui.01.setup-errors` |
| 15 | `naming.registry.01.raw-labels` |
| 16 | `naming.registry.01.terminal-identity`, `naming.registry.01.raw-labels` |
| 17 | `naming.registry.01.terminal-identity`, `naming.registry.01.alias-collisions` |
| 18 | `naming.registry.01.alias-collisions` |
| 19 | `naming.registry.01.accepted-format`, `naming.registry.01.position-bounds` |
| 20 | `naming.registry.01.position-bounds` |
| 21 | `naming.registry.01.position-bounds`, `naming.ui.01.unregistered-journey` |
| 22 | `naming.ui.02.fixed-gate-change` |
| 23 | `naming.registry.02.suffix-format`, `naming.ui.01.portable-journey` |
| 24 | `naming.registry.02.suffix-format`, `naming.ui.01.portable-journey` |
| 25 | `naming.registry.02.suffix-format`, `naming.ui.01.portable-journey` |
| 26 | `naming.registry.02.candidate-retry`, `naming.registry.02.concurrent-originals` |
| 27 | `naming.registry.02.candidate-retry`, `naming.registry.02.concurrent-originals`, `naming.registry.02.allocation-failure` |
| 28 | `naming.registry.02.retired-reservation` |
| 29 | `naming.ui.02.portable-movement` |
| 30 | `naming.ui.02.portable-movement` |
| 31 | `naming.registry.03.authority-separation`, `naming.ui.02.portable-movement`, `naming.attribution.01.simulator-pre-admission` |
| 32 | `naming.ui.01.fixed-journey`, `naming.ui.01.portable-journey`, `naming.ui.02.portable-movement`, `naming.ui.02.fixed-gate-change` |
| 33 | `naming.registry.02.concurrent-originals`, `naming.registry.02.allocation-failure`, `naming.registry.04.lost-mutations`, `naming.ui.01.setup-errors`, `naming.ui.03.save-recovery` |
| 34 | `naming.registry.04.reset-restart`, `naming.ui.02.browser-lifecycle` |
| 35 | `naming.registry.04.reset-restart`, `naming.registry.04.visitor-lifecycle`, `naming.ui.02.browser-lifecycle`, `naming.attribution.03.run-fence` |
| 36 | `naming.registry.04.reset-restart`, `naming.ui.02.browser-lifecycle` |
| 37 | `naming.registry.03.explicit-client-association`, `naming.registry.04.visitor-lifecycle`, `naming.ui.02.browser-lifecycle` |
| 38 | `naming.registry.03.explicit-client-association`, `naming.registry.04.reset-restart`, `naming.registry.04.visitor-lifecycle`, `naming.ui.02.browser-lifecycle` |
| 39 | `naming.ui.02.shared-tabs`, `naming.attribution.01.shared-cookie-order`, `naming.attribution.03.reader-exclusivity` |
| 40 | `naming.registry.03.explicit-client-association`, `naming.ui.02.shared-tabs` |
| 41 | `naming.registry.04.visitor-lifecycle`, `naming.ui.01.unregistered-journey`, `naming.attribution.01.first-bootstrap`, `naming.attribution.03.legacy-current` |
| 42 | `naming.registry.03.tenant-isolation`, `naming.registry.04.visitor-lifecycle`, `naming.ui.04.role-surfaces` |
| 43 | `naming.registry.03.roles`, `naming.registry.03.authority-separation`, `naming.ui.04.role-surfaces`, `naming.attribution.01.connected-pre-admission` |
| 44 | `naming.registry.03.roles`, `naming.ui.04.role-surfaces` |
| 45 | `naming.registry.03.roles`, `naming.registry.03.tenant-isolation`, `naming.registry.03.explicit-client-association`, `naming.ui.04.role-surfaces`, `naming.attribution.04.secret-scope` |
| 46 | `naming.ui.01.portable-journey`, `naming.ui.03.reassignment-label`, `naming.ui.03.save-recovery`, `naming.attribution.01.scanner-and-label` |
| 47 | `naming.registry.04.lost-mutations`, `naming.registry.04.revision-conflict`, `naming.ui.03.reassignment-label`, `naming.ui.03.draft-refresh` |
| 48 | `naming.ui.03.draft-refresh`, `naming.ui.03.save-recovery` |
| 49 | `naming.registry.04.reset-restart`, `naming.ui.03.reassignment-label`, `naming.attribution.01.simulator-pre-admission`, `naming.attribution.01.named-omission`, `naming.attribution.01.local-field-admission`, `naming.attribution.02.simulator-original`, `naming.attribution.03.retained-upgrade`, `naming.attribution.03.legacy-current` |
| 50 | `naming.registry.03.authority-separation`, `naming.ui.03.reassignment-label`, `naming.ui.04.role-surfaces`, `naming.attribution.01.simulator-pre-admission`, `naming.attribution.01.named-omission`, `naming.attribution.01.scanner-and-label`, `naming.attribution.01.first-bootstrap`, `naming.attribution.01.local-field-admission` |
| 51 | `naming.ui.02.fixed-gate-change`, `naming.attribution.01.scanner-and-label`, `naming.attribution.01.first-bootstrap`, `naming.attribution.03.scanner-lifecycle`, `naming.attribution.03.reader-exclusivity` |
| 52 | `naming.ui.02.shared-tabs`, `naming.attribution.01.shared-cookie-order`, `naming.attribution.01.scanner-and-label`, `naming.attribution.03.reader-exclusivity` |
| 53 | `naming.attribution.01.simulator-pre-admission`, `naming.attribution.01.connected-pre-admission`, `naming.attribution.01.named-omission`, `naming.attribution.01.shared-cookie-order`, `naming.attribution.01.scanner-and-label`, `naming.attribution.01.first-bootstrap`, `naming.attribution.01.local-field-admission` |
| 54 | `naming.attribution.02.simulator-original`, `naming.attribution.02.provider-groups`, `naming.attribution.02.recovery-access`, `naming.attribution.02.retirement-original`, `naming.attribution.02.local-field-original` |
| 55 | `naming.attribution.02.simulator-original`, `naming.attribution.03.run-fence` |
| 56 | `naming.attribution.01.connected-pre-admission`, `naming.attribution.02.provider-groups`, `naming.attribution.04.provider-separation` |
| 57 | `naming.attribution.02.recovery-access`, `naming.attribution.02.retirement-original`, `naming.attribution.02.local-field-original`, `naming.attribution.04.secret-scope` |
| 58 | `naming.ui.02.browser-lifecycle`, `naming.attribution.01.scanner-and-label`, `naming.attribution.03.scanner-lifecycle`, `naming.attribution.03.run-fence` |
| 59 | `naming.attribution.03.scanner-lifecycle`, `naming.attribution.03.reader-exclusivity`, `naming.attribution.03.run-fence` |
| 60 | `naming.ui.03.reassignment-label`, `naming.attribution.02.simulator-original`, `naming.attribution.02.provider-groups`, `naming.attribution.02.local-field-original`, `naming.attribution.04.history-export` |
| 61 | `naming.registry.02.retired-reservation`, `naming.registry.03.authority-separation`, `naming.registry.04.lost-mutations`, `naming.attribution.01.local-field-admission`, `naming.attribution.02.simulator-original`, `naming.attribution.02.retirement-original`, `naming.attribution.02.local-field-original` |
| 62 | `naming.attribution.03.retained-upgrade`, `naming.attribution.03.legacy-current`, `naming.attribution.04.history-export` |
| 63 | `naming.attribution.01.named-omission`, `naming.attribution.01.first-bootstrap`, `naming.attribution.01.local-field-admission`, `naming.attribution.02.local-field-original`, `naming.attribution.03.retained-upgrade`, `naming.attribution.03.legacy-current` |
| 64 | `naming.attribution.02.local-field-original`, `naming.attribution.04.history-export`, `naming.attribution.04.secret-scope`, `naming.attribution.04.provider-separation` |
| 65 | `naming.attribution.04.secret-scope` |
| 66 | `naming.registry.02.allocation-failure`, `naming.registry.04.lost-mutations`, `naming.ui.01.portable-journey`, `naming.ui.01.setup-errors`, `naming.ui.03.draft-refresh`, `naming.ui.03.save-recovery`, `naming.ui.04.failure-surface` |
| 67 | `naming.ui.04.keyboard-mobile`, `naming.ui.04.failure-surface` |
| 68 | `naming.registry.01.accepted-format`, `naming.registry.02.suffix-format`, `naming.ui.01.fixed-journey` |
| 69 | `naming.registry.01.raw-labels`, `naming.attribution.04.provider-separation` |
| 70 | `naming.ui.01.unregistered-journey`, `naming.attribution.01.local-field-admission`, `naming.attribution.02.local-field-original`, `naming.attribution.03.scanner-lifecycle`, `naming.attribution.03.reader-exclusivity` |
