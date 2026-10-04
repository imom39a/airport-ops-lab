# Flight operations data generators

Date: 2026-10-04. Status: research. This note supports the
[airline passenger operations experiment](airline-agent-use-cases.md). It does
not change the scope in [ADR 0044](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0044-preserve-kernel-and-examples.md).

## Finding

Tools exist for coherent synthetic streams, flight fixtures, and airport
simulation. No public tool reviewed here demonstrates a complete generator for
Example Airline's FPES/PIDS contracts and TPF transaction behavior. The exact schemas and
command interfaces have not been supplied. Compatibility remains unverified.

The experiment needs changes to flight, passenger, seat, ticket, and boarding
state. Aircraft positions and flight schedules alone cannot exercise a blocked
check-in or a passenger recovery transaction. This distinction follows from the
workflows proposed in the existing exploration note.

Our recommendation is to use **ShadowTraffic for scripted observation feeds**.
Use **a small simulator built with SimPy when staff and agent commands must
change the simulated operation**. Both approaches require airline rules and a
mapping to the actual feed contracts. These are engineering assessments, not
vendor claims of FPES/PIDS support.

## Main candidates

| Tool | Verified capability | Access | Assessment for this experiment |
| --- | --- | --- | --- |
| **ShadowTraffic** | State-machine transitions, retained state, cross-dataset lookups, deterministic seed, and Kafka output with MSK IAM support. | Commercial licenses; 30-day trial. | Best generic starting point for linked flight and passenger feeds. Define lifecycle and seat constraints. External command effects need an additional integration. |
| **SimPy** | Process-based discrete-event simulation, shared resources, virtual time, manual stepping, and real-time execution. | MIT; Python library. | Best foundation for a simulator that accepts commands and changes the same state that supplies events and snapshots. Airline rules and output adapters are custom work. |
| **Faker JS** | Airline, airport, aircraft, flight-number, record-locator, and seat-label generators. | MIT; JavaScript library. | Use for initial fields. It does not establish seat uniqueness, passenger lifecycle validity, or correlated operational streams. |
| **Confluent Datagen Connector** | Kafka Connect source with predefined or custom Avro Random Generator schemas and configurable keys. | Public source; connector installation required. | Useful for topic plumbing and load tests. A schema does not supply a passenger state model. |

ShadowTraffic documents [state machines](https://docs.shadowtraffic.io/functions/stateMachine/),
[lookups of generated records](https://docs.shadowtraffic.io/functions/lookup/),
[seeded generation](https://docs.shadowtraffic.io/overview/),
[Kafka and MSK authentication](https://docs.shadowtraffic.io/connections/kafka/),
and [license access](https://shadowtraffic.io/pricing.html). Linked identifiers
and scripted sequences help produce coherent feeds. They do not establish an
authoritative DCS or feedback from an external check-in request.

SimPy documents its [simulation model and license](https://simpy.readthedocs.io/en/stable/)
and [real-time execution](https://simpy.readthedocs.io/en/stable/topical_guides/real-time-simulations.html).
Faker documents its [airline field generators](https://fakerjs.dev/api/airline.html).
Confluent documents the [Datagen connector](https://docs.confluent.io/kafka-connectors/datagen/current/overview.html)
and publishes its [source and configuration examples](https://github.com/confluentinc/kafka-connect-datagen).
The fit assessments in the table describe the work still needed.

## Aviation standards and domain-specific leads

**IATA AIDX is the strongest public fixture source for flight operations.**
IATA publishes an implementation guide, XML schemas, and sample messages. Its
scope includes flight identification, operational times, disruption details,
resources, aircraft details, and passenger and baggage statistics. This supplies
message examples and validation material. It does not generate evolving
operations or reproduce individual passenger transactions.
[IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/),
[sample messages ZIP](https://www.iata.org/contentassets/cfe998bcf9214859afda9c8bf4ff75c3/aidx20sample20messages2.zip),
[implementation guide](https://www.iata.org/contentassets/cfe998bcf9214859afda9c8bf4ff75c3/aidx-xml-imp-guide-v22.1.pdf).

IATA's GOXML toolkit lists X570 check-in/load-control and XBIX baggage exchange
schemas. Access requires the latest digital Airport Handling Manual or Baggage
Reference Manual. The published editor concerns X565 aircraft data. The page
does not describe a general passenger event simulator.
[IATA GOXML toolkit](https://www.iata.org/en/publications/manuals/airport-handling-manual/goxml-toolkit/).

**AeroTwin is a public airport simulation reference.** Its TypeScript simulator
publishes seeded flight, turnaround, gate, baggage, and passenger-zone telemetry
over MQTT. It has late-arrival, storm, and baggage-belt scenarios. The project
uses Apache-2.0 and identifies itself as a portfolio demo.
[AeroTwin repository](https://github.com/helsingin/aerotwin),
[simulator documentation](https://github.com/helsingin/aerotwin/blob/main/docs/simulators.md).
The inspected passenger module generates aggregate zone occupancy and flow.
It does not supply individual passenger acceptance, tickets, or seat transactions.
The project explicitly calls its exchange format AIDX-like JSON and disclaims
AIDX XML compliance. Use it as a scenario reference, not a compatible feed.
[Passenger module](https://github.com/helsingin/aerotwin/blob/main/simulator/src/modules/passengers.ts),
[standards discussion](https://github.com/helsingin/aerotwin#digital-twin-model).

**EnvCommons/DCS is a small agent-environment reference.** Its README describes
five lookup tasks and a simulated passenger conversation. The source also
exposes check-in and seat-reassignment tools. These mutate session state and
apply basic seat checks.
[DCS README](https://github.com/EnvCommons/DCS),
[environment source](https://github.com/EnvCommons/DCS/blob/main/dcs.py),
[seat reassignment](https://github.com/EnvCommons/DCS/blob/main/tools/dcs/reassign_seat.py).
The source requires four JSON fixture files. They were absent from the public
repository tree inspected on this date. The README and source differ in task
scope. The README names ORLv1, whose terms were not verified. No FPES/PIDS or
streaming contract was established. Treat this as reference code, not a complete
ready-to-run simulator.

**DataMock is a secondary fixture lead.** The provider advertises seeded flight
records with schedules, gates, aircraft capacities, passenger manifests, and
seat assignments, with up to ten flights per call. The documented interface
returns generated records; it does not establish an evolving passenger event
stream. The public API hostname failed DNS resolution during this research.
Current endpoint access and output quality remain unverified.
[DataMock flight documentation](https://datamock.dev/api-explorer/flight).

## Vendor tools that cover adjacent needs

- **Amadeus Self-Service:** Free limited test data covers shopping, booking,
  seat maps, and flight status. Test flight status has no real-time updates.
  The FAQ says the Self-Service dataset excludes Example Airline. Enterprise access is
  request-based. These sources do not establish a public DCS event sandbox.
  [Test data](https://amadeus4dev.github.io/developer-guides/test-data/),
  [Amadeus FAQ](https://amadeus4dev.github.io/developer-guides/faq/).
- **SITA:** Public specifications cover flight information updates, gate
  devices, and DCS bag-drop integration. They are useful contract examples;
  they are not a verified synthetic operations engine. Access requires a request
  and approval. SITA explicitly says its boarding-pass API does not check a
  passenger into a DCS.
  [AIDX publish API](https://www.developer.aero/api-catalog/publish-flight-information-aidx-api),
  [DCS Connect](https://www.developer.aero/api-catalog/dcs-connect-api-bagdrop-hub),
  [access process](https://www.developer.aero/docs/requesting-api-access),
  [boarding-pass scope](https://www.developer.aero/api-catalog/boarding-pass-api-overview).
- **OpenTravel:** Publishes specifications, code lists, and developer resources.
  Use them to inspect travel data structures. The reviewed resource page does
  not supply a flight operations simulator.
  [OpenTravel resources](https://opentravel.org/resources/).
- **CAST Terminal:** Commercial Windows software generates passengers from
  flight schedules and models terminal processes, queues, and capacity.
  This can support a crowd or resource study. The public product page does not
  establish passenger transaction APIs or FPES/PIDS exports.
  [CAST Terminal](https://arc.de/cast-simulation-software/cast-terminal-simulation/).

## Proposed mock architecture

This is a proposed experiment design. It is not a description of Example Airline's rules.

Use one simulation state for flights, passengers, reservation groups, tickets,
acceptance, seats, and boarding. Keep passenger identity separate from the
booking reference. Keep ticket, acceptance, and boarding states separate. Every
accepted command changes that state. Generate events and snapshots from the
same change history. Two independent random feeds can otherwise disagree about
who is checked in, which seat is occupied, or how many passengers boarded.

Start with a fixed scenario and seed. Add traffic distributions after the
scenario has correct results. For the first employee-delegated experiment,
include a failed check-in after an itinerary change, a concurrent employee
update, a stale agent request, and a corrective request whose reply is lost.
The actual rejection and permitted remedy must come from Example Airline's contract.

Use these integration points from the architecture in the earlier exploration:

| Test purpose | Proposed insertion point | Required behavior |
| --- | --- | --- |
| Agent or workstation proof | Derived model-event topics plus Snapshot API | Match entity keys, field types, and snapshot boundaries. |
| Processor verification | Source-event topics | Exercise the real processors and their model output. |
| Recovery and transaction proof | Mock command service plus shared simulation state | Enforce the current state, record results, and support reconciliation. |
| Workstation delivery | Lightstreamer adapter | Publish valid keyed table changes and snapshots. |

Lightstreamer COMMAND maintains a table through `ADD`, `UPDATE`, and `DELETE`.
Updates can merge, and ordering across keys depends on configuration. Keep the
simulation's operation and event journal upstream; display updates are not a
complete transaction journal.
[Lightstreamer General Concepts](https://lightstreamer.com/docs/ls-server/latest/General%20Concepts.pdf).

The official [Node adapter library](https://github.com/Lightstreamer/Lightstreamer-lib-node-adapter)
and [Portfolio COMMAND adapter](https://github.com/Lightstreamer/Lightstreamer-example-Portfolio-adapter-java)
provide transport templates. They supply no airline rules.
[WireMock scenarios](https://wiremock.org/docs/stateful-behaviour/) and
[fault simulation](https://wiremock.org/docs/simulating-faults/) can support
HTTP command stubs, delays, and failures. They do not emulate the TPF protocol.

## Minimum inputs for compatibility

Before naming generated output FPES/PIDS-compatible, obtain:

1. Sanitized snapshots and representative event sequences for the chosen
   flight and passenger models, including field and enum definitions.
2. Actual entity keys, subscription settings, revision rules, event timestamps,
   and snapshot-to-stream handoff behavior.
3. One transaction contract: request, success, rejection, concurrency behavior,
   retry identity, and authoritative result lookup where supported.
4. Expected outcomes for each scenario, including any unresolved outcome.

Until those inputs are available, label outputs as synthetic experiment models.
Use Faker for initial fields, ShadowTraffic for scripted feed generation, and a
shared simulator state when commands must have observable operational effects.
