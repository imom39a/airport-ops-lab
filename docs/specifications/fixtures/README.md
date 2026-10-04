# Synthetic baseline fixtures

These are specification assets for implementation. They are not a running
backend or an external airline feed.

- [Starting operation](domestic-departure-v1.json): explicit linked records for
  three domestic flight legs, 132 adults, 66 PNRs, 132 usable coupons,
  68 boarding documents, and 60 accepted bags.
- [Demo policy](demo-domestic-v1.json): chosen rules for this lab, not a claim
  about any carrier's cutoffs, crew, bags, or closeout policy.
- [Scenario program](departure-program-v1.json): pause, speed, background
  activity, virtual ramp observations, and Normal/Core recovery/Empty lab presets.

Record IDs are fixture-local. Runtime storage scopes every ID by run. Replace
`{runId}` in virtual token templates during run creation. Do not use a locator,
fixture ID, or displayed token as authorization for a participant.

Source screenshots and captured passenger examples were not used to create
these records. Names come from a small curated synthetic name set. The two
interactive PNRs are LAB100 and LAB101. The fixture includes expected counts
for validation and starts with no boarded passengers or loaded bags.

Runtime Add Flight previews use `curated-lab-add-flight-v2`. A full preview ID
determines separate synthetic PNR, ticket, and bag display namespaces. Commit
rejects a collision without changing reviewed records. The initial fixture's
`curated-lab-seed-v1` version stays unchanged. Preview provenance records the
algorithm used for the added records.

Run creation derives one seat record per layout seat and flight leg, initializes
its revision to 1, and builds occupancy from the passenger-leg assignments.
Persist free-seat revisions too. Later assignments or releases increment the
affected seat revisions in the same transaction as the passenger leg. This
supports `targetSeatRevision` without treating a currently free seat as having
no concurrency history. Unique passenger-leg seat occupancy remains enforced.

SQLite storage schemas, migrations, and API types must be implemented from the
[baseline specification](../airline-operations-baseline.md). A fixture's
`fixture-delivered` document state describes its starting narrative; it does
not prove that a real device printed paper.
