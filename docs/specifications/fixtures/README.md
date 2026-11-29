# Synthetic baseline fixtures

These are specification assets for implementation. They are not a running
backend or an external airline feed.

- [Starting operation](domestic-departure-v2.json): explicit linked records for
  three domestic flight legs, 132 adults, 66 PNRs, 132 usable coupons,
  68 boarding documents, and 60 accepted bags. New runs start from it.
- [Earlier starting operation](domestic-departure-v1.json): kept so that a
  retained run created from it stays recognizable. Its record IDs, flights,
  seats and counts equal v2. Only names and locators differ.
- [Demo policy](demo-domestic-v1.json): chosen rules for this lab, not a claim
  about any carrier's cutoffs, crew, bags, or closeout policy.
- [Scenario program](departure-program-v1.json): pause, speed, background
  activity, virtual ramp observations, and Normal/Core recovery/Empty lab presets.
  Its presets name `domestic-departure-v2`. The LTM acceptance plans bind this
  file's digest. `tests/system/format6-admission-repairs.test.ts` pins the new
  digest.

Record IDs are fixture-local. Runtime storage scopes every ID by run. Replace
`{runId}` in virtual token templates during run creation. Do not use a locator,
fixture ID, or displayed token as authorization for a participant.

Source screenshots and captured passenger examples were not used to create
these records. Names come from a curated synthetic name set. In v2 every
passenger has a distinct full name and every reservation has its own family
name, so a surname search returns one party. A v2 record locator has six
characters in a letter and digit pattern that never reads as a flight number.
"LAB" stays for flight numbers. The two interactive PNRs are D8RS5C and
F8SS6W. In v1 they were LAB100 and LAB101, and 48 names repeated on LAB102. The fixture includes expected counts
for validation and starts with no boarded passengers or loaded bags.

Runtime Add Flight previews use `curated-lab-add-flight-v2`. A full preview ID
determines separate synthetic PNR, ticket, and bag display namespaces. Commit
rejects a collision without changing reviewed records. The initial fixture's
generator version is `curated-lab-seed-v2`. A run created from v1 keeps
`curated-lab-seed-v1`. Preview provenance records the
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
