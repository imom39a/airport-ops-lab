# Versioned public contracts

Import TypeScript interfaces and runtime Zod schemas from `@airline/contracts`.
`parseCommand` rejects unknown fields, malformed identities, unrelated revision
preconditions, and invalid command payloads. Each command uses its relevant
revisions. `snapshotSchema`, `journalEventSchema`, and `receiptSchema` validate
public transport values, entity shape, positive revisions, and run identity.

A snapshot contains `schemaVersion: 1`, `runId`, `cursor`, `clock`, `state`, and
`run`. Its operational state retains the enumerated fixture seed. Operational records retain the fixture array names. Seat records persist
free-seat revisions. Readiness belongs to a flight and workstation. Boarding
document revision identifies the current virtual credential; output jobs carry
their own revisions and retain document/tag identity across reprints.

Each journal transaction contains typed full `changes.updates` and explicit
`changes.tombstones`. Apply all changes before advancing the applied sequence.
Receipt changes may be merged without advancing the stream cursor. Secrets,
memberships, invitation tokens, and private receipt inputs are not state fields.
