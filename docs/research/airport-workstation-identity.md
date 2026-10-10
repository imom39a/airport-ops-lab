# Airport workstation identity and mobile operating context

Date: 2026-10-05. Status: research and design proposal.
Public sources accessed on 2026-10-05. This note does not approve a live airline
integration, assert certification, or change application behavior.

The user locked the fixed and NOMAD 14-character formats on 2026-10-05 and
invoked to-spec. The [naming specification](../specifications/workstation-and-mobile-naming.md)
owns the selected feature scope, and the
[accepted naming decision](../adr/0010-fixed-width-client-names.md) records the
formats. This research note retains the evidence and earlier design reasoning.

Recommendation: retain operating context for web and mobile. Make physical
workstation enrollment optional. Separate service positions, managed endpoints,
and flight/reader bindings. Give positions readable names and all records
opaque IDs. The product proposal and staged plan follow the evidence below.

## Primary evidence

The sources establish that common use remains an active airport requirement.
They also establish that mobile and cloud applications can use shared airport
equipment. They do not establish that our product needs a permanent computer
identity tied to one gate. That last distinction is a product inference.

| Primary source | What it establishes | Limit |
| --- | --- | --- |
| [IATA Common Use Standards](https://www.iata.org/en/programs/passenger/common-use/) | CUPPS lets airlines and service providers share check-in and gate podium positions. CUSS covers passenger self-service. CUPPS supports mobile devices, Wi-Fi, remote peripherals, and cloud or virtualized deployments. | A public overview, not the full interface or naming specification. |
| [IATA CUPPS procurement guidance, January 2026](https://www.iata.org/contentassets/1dccc9ed041b4f3bbdcf8ee8682e75c4/cupps-rfp-guidance.pdf) | CUPPS includes shared positions on and off airport property. Compliance involves platform testing, supported equipment, maintenance, and administration. The RP was jointly published by IATA and ACI. | Procurement guidance does not supply the complete development contract. |
| [Heathrow final 2026 Conditions of Use, section 13.2, printed page 22](https://www.heathrow.com/content/dam/heathrow/web/common/documents/company/doing-business-with-heathrow/flights-condition-of-use/conditions-of-use-documents/2026/Heathrow-Airport-Limited-Conditions-of-Use-2026.pdf) | Where CUPPS operates, airport users must use it unless Heathrow agrees otherwise in writing. It operates under a supplier contract. | A current requirement at one airport, not a universal airline requirement. Issued 2025-10-30; effective 2026-01-01. |
| [Collins Heathrow contract renewal, 2025-04-09](https://www.rtx.com/news/news-center/2025/04/09/heathrow-aoc-and-rtxs-collins-aerospace-ink-contract-extension-to-provide-stream) | Collins reports a six-year cMUSE renewal, more than 1,500 Heathrow workstations, and dynamic allocation of check-in desks and boarding gates. Its platform supports cloud, local, and hybrid deployment. | Supplier-reported deployment evidence. Future trials mentioned in the release are plans. |
| [SITA FlexBox](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-flex/sita-flex-as-a-service/sita-flexbox/) | APIs separate applications from devices. Multiple airline mobile applications can connect to shared equipment. Windows, Android, and iOS clients can use printers inside or outside an airport. | A vendor capability description. It does not disclose the production API or every access rule. |
| [Amadeus ACUS Mobile](https://amadeus.com/en/airports/products/acus-mobile) | Amadeus offers portable common-use passenger servicing for check-in, bag drop, ticketing, payments, and boarding across locations. It combines cloud applications with portable equipment. | Product description, not a guarantee about an individual customer integration. |
| [LAWA guide specifications, April 2017, section 27 42 20](https://www.lawa.org/sites/lawa/files/documents/2017-Division-27-20180109.pdf) | The airport's design guidance coordinates common-use equipment names, asset tracking, gate workstations, readers, printer configuration, and airline-specific commissioning. | Historical airport requirements. They are not verified as the current LAWA contract. |

These examples establish continued use. They do not measure what proportion of
all airlines or airports use common-use workstations. This research found no
primary dataset that justifies the claim that “most airlines” use them.

## Terms with different responsibilities

| Term | Meaning supported by the source | Product implication, proposed |
| --- | --- | --- |
| CUTE | Common Use Terminal Equipment. SITA describes its historical role as sharing agent check-in terminals across airlines. [SITA common-use history, 2023](https://www.sita.aero/stories/sita-stories/the-future-of-common-use-interview-with-david-kershaw/) | Keep compatibility with customer equipment where needed. Do not inherit every old application packaging choice. |
| CUPPS | Common Use Passenger Processing Systems. Agent-facing shared passenger-processing positions. [IATA overview](https://www.iata.org/en/programs/passenger/common-use/) | Treat platform compatibility as an integration concern. A normal web app is not automatically a CUPPS application. |
| CUSS | Common Use Self Service. Shared passenger-facing self-service equipment. [IATA overview](https://www.iata.org/en/programs/passenger/common-use/) | Our employee mobile/web UI does not become a CUSS application merely because it is browser-based. |
| CUWS | Common Use Web Services. Standardized data exchange for bag drop and passenger conformance services. [IATA overview](https://www.iata.org/en/programs/passenger/common-use/) | “Web services” does not mean a replacement for all device, DCS, or employee-session contracts. |
| ITPS | IATA Technical Peripheral Specifications. Covers DCS/device exchanges for printers, boarding readers, e-gates, bag drop, and scales in common or airline-dedicated use. [IATA ITPS brief, February 2026](https://www.iata.org/contentassets/1dccc9ed041b4f3bbdcf8ee8682e75c4/itps-brief---feb-2026.pdf) | Shared and dedicated installations both need explicit equipment integration. |

CUSS 2 is separate evidence that common use can modernize. IATA's public
technical overview describes JSON, REST, WebSockets, a web application model,
asynchronous hardware interaction, and handheld support. It also describes
application/platform certification and platform-controlled component access.
Its planned toolkit additions are not proof that every vendor has delivered
them. [IATA CUSS 2 technical overview, slides 5–9](https://www.iata.org/contentassets/1dccc9ed041b4f3bbdcf8ee8682e75c4/cuss-2-technical-overview.pdf).

## What workstation identity solves

The airport guidance and platform descriptions support several operational
needs: identify a service position, route requests to the intended equipment,
apply the right airline configuration, observe faults, and record resource
usage. LAWA connects the position with equipment and commissioning. Collins
connects common use with shared resources and dynamic allocation. These are
source-supported purposes, not a universal schema.
[LAWA section 27 42 20, printed pages 4 and 12–13](https://www.lawa.org/sites/lawa/files/documents/2017-Division-27-20180109.pdf),
[Collins Heathrow deployment](https://www.rtx.com/news/news-center/2025/04/09/heathrow-aoc-and-rtxs-collins-aerospace-ink-contract-extension-to-provide-stream).

The engineering inference is to retain those responsibilities while separating
the employee, client endpoint, physical position, attached equipment, and
currently serviced flight. One tablet can move. One podium can serve different
airlines and flights. Multiple clients can work the same flight. A flight's
assigned gate and an employee's current position are separate facts.

The evidence supports a shared-infrastructure model. It does not support
requiring every lobby or mobile user to register a fixed gate workstation.
SITA's explicit application/device separation is the clearest example of the
same operational needs surviving beyond a fixed PC.
[SITA FlexBox](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-flex/sita-flex-as-a-service/sita-flexbox/).

## Supplied source-capture claims

The knowledge-transfer capture describes a workstation that houses application
packages and attached devices. Its launcher looks up workstation and
environment configuration. Later pages distinguish workstation, logged-in
employee, reader, flight, and passenger audits. A scan request includes a gate
reader name. These are claims about the captured reference application. They
are not confirmed integration requirements for our product.
[KT page 17](../../context/source-captures/knowledge-transfer-2026-10-04/pages/017.txt),
[page 78](../../context/source-captures/knowledge-transfer-2026-10-04/pages/078.txt),
[page 79](../../context/source-captures/knowledge-transfer-2026-10-04/pages/079.txt).

Original screenshots 139 and 141 were inspected. Screenshot 139 shows the
separate audit categories. Screenshot 141 shows a local reader interface status
window with connection and reader counts. It illustrates a local bridge. It
does not establish a universal workstation-name format or a permanent
workstation-to-gate assignment. Screenshots remain unchanged and local.
[Capture layout](../../context/source-captures/knowledge-transfer-2026-10-04/START-HERE.txt),
[screenshot positions](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/positions.json).

## Evidence boundaries and integration questions

The paid CUPPS technical specification and full CUSS toolkit were not obtained.
IATA offers them separately. This research cannot establish their current
workstation-name grammar, field lengths, device leases, certification details,
or exact platform login protocol from the public summaries.
[IATA standards publications](https://www.iata.org/en/publications/manuals/common-use-standards-manuals/),
[IATA CUPPS publication](https://www.iata.org/en/publications/manuals/iata-common-use-passenger-processing-systems-cupps/).
SITA's public developer overview requires an account and access request before
Flex access. [SITA developer access](https://www.developer.aero/api-catalog/flex-overview).

Before a real installation, confirm these facts with the airport, airline, and
selected common-use provider:

- Required platform workstation, host-terminal, position, and peripheral IDs.
  Confirm their namespaces, exact formats, ownership, and lifecycle.
- Trusted sources for location and device association. Confirm whether mobile
  reassignment needs a platform pairing flow or other authorization.
- Supported client launch, authentication, application certification, device
  access, exclusive-use rules, health checks, and disconnect recovery.
- Whether the DCS requires an external terminal identity for an operation.
  Confirm how that identity survives retries and unresolved outcomes.
- Airport-specific obligations, carrier configuration, and acceptance tests.
  A product label or UUID cannot replace those externally assigned identifiers.

Any naming scheme proposed below is our display convention. It must not be
advertised as an IATA naming standard. External identifiers should remain exact,
scoped adapter mappings. Provider and airport acceptance remain separate from
the product's internal domain design.

## Terminal and gate naming checks

The user selected a compact default such as `JFKT04B12P01`, with no spaces or
punctuation and positions `P01`, `P02`, and onward. The user then requested a
constant length and clarified that mobile devices move across stations and
gates. The revised proposal below uses 14-character codes. It does not change
application code.

IATA assigns three-letter location codes to airports, cities, and other travel
locations. Our station field must resolve an airport record, rather than accept
any three-letter city code as an airport.
[IATA location codes](https://www.iata.org/en/iata-repository/pressroom/fact-sheets/fact-sheet-iata-location-codes/).

Terminal standards also exist. SSIM includes terminal indicators and assignment
principles. Its full current manual was not obtained in this research.
[IATA SSIM](https://www.iata.org/en/publications/manuals/standard-schedules-information/).
The public AIDX guide keeps terminal and gate in separate fields, references
SSIM for terminal information, and records nonempty alphanumeric terminal
validation. It does not define our concatenated workstation name.
[AIDX guide v22.1, printed pages 55, 65, and 76](https://www.iata.org/contentassets/cfe998bcf9214859afda9c8bf4ff75c3/aidx-xml-imp-guide-v22.1.pdf).

The official downloadable AIDX **2021.3** schema gives `AircraftTerminal` and
`PublicTerminal` a `TerminalIdentifierType` pattern of `[0-9A-Z]{1,2}`.
`PassengerGate` extends `StringLength0to5`, with no letter-prefix pattern.
Those are the inspected release's interchange constraints. They are not a
universal current limit for all airport labels or our internal display names.
The download page uses both a version label and wording about the most current
schema; this note pins the actual downloaded release instead.
[Official AIDX schema ZIP](https://www.iata.org/contentassets/cfe998bcf9214859afda9c8bf4ff75c3/21.3-version-xml--api-standards---aidx.zip),
[IATA AIDX download page](https://www.iata.org/en/publications/info-data-exchange).

Airport examples confirm that a gate need not have one leading letter. Mesa
Gateway lists gates `1`, `1A`, and `10`. Hong Kong lists gates `511` and `520`.
Paris Aéroport's map identifies alphanumeric terminals such as `2A` and `2E`.
[Mesa Gateway terminal map](https://www.gatewayairport.com/terminal-map/?level=campus),
[Hong Kong facilities](https://www.hongkongairport.com/en/passenger-guide/airport-facilities-services/toilet),
[Paris terminal map](https://www.parisaeroport.fr/docs/default-source/passager-fichiers/plans/terminal_2a-2c.pdf?sfvrsn=67ddf1bd_4).
The Paris map is historical; it supplies naming evidence, not current gate inventory.

`AB01` and `A334` fit the inspected AIDX gate field structurally. They are
supported synthetic examples for our naming proposal, not verified deployed
gate assignments. Preserve complete gate labels, including multiple letters,
three-digit numbers, trailing letters, and leading zeroes. Apply a provider's
actual schema constraints in its adapter.

## Product recommendation

Status: proposed design. The user requested research and a plan. This note does
not approve a new implementation or replace accepted specifications.

Keep an **operating context** for every employee client. Make a named physical
workstation optional. Add fixed **service positions** and managed **endpoints**
when a deployment needs them. This supports gate PCs, common-use positions,
tablets, roaming agents, and remote servicing through the same command API.

The research supports this separation. It does not prove that every airline
uses a workstation ID or that all providers accept a browser-only integration.
The naming scheme below is our proposal, not an IATA naming standard.

### What the repository already means by workstation

The current `Workstation` model contains an ID, Lobby/Gate mode, station, and
virtual device IDs. It has no permanent gate, airport terminal, or asset name.
The service creates a UUID and stores actor ownership when registering it.
The client caches registrations by run, mode, and station in memory.
[Contract](../../packages/contracts/src/index.ts),
[registration route](../../apps/service/src/service.ts),
[client registration](../../legacy/workstation/src/api.ts).

That ID describes an operating registration, not an airport computer asset.
Document that meaning now. Keep the v1 `workstationId` field and its existing
ownership, readiness, receipts, and audit semantics. A future version can expose
`operatingContextId` through an explicit migration. Never reinterpret retained
IDs as physical devices or rewrite historical receipts.

The lab currently creates an actor with its browser authentication session. It
is not a durable airline employee directory. Connected party operations already
pin actor, workspace, source connection, and original request interpretation,
but their public request schema does not carry the simulator's workstation ID.
A future context implementation must cover both command paths and use the
customer's authenticated employee identity when connected.
[Lab session creation](../../apps/service/src/service.ts),
[connected operation contracts](../../packages/contracts/src/customer-schema.ts),
[connected original-request scope](../../apps/service/src/integrations/party-operations.ts).

The accepted scanner design already needs a specific desk/reader destination,
explicit flight binding, readiness, arming, and original-attempt recovery.
[Reader pairing decision](../adr/0007-scoped-online-gate-reader-pairing.md),
[durable admission decision](../adr/0009-durable-scan-admission-and-recovery.md),
[scanner specification](../specifications/boarding-pass-scanner-requirements.md).
These are approved requirements for the scanner work. This new proposal must
preserve them.

### Names and responsibilities

| Concept | Purpose | Required? |
| --- | --- | --- |
| Actor | The authenticated employee or authorized software actor. Owns the action and its grants. | Always for an operational action. |
| Operating context | The active client registration: actor, tenant, workspace, station, mode, and relevant run/source scope. Links to a position and endpoint when available. | Always for employee operational work. |
| Location | The airport area being serviced, such as Gate B12 or Check-in Zone A. | As required by the task. Never guess physical presence from it. |
| Service position | A fixed work position inside that location, such as Podium 01 or Counter 042. | Optional for roaming or remote work. |
| Endpoint | A managed PC, tablet, or deployed client profile with a stable identity. Separate from readers and printers. | Optional until provisioning, hardware integration, or deployment policy requires it. |
| Peripheral binding | The selected reader/printer and its validated route. A reader also binds to a dated leg and gate. | Required only for the operation that uses it. |

Use **Operating context** in the domain. Use **Work location** in employee setup.
Keep workspace mode (`demo`, `training`, `connected`) separate from work mode
(`lobby`, `gate`). Boarding in the example labels is the active task/view;
it does not add a new value to the existing workstation-mode enum.
Keep **Workstation** as a familiar display term for a fixed PC. Show **Mobile**
for a roaming client. Avoid `Terminal` as a hardware entity because an airport
terminal is a location. Avoid `Session` for this context because the repository
already uses it for authentication. The current `Device` model represents
readers and printers; an endpoint must not silently change its meaning.
[Current device and workstation contracts](../../packages/contracts/src/index.ts).

Do not require one active flight for the entire Lobby context. A counter can
serve passengers for several departures. A flight becomes specific through
the targeted passenger leg or an armed Gate reader binding. Hardware identity
must not become one global flight selection shared by every tab.

### Proposed naming scheme

Use `stationAlias3 + terminalAlias3 + locationAlias5 + Pdd` for a fixed
service position and its workstation's default display name. This produces
`JFKT04B12XXP01`, exactly 14 characters. The full code contains only uppercase
ASCII letters and digits. It has no separators. This replaces the earlier
variable-width name `JFKT04B12P01` in the proposal.

| Part | Rule | Example |
| --- | --- | --- |
| Station | Exactly three letters; resolve the assigned IATA airport code. | `JFK` |
| Terminal alias | Exactly three characters: `T` plus two configured letters/digits. Keep the official terminal code separately. | `T04`, `T2E`, `T0A` |
| Location alias | Exactly five letters/digits. Register the gate or counter alias; preserve its original label separately. | `B12XX`, `AB01X`, `A334X`, `511XX`, `C0042` |
| Position | Exactly `P` plus two decimal digits, with ordinals 01 through 99. | `P01`, `P02`, `P99` |

For short alphanumeric gate labels, right-padding with `X` proposes a readable
candidate: `B12` becomes `B12XX`. Padding alone is not an identity scheme.
Labels `B12`, `B12X`, and `B12XX` would all produce that same candidate.
Left-padding with zero has the same problem for `B12`, `0B12`, and `00B12`.
No supposedly uncommon filler can solve this when it is also permitted in
source labels.

Reserve each final five-character location alias in the airport/terminal
registry. On collision, assign a different explicit alias. Include location
kind, zone, and gate/counter identity in that mapping. Gate and Lobby candidates
share uniqueness checks so their full codes cannot collide. Never infer an
airport gate by stripping trailing `X` or leading zeroes from a code.

Long, punctuated, or conflicting labels receive a registered alias. Do not
truncate them or change the code width. Retaining `P01` means a declared limit
of 99 positions per location. Reject a 100th ordinal instead of emitting
`P100`, wrapping, or widening the field. A greater capacity requires a separate
explicit format decision before provisioning, not an automatic width change.

These examples use synthetic position assignments. They do not claim actual
airport equipment or gate inventory.

| Record | Example code | Employee label |
| --- | --- | --- |
| Gate service position and fixed workstation default | `JFKT04B12XXP01` | `JFKT04B12XXP01` |
| Multi-letter gate support case | `JFKT04AB01XP01` | `JFKT04AB01XP01` |
| Three-digit gate support case | `JFKT04A334XP02` | `JFKT04A334XP02` |
| Alphanumeric terminal support case | `CDGT2EK21XXP01` | `CDGT2EK21XXP01` |
| Lobby counter, registered location alias | `JFKT04C0042P01` | `JFKT04C0042P01` |
| Endpoint inventory alias | `DEV00000000042` | `DEV00000000042` |
| Registered mobile endpoint alias | `NOMAD7K3M9X2Q4` | `NOMAD7K3M9X2Q4` |
| Unregistered browser profile fallback | `WEB00000000001` | `WEB00000000001` |
| Operating context | Opaque service-issued UUID | Gate B12 · Podium 01 · Boarding |

The user requested a name such as `NOMAD` and a compact encoding instead of a
decimal-only mobile number. Use `NOMAD` plus a nine-character Crockford Base32
suffix. The five-character prefix and nine-character suffix total exactly 14
characters: `NOMAD7K3M9X2Q4`. Keep the domain type as mobile endpoint; `NOMAD`
is its naming prefix.

The suffix alphabet is `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. It encodes five bits
per symbol and omits `I`, `L`, `O`, and `U`. Apply that alphabet only to the
suffix; the literal prefix `NOMAD` intentionally contains `O`. Use uppercase
output, no separators, and no extra check symbol so the length remains fixed.
[Crockford Base32 definition](https://www.crockford.com/base32.html).
Nine suffix symbols provide 45 bits, or 35,184,372,088,832 possible suffixes.
That capacity does not establish uniqueness without a registry check.

Generate the suffix once at enrollment using server-side cryptographic
randomness. Reserve the complete alias through an atomic tenant-scoped unique
constraint and retry a conflicting allocation. Keep retired aliases reserved.
Encoding the small counter `7` as hexadecimal or Base32 would still need
leading zeroes to occupy nine symbols; random allocation gives the requested
mixed letter-and-number appearance without exposing sequential numbering.

The mobile name contains no airport, terminal, gate, employee, airline, or
current assignment. `NOMAD7K3M9X2Q4` remains the same at JFK Gate B12, LAX Lobby,
or a temporary off-airport desk. Store its current work assignment separately.
Show the name and assignment together without modifying the name. Movement,
refresh, run reset, or a friendly-label edit cannot regenerate the asset code.

Allocate registered endpoint codes through the tenant's inventory registry and
retain an opaque endpoint ID. Enforce tenant-scoped full-code uniqueness and
never reuse a retired asset's alias. Reject exhausted ranges rather than
increasing length. `DEV` plus 11 digits provides the same width for general
inventory, and `WEB` plus 11 digits provides a client-profile fallback.
The name is a public display/lookup alias, not an authentication credential.

A browser profile is not a physical mobile asset. A profile name can persist
locally across refresh and run reset, but cookies or storage do not prove which
tablet owns it. A managed tablet receives its asset association through
authenticated enrollment. Switching browsers or signing in as another employee
does not silently replace the physical asset or allocate a new mobile identity.

The terminal aliases are local display mappings. Examples are terminal `4` to
`T04`, `2E` to `T2E`, and `A` to `T0A`. These are proposed assignments, not a
universal padding rule. Named or longer terminals need a unique configured
three-character alias. Never truncate to create one. If `4` and `04` identify
different terminals in an installation, they must receive different aliases.

Preserve raw external identifiers and structured station, terminal, location
kind, gate/counter, and position references. Generate the name from registered
aliases; never reconstruct identity or authority by parsing the name. Do not
silently remove punctuation, merge case-distinct source identifiers, discard
leading zeroes, or overwrite raw gate labels with padded names. Resolve collisions through explicit aliases
and validate the complete rendered code's uniqueness in the scoped registry.
This also catches a Lobby code that could otherwise match a Gate code.

Missing terminal or gate data must not fabricate a location. A known airport
without terminal subdivisions can have an explicit configured terminal alias.
Unknown location metadata uses the endpoint fallback name until assigned.
Mobile clients without fixed positions keep their stable endpoint name; they
do not invent `P01` or adopt a flight's gate as a permanent asset identity.

Keep raw gate labels at their actual length. The current demo input accepts at
most 12 gate characters; that is an implementation bound, not a global standard.
The fixed five-character display alias does not tighten the raw field to five
characters. A real provider adapter enforces its pinned protocol limits and
preserves its own exact IDs.
[Current training-flight input](../../packages/contracts/src/platform.ts).

The database ID is immutable and opaque. The readable code is an alias.
The display label can change. Gate and counter labels are strings; support
leading zeroes, letters, and airport-specific forms. Enforce alias uniqueness
within the deployment's authorized airport registry. A tenant-local registry
is enough initially. Cross-tenant airport infrastructure needs explicit
operator ownership and allocations before it can be shared.

Endpoint inventory aliases identify assets or provisioned clients. They do not include
the assigned gate, employee, flight, airline, or production/test environment.
The fixed workstation's readable default can use its configured position code,
as selected by the user. That name is separate from its immutable endpoint ID.
Asset codes have no airport prefix. Changing an endpoint's station assignment
does not change its immutable ID or inventory alias. A fixed position-based
display name changes only through explicit reassignment; it does not follow a
flight's gate change automatically.
Do not reuse a retired endpoint identity for replacement hardware.

Display the current assignment beside the asset label:

- Fixed desk: `JFKT04B12XXP01 | Gate B12 | Boarding`.
- Roaming agent: `NOMAD7K3M9X2Q4 | JFK · Gate B12 | Boarding`.
- The same mobile endpoint after movement: `NOMAD7K3M9X2Q4 | LAX · Lobby | Lobby`.
- Lobby: `JFKT04C0042P01 | Check-in A · Counter 042 | Lobby`.

Show tenant/serving airline, airport, operating mode, and dated flight where
relevant in the existing context strip. A handler tenant may serve several
airlines. Its name does not identify the airline authority for a command.
[Provider and workspace scope decision](../adr/0004-tenant-scoped-operational-providers.md).

### Setup and movement

At a fixed desk, a provisioned endpoint or verified common-use launcher can
suggest its configured service position and peripherals. After employee login,
the service validates current access and establishes the operating context.
A bootstrap hint or a manually entered name does not grant authority. Managed
identity must come from an authenticated registration or trusted platform
integration. An ordinary browser cannot securely prove its machine identity
through a display label or browser storage.

On mobile, the employee selects an authorized airport and work location.
A fixed podium is optional. Register the tablet only when deployment policy
or peripheral access needs it. Do not require every phone or browser to invent
a workstation name.

Selecting a flight opens its data. Reader binding, readiness, and explicit
arming establish its scan destination. Do not redirect a reader merely because
another tab opens a different flight.

A gate change B12 to B18 changes the departure's gate. It does not move the
physical B12 podium. Pause affected new scans and invalidate relevant readiness.
A mobile agent deliberately selects B18, binds an authorized B18 reader, and
acknowledges readiness before arming. Fixed equipment at B12 cannot become B18
equipment through a label edit.

Scope each action to the actor's current grants and its applicable targets and
authority. Flight-bound actions include the serving airline, station, and dated
leg. Passenger or reservation edits retain their own record scope. Multi-provider
requests freeze attribution and destination for each item/provider group.
Include run/reset generation for synthetic work and existing source/installation
generations where relevant.
Location selection describes the serviced operation; it does not attest that
the employee physically stands there.

Preserve the admitted request's original context, payload, destination, and
operation identity. Audit records should retain original actor/context,
position/endpoint when present, binding revisions, resolved external aliases,
and readable label snapshots. Changing location, source, airline, endpoint, or display
name cannot retarget a pending request. Recover its original result under current
authorization. Context replacement and revocation fence fresh submissions.
Reader exclusivity must be enforced by the service across competing contexts.
Printers can use queued jobs unless the actual provider contract requires
exclusive ownership. Do not introduce leases for every device by default.

Keep the accepted online Gate boundary: no offline boarding queue. Refresh and
service restart require fresh scanner pairing/arming under the scanner decision.
Historical recovery remains available under original scope and current access.
[Scanner boundaries](../specifications/boarding-pass-scanner-requirements.md).

### Common-use integration boundary

Keep two interfaces distinct:

1. The existing operational provider adapter owns airline/DCS observations,
   commands, and reconciliation.
2. A deployment-specific peripheral/common-use adapter owns platform bootstrap,
   device discovery, reader delivery, printer routing, and external workstation
   aliases.

They can share a vendor package if useful. Their contracts still have different
responsibilities. Browser/mobile UI uses the existing authorized service API.
Where required, an airport gateway or approved local bridge provides hardware
access. Select it against the pilot platform; do not assume a browser can drive
every common-use peripheral directly.

Map raw external workstation IDs within their real namespace: common-use
installation, airport, provider, and environment as applicable. Keep DCS
terminal/agent identifiers separate if the host distinguishes them. Resolve
the appropriate aliases server-side and retain the resolved destination on
admitted work. An external ID is neither our actor ID nor our context UUID.

Require declared capabilities such as reader input, pass printing, and bag-tag
printing. Show unavailable capabilities clearly. Preserve the existing
distinction between document issuance, print submission, and confirmed physical
output. A provider outage cannot silently switch an operation to simulated
success. This follows the existing
[authority decision](../adr/0004-tenant-scoped-operational-providers.md).

This architecture is a proposal. Public product summaries do not establish
CUPPS application compliance, certified device support, a usable vendor API,
or approval to deploy our app at a particular airport. Those facts need the
actual airport/platform contract and supported integration path.

### Implementation plan

| Phase | Deliverable | Evidence required before completion |
| --- | --- | --- |
| 1. Clarify the existing context | Document v1 `workstationId` as an operating registration. Add fixed-width default codes, editable client labels, and optional work-location/position metadata. Keep the client profile/name across refresh and demo reset; operating registrations retain their own lifecycle. Plan attribution for both synthetic commands and connected requests. Preserve accepted command, reader, and recovery behavior. | Web and mobile layouts show the same authorized context. Default position, inventory, mobile, and fallback codes remain exactly 14 characters. Naming supports `AB01`, `A334`, numeric and suffix gates, alphanumeric terminals, registered alternatives for padding collisions and long labels, and rejection of position 100. A mobile code remains unchanged across airport/gate assignment changes. Profile names survive refresh/reset without preserving expired scanner pairing or claiming hardware enrollment. A renamed label preserves identities and historical outcomes. Two client contexts remain independent. The design specifies frozen connected-request attribution while preserving its v1 schema, multiple provider groups, and original retries. |
| 2. Introduce fixed positions when needed | Add a small scoped service-position registry and optional managed endpoint profile for a pilot airport. Provision defaults and peripheral routes. Keep roaming use free of a mandatory fixed position. | A tablet moves from Lobby to Gate without a new asset identity. Replacement hardware retains the position but receives a new endpoint ID. Gate change requires the correct new binding. Competing clients cannot take over a reader silently. |
| 3. Connect one real platform | Implement one declared common-use/peripheral adapter and required host aliases. Confirm platform access, deployment requirements, and permitted application path. | Independently verify actual device effects, actor/airline scope, routing, output acknowledgement, revocation, reconnect, and original-request recovery. Claim only the capabilities and compatibility proven. |
| 4. Expand from evidence | Add other airports/platforms through the same interfaces. Version contracts deliberately if exposing `operatingContextId`. | Retained v1 receipts still recover. Alias collisions across installations do not cross-route operations. New adapters preserve supported workflows without changing core business identities. |

Phase 1 needs no fleet-management system, deep location hierarchy, universal
airport SDK, or new infrastructure dependency. Start by extending the existing
registration and the context strip. A pilot's actual routing needs determine
the next tables and adapters.

Before implementation, translate the selected phase into a specification and
acceptance plan under the repository's
[execution workflow](../agents/execution-workflow.md). Cover refresh, tab
independence, gate change, operator handover, changed grants, source replacement,
lost replies, restart, and retained-history migration at the relevant public
boundaries. This research-only change does not claim those implementation
checks have run.

### Questions to resolve with a deployment partner

- Which airport/common-use platform and DCS will the first installation use?
- Does its supported application path require CUPPS compliance, an approved web
  application, a local bridge, or a vendor API?
- Which physical positions and peripheral routes are available to each serving
  airline or handler, and which operations require a managed endpoint?
- Which raw IDs, authentication handover, idle timeout, resource ownership, and
  acknowledgement semantics does the platform actually expose?

These questions gate a specific production integration. They do not prevent
the proposed context model or synthetic web/mobile design work.
