# Station board movement conventions

Date: 2026-10-06. Research scope: primary-source movement terminology.

## Source evidence

The [FAA OOOI definition](https://aspmhelp.faa.gov/index/OOOI_Data.html)
distinguishes gate out, wheels off, wheels on and gate in. A gate event and a
runway event are different observations. This supports separate meanings in
our station contract.

The [BTS 2026 reporting directive](https://www.bts.gov/explore-topics-and-geography/modes/aviation/number-40-technical-directive-reporting-time)
separately records actual gate departure, actual gate arrival and runway times.
Its delay measures compare actual gate times with the corresponding schedule.
It preserves unavailable values and requires time-zone-aware calculations.
These are U.S. reporting conventions, not a specification for every airline UI.

[EUROCONTROL's A-CDM specification overview](https://www.eurocontrol.int/publication/eurocontrol-specification-airport-collaborative-decision-making-cdm)
describes linked inbound and outbound flights and milestone-driven updates to
estimates. This supports coherent operational observations; it does not prove
an airline connector contract or require us to implement A-CDM in this slice.

## Product decisions under delegated judgment

Use gate departure and gate arrival for the board's scheduled, estimated and
actual movement columns. Keep takeoff and landing separately named. An adapter
must establish the meaning of its input fields before mapping them to gate
times. Preserve ambiguity as unavailable rather than mislabelling an event.

Use station-local scheduled dates for calendar boards. Use estimated gate times
for rolling upcoming windows, with an explicitly labelled scheduled fallback
when the estimate is unavailable. Rolling windows cross calendar boundaries.
Completed gate movements stay in calendar history and leave upcoming lists.

Show available facts from partial providers. Keep unavailable dates apart from
dated results. Source coverage and freshness qualify an empty list. No estimate,
missing actual or old observation establishes cancellation or completion.

These UI, clock and coverage policies are our design choices. The sources support
the movement distinctions; they do not prescribe these search-window behaviors.
