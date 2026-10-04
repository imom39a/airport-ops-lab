# Airline employee workstation UI references

Date: 2026-10-04. Status: research and design guidance.

Use a compact employee workspace for Lobby and Gate. Keep the passenger,
reservation, dated flight, and workstation context visible while the employee
acts. Make routine processing quick. Give exceptions a clear reason and a
direct recovery action. This recommendation combines the local workflow
capture with official departure-control references. It does not reproduce a
vendor interface.

The user selected faithful workflows with a fresh neutral UI. The
[baseline specification](../specifications/airline-operations-baseline.md)
records that requirement and the first domestic departure scope. The layout,
spacing, colors, and interaction details below are design proposals.

## Evidence and visual inspection

I read the relevant knowledge-transfer sections before making these proposals:
[retrieval and PNR context, pages 43–46](../../context/source-captures/knowledge-transfer-2026-10-04/pages/045.txt),
[bag servicing, pages 52–56](../../context/source-captures/knowledge-transfer-2026-10-04/pages/053.txt),
[Gate, pages 70–76](../../context/source-captures/knowledge-transfer-2026-10-04/pages/071.txt),
and [boarding audits, pages 78–80](../../context/source-captures/knowledge-transfer-2026-10-04/pages/078.txt).
The source describes a 2024 application. The capture date does not establish
that its screens or rules are current.

The following are direct observations of the unchanged local screenshots.
They establish workflow structure, not approved styling or airline policy.

| Local evidence | Observed structure | Useful lesson |
| --- | --- | --- |
| [079](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/079.jpg), [081](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/081.jpg) | Search categories share a dialog. A PNR view retains record locator, route, date, flight, cutoff, and traveller selection above service tabs. | Search should resolve to explicit record context. Traveller selection should survive service navigation. |
| [082](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/082.jpg), [083](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/083.jpg) | Travel-document alerts attach to named travellers. Overview shows itinerary segments and history navigation. | Put blocking reasons beside the affected person or segment. Keep operational history close to the record. |
| [097](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/097.jpg), [103](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/103.jpg) | Bag work retains PNR context. Individual bags expose weight and status. Bag itinerary work has its own structured table. | Keep passenger, bag, tag output, and bag movement distinct. Use plain labels alongside status markers. |
| [125](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/125.jpg), [127](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/127.jpg) | Flight search resolves to a dated flight. Flight details show a cabin capacity table. One flight-view image in 127 is still a loading placeholder. | Show the operating date and route before entering Gate. Do not infer the missing layout from the placeholder. |
| [128](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/128.jpg), [129](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/129.jpg), [131](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/131.jpg) | Gate combines flight context, a next-task list, passenger categories, compact counts, a dense passenger table, and an adjacent detail area. | Gate needs a list and an action area in the same workspace. Readiness should remain visible during passenger work. |
| [140](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/140.jpg), [141](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/141.jpg) | The source separates audit from boarding. A device dialog reports reader connections and communication status. | Show reader binding and processing status. A scan attempt and a committed boarding result need different feedback. |

The capture contains original branding and passenger text inside images. These
notes do not transcribe it. Keep the images local and unchanged. Use only
synthetic records in the prototype.

## Official public comparison

All links below belong to the vendor. Product pages were reviewed on the date
above. Dates inside documents take precedence over search-engine crawl dates.
Public marketing claims describe capabilities. They do not prove usability,
exact screen layout, current deployed versions, or private integration access.

| Reference | Evidence and limit | Design implication |
| --- | --- | --- |
| Amadeus Altéa Departure Control – Customer Management | The [current product page](https://amadeus.com/en/airlines/products/altea-departure-control-customer-management) describes guided workflows, smart checks, baggage policies, and shared live data. The [official training outline](https://www.learn.amadeus.com/CourseSheetDisplay-2127013743.htm?version=2), updated June 2025, covers customer history, seats, baggage, acceptance, and a boarding monitor. | Keep servicing in one workspace. Show prerequisites and current state before an action. Preserve a dedicated Gate monitor. |
| Altéa historical visual sample | The [DC-CM product sheet](https://amadeus.com/documents/en/airlines/sales-sheet/amadeus-altea-departure-control-customer-management-product-sheet.pdf#page=2) is ©2011. Its indexed visual extraction identifies a Customer Management screenshot with tabs and a customer list on PDF page 2. Direct pixel inspection of this external image was not available in this research pass. | Treat it as a historical list-and-tabs reference. Do not describe it as the current Altéa UI or borrow unverified control details. |
| SabreSonic Airport Solutions and Digital Workspace | The [2019 official product dictionary](https://assets.sabre.com/files/AS_Product_Dictionary_2019_Final.pdf#page=63), printed pages 49–50 and 61–62, describes check-in, boarding, passenger and bag servicing, and agent workflows focused on exceptions. A [2021 airline announcement](https://investors.sabre.com/node/15371) describes flexible airport-agent workflows. No current agent screen was directly inspected. | Provide direct access to the affected service. Preserve context when resolving an exception. Avoid forcing completed work through a rigid wizard. |
| SITA Maestro and DCS Translate | The [Maestro product page](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-maestro/) describes check-in, boarding, live passenger status, and baggage prompts. The [Maestro brochure](https://www.sita.aero/globalassets/docs/brochures/bro-25q2-sita-maestro-dcs-brochure-3.pdf) is ©2025. The [DCS Translate sheet](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-maestro/sita-dcs-translate/) is ©2020 and describes a shared graphical interface over several hosts. No agent-screen layout was confirmed from these materials. | Keep status vocabulary consistent across Lobby and Gate. Surface the reason for a prompt. Describe workstation and device readiness in employee language. |
| Navitaire GoNow Day-of-Departure | The [product page](https://www.navitaire.com/gonow-day-departure) describes agent workflows, exception alerts, monitoring, and shared live data. The [©2024 brochure](https://www.navitaire.com/downloads/GoNow%20Day-of-Departure%20Brochure.pdf#page=2) describes color-coded transactions in GoNow Agent. The brochure's text is not evidence of exact colors, spacing, or controls. | Make state changes easy to scan. Pair color with a word and icon. Keep an at-a-glance summary above the work list. |
| IBS Software iFly RES | The [current product page](https://www.ibsplc.com/product/airline-passenger-solutions/ifly) describes integrated departure control with a shared seat map and live servicing. The reviewed public material did not establish an employee check-in screen layout. | Use the same accepted seat assignment in PNR servicing and Gate. This is a state-consistency lesson, not a seat-map styling reference. |
| Lufthansa Systems cFront/LAGUNA | The [March 2017 announcement](https://cdn.lhsystems.com/2020-11/press_release_swiss_uses_cfrontlaguna.pdf) describes standardized access to departure control and adjacent applications across common-use workstations, plus airport status monitoring. It is historical. It does not establish a current PNR or Gate layout. | Keep workstation identity and device state visible. Do not expose host command strings as the primary employee interaction. |

The official Altéa sheet is the clearest located public visual sample for this
scope. Directly observed local images remain the stronger layout evidence.
No passenger booking site, travel-agency shopping workspace, or load-control
screen is treated as a check-in or Gate workstation reference.

## Proposed neutral treatment

Use an original Lab Air interface. The proposals below fit the accepted scope.
They are not claims about how any vendor implements its screens.

| Surface | Proposed treatment |
| --- | --- |
| Home | Station and workstation strip, upcoming departures table, device readiness, recent records, and actionable exception counts. Make flight and PNR search easy to reach. |
| Search | Explicit Flight and Reservation modes. Resolve ambiguous matches in a compact results table. Always show flight date and route before selection. Support Enter and visible keyboard focus. |
| PNR | Persistent locator, flight, date, route, and cutoff. Keep traveller rows selected while switching Overview, Seats, Bags, and History. Show the traveller count and target flight in the action area. Explain a disabled Check in action beside it. |
| Seats and bags | Keep the passenger and flight context above the task. Use the fictional seat map from the fixture. Show bag acceptance and virtual print-job status separately. A printer error should offer reprint without implying that check-in failed. |
| Gate | Persistent flight and reader context. Put accepted, boarded, and remaining counts above the passenger table. Keep readiness and the selected passenger's details beside the list. Show operational mode with a word, not just a color. |
| Boarding | Stable scan input and clear last-result area. Show the synthetic passenger, seat, result, reason, and next action. Keep recent attempts visible. Distinguish processing, boarded, duplicate scan, wrong flight, and outdated document. |
| Closeout | Summarize unresolved accepted passengers and unloaded accepted bags. Link each blocker to its work list. State the successful outcome as passenger-processing closeout. |

Use a restrained navigation bar, light work surfaces, clear dividers, and one
action accent. Use red for a blocking problem and amber for a warning. Pair
each with text. Use tabular numerals for times and counters. Reserve monospace
for locators, flight identifiers, seats, and bag tags. Avoid decorative aircraft
photography inside operational work areas.

Start the desktop review around 1440 × 900. Aim for 36–40 px passenger rows and
at least 12 visible rows beside the action panel. These are prototype targets,
not source measurements. Keep labels readable and targets usable. At narrower
widths, move details below the list and preserve context and the primary action.

Prefer a working task panel over repeated full-screen dialogs. Use a dialog for
a focused decision such as selecting a record or entering a required reason.
Restore focus after it closes. Keep exceptions inline when they affect one
traveller. Keep flight-wide blockers near the flight header.

The [baseline specification](../specifications/airline-operations-baseline.md)
governs business state and scope. A prototype can demonstrate the screen
transitions, density, selection, and recovery messages. It must label scripted
outcomes as simulation. It must not imply a live vendor connection, physical
printing, government clearance, or proprietary-system compatibility.

## Review limits

This pass directly inspected local screenshots 079, 081–083, 097, 103, 107,
125, 127–129, 131, and 140–141. External sources were read as official text and,
where available, indexed visual descriptions. PDF screenshot calls did not
return inspectable pixels in this research tool session. No external image or
video was downloaded, copied into the repository, or used as a UI asset.

The comparison supports workflow and interaction choices. It cannot establish
current vendor screen specifications, shortcut conventions, exact alert
behavior, accessibility quality, or employee performance. Validate the neutral
prototype with the accepted departure journey and recovery cases before
turning its visual targets into implementation requirements.
