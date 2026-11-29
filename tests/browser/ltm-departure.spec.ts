import { randomUUID } from "node:crypto";
import { serveCatalog } from "./support/catalog-server.js";
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { commandEnvelopeSchema, customerProjectionSchema, environmentHealthSchema, environmentSelectionSchema, originalRunResultSchema, productBootstrapSchema, productStationRunsSchema, receiptSchema, operatingWorkstationsSchema, snapshotSchema, stationBoardEnvelopeSchema, schemaGrantSchema, schemaGrantListSchema, type CanonicalKind, type CanonicalRecord } from "@airline/contracts";
import { openBoardingSetup, openNativeReader, loadNativeIssuedPass } from "./support/native-reader-ui.js";
import { issuedPassSchema, scannerFaultReplySchema, scannerHistorySchema, scannerRecoveryReplySchema, type ScannerScanFrame } from "@airline/contracts/scanner";
import { decodePdf417 } from "../support/pdf417-decoder.js";
import { chooseOwned } from "./support/product-home.js";
import { employee } from "../support/product-identity.js";
const root = "/api/v1/app/operations";
async function clockBridge(directory: string, advanceMs: number) {
  const prior = JSON.parse(await readFile(join(directory, "ack.json"), "utf8"));
  const revision = prior.revision + 1;
  await writeFile(join(directory, "command.tmp"), JSON.stringify({revision, advanceMs}));
  await rename(join(directory, "command.tmp"), join(directory, "command.json"));
  await expect.poll(async () => JSON.parse(await readFile(join(directory, "ack.json"), "utf8")).revision).toBe(revision);
  return JSON.parse(await readFile(join(directory, "ack.json"), "utf8"));
}
async function login(page: Page, username: string) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(employee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Username", exact: true })).not.toBeVisible();
  return productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
}
test("two distinct named airport desks service one exact LTM Operations departure", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const ltm = fixture.ltm;
  expect(ltm.accounts.find((account: {name: string}) => account.name === "desk2")).toBeTruthy();
  const operations = ltm.resources.workspaces.operations;
  const first = await login(page, "ltm.desk"), secondContext = await browser.newContext(), facilitatorContext = await browser.newContext();
  let administrationContext:BrowserContext|undefined;
  const openedReaders:Page[]=[];
  try {
    const second = await secondContext.newPage(), other = await login(second, "ltm.desk2");
    expect(other.identity.actorId).not.toBe(first.identity.actorId);
    for (const viewer of [page, second]) {
      await viewer.goto(`/app/workspaces/${operations.workspaceId}/home`);
      await viewer.getByRole("button", { name: "Open shared Operations", exact: true }).click();
      await expect(viewer.getByRole("region", { name: "Operating context", exact: true })).toContainText("LTM Operations");
    }
    const selected = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${operations.environmentId}/select`, { headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": first.csrfToken }, data: {} })).json());
    await expect(second).toHaveURL(new RegExp(`runId=${selected.runId}`));
    const before = snapshotSchema.parse(await (await page.request.get(`${root}/runs/${selected.runId}/snapshot`)).json());
    expect(before.state.passengers).toHaveLength(132);
    expect(before.state.reservations).toHaveLength(66);
    const runRoot = `${root}/runs/${selected.runId}`, main = before.state.flights.find(flight => flight.flightNumber === "102")!;
    const observe = async () => snapshotSchema.parse(await (await page.request.get(runRoot + "/snapshot")).json());
    const checkpoints: unknown[] = [];
    async function reach(instant: number, observed?: Awaited<ReturnType<typeof observe>>) {
      const current = observed ?? await observe(), delta = Math.max(0, instant - Date.parse(current.clock.simulationTime));
      const ack = await clockBridge(fixture.clock.directory, delta);
      let reached = current;
      await expect.poll(async () => { reached = await observe(); return Date.parse(reached.clock.simulationTime); }).toBeGreaterThanOrEqual(instant);
      // Bind the checkpoint to the same public response that passed the target assertion.
      checkpoints.push({ack, simulationTime: reached.clock.simulationTime});
    }
    expect(main.operatingCarrier).toBe("LTM");
    const targets = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(leg => leg.id === id)!);
    const names = targets.map(leg => { const passenger = before.state.passengers.find(person => person.id === leg.passengerId)!; return `${passenger.givenName} ${passenger.familyName}`; });
    const person = before.state.passengers.find(person => person.id === targets[0]!.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
    const lab = await facilitatorContext.newPage();
    const facilitatorIdentity=await login(lab, "ltm.facilitator"); await lab.goto(`/app/workspaces/${operations.workspaceId}/lab`); await lab.getByRole("button", {name: "Open shared Operations", exact: true}).click(); await expect(lab).toHaveURL(new RegExp(`runId=${selected.runId}`));
    await chooseOwned(lab, "Lab workstation station", "JFK · New York John F. Kennedy"); await lab.getByRole("button", {name: "Use this station", exact: true}).click();
    await lab.getByRole("button", {name: "Run controls", exact: true}).click();
    if (before.clock.state === "running") {
      const paused = lab.waitForResponse(reply => new URL(reply.url()).pathname.endsWith("/commands") && reply.request().postDataJSON().command === "pause");
      await lab.getByRole("button", {name: "Pause simulation", exact: true}).click(); expect(receiptSchema.parse(await (await paused).json()).outcome.status).toBe("committed");
    }
    await expect(lab.getByRole("region", {name: "Simulation clock", exact: true})).toContainText("Paused");
    const pages = [page, second], submitted = pages.map(() => Promise.withResolvers<ReturnType<typeof commandEnvelopeSchema.parse>>()), release = pages.map(() => Promise.withResolvers<void>()), completed = pages.map(() => Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>());
    for (const [index, viewer] of pages.entries()) {
      // Reach this linked PNR through the actual Home search, not a made-up locator.
      await viewer.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }).fill(reservation.locator);
      await viewer.getByRole("button", { name: "Search", exact: true }).click();
      await viewer.getByRole("button", { name: `Open PNR ${reservation.locator}`, exact: true }).click();
      await expect(viewer).toHaveURL(new RegExp(`/passenger-desk/reservations/${reservation.id}/overview`));
      await viewer.goto(`/app/workspaces/${operations.workspaceId}/passenger-desk/reservations/${reservation.id}/seats?runId=${selected.runId}`);
      await viewer.getByRole("tab", { name: "Seats", exact: true }).click();
      await chooseOwned(viewer, "Seat passenger", names[index]!);
      const map = viewer.getByRole("region", { name: "Seat map", exact: true });
      await map.getByRole("button", { name: "Seat 20A, free", exact: true }).click();
      await viewer.route(url => url.pathname === runRoot + "/commands", async route => {
        submitted[index]!.resolve(commandEnvelopeSchema.parse(route.request().postDataJSON())); await release[index]!.promise;
        const reply = await route.fetch(); expect(reply.status()).toBe(index === 0 ? 200 : 409);
        completed[index]!.resolve(receiptSchema.parse(await reply.json())); await route.fulfill({ response: reply });
      }, { times: 1 });
    }
    let envelopes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], receipts: ReturnType<typeof receiptSchema.parse>[] = [];
    try {
      await Promise.all(pages.map(viewer => viewer.getByRole("button", { name: "Assign 20A", exact: true }).click()));
      envelopes = await Promise.all(submitted.map(item => item.promise));
      expect(envelopes[0]!.workstationId).not.toBe(envelopes[1]!.workstationId);
      expect(envelopes.map(envelope => envelope.payload)).toEqual(targets.map(leg => ({ passengerLegId: leg.id, seat: "20A" })));
      await second.getByRole("button", { name: "Seat 20B, free", exact: true }).click();
      release[0]!.resolve(); const winner = await completed[0]!.promise; expect(winner.outcome.status).toBe("committed");
      await expect(page.getByRole("status", { name: `Seat assignment for ${names[0]}`, exact: true })).toContainText("Completed");
      release[1]!.resolve(); const loser = await completed[1]!.promise; expect(loser.outcome).toMatchObject({ status: "rejected", code: "STALE_CONTEXT" }); receipts = [winner, loser];
      await expect(second.getByRole("status", { name: `Seat assignment for ${names[1]}`, exact: true })).toContainText("Review required");
      await expect(second.getByRole("button", { name: "Seat 20B, free", exact: true })).toHaveAttribute("aria-pressed", "true");
      const contested = snapshotSchema.parse(await (await page.request.get(runRoot + "/snapshot")).json());
      expect(contested.state.seats.filter(seat => seat.flightLegId === main.id && seat.label === "20A").map(seat => seat.passengerLegId)).toEqual([targets[0]!.id]);
      expect(contested.state.passengerLegs.find(leg => leg.id === targets[1]!.id)).toEqual(targets[1]);
      await second.screenshot({ path: info.outputPath("seat-race-newer-draft.png"), fullPage: true });
      const alternative = second.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().payload.seat === "20B");
      await second.getByRole("button", { name: "Assign 20B", exact: true }).click(); expect(receiptSchema.parse(await (await alternative).json()).outcome.status).toBe("committed");
      for (const [index, receipt] of receipts.entries()) { const original = originalRunResultSchema.parse(await (await pages[index]!.request.get(`${root}/originals/runs/${selected.runId}/operations/${receipt.operationId}`)).json()); expect(original.envelope).toEqual(envelopes[index]); expect(original.receipt).toEqual(receipt); }
    } finally { release.forEach(item => item.resolve()); }
    for (const [index, viewer] of pages.entries()) {
      await viewer.getByRole("tab", { name: "Overview", exact: true }).click();
      const roster = viewer.getByRole("region", { name: "Passenger list", exact: true });
      for (const [personIndex, name] of names.entries()) await roster.getByRole("checkbox", { name: `Select ${name}`, exact: true }).setChecked(personIndex === index);
      const checked = viewer.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().command === "checkIn");
      await viewer.getByRole("button", { name: "Check in 1 passenger", exact: true }).click(); expect(receiptSchema.parse(await (await checked).json()).outcome.status).toBe("committed");
      await viewer.getByRole("tab", { name: "Bags", exact: true }).click();
      await chooseOwned(viewer, "Bag passenger", names[index]!);
      await viewer.getByLabel("Bag weight (kg)", { exact: true }).fill("18");
      const accepted = viewer.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().command === "acceptBag");
      await viewer.getByRole("button", { name: "Accept one bag", exact: true }).click(); expect(receiptSchema.parse(await (await accepted).json()).outcome.status).toBe("committed");
    }
    await expect.poll(async()=> (await observe()).state.bags.filter(bag=>targets.some(target=>target.id===bag.passengerLegId)).map(bag=>bag.tagOutputState)).toEqual(["succeeded","succeeded"]);
    const bagBeforeReprint=(await observe()).state.bags.find(bag=>bag.passengerLegId===targets[0]!.id)!;
    const tagReprinted=page.waitForResponse(reply=>new URL(reply.url()).pathname===runRoot+"/commands"&&reply.request().postDataJSON().command==="reprintDocument"&&reply.request().postDataJSON().payload.documentKind==="bag");
    await page.getByRole("button",{name:"Reprint bag tag",exact:true}).click();expect(receiptSchema.parse(await (await tagReprinted).json()).outcome.status).toBe("committed");
    await expect.poll(async()=> (await observe()).state.printJobs.filter(job=>job.documentKind==="bag"&&job.documentId===bagBeforeReprint.id).map(job=>job.state)).toEqual(["succeeded","succeeded"]);
    expect((await observe()).state.bags.find(bag=>bag.id===bagBeforeReprint.id)).toMatchObject({licensePlate:bagBeforeReprint.licensePlate,accepted:true,loaded:false});
    const deskFacts = snapshotSchema.parse(await (await page.request.get(runRoot + "/snapshot")).json());
    for (const target of targets) { expect(deskFacts.state.passengerLegs.find(leg => leg.id === target.id)).toMatchObject({ accepted: true, boarded: false }); expect(deskFacts.state.bags.filter(bag => bag.passengerLegId === target.id)).toHaveLength(1); }
    expect(deskFacts.state.bags.filter(bag => targets.some(target => target.id === bag.passengerLegId)).every(bag => !bag.loaded)).toBe(true);
    await info.attach("seat-race-and-two-desk-bags", { body: JSON.stringify({ envelopes, receipts, deskFacts }), contentType: "application/json" });
    const held = before.state.passengerLegs.find(leg => leg.id === "pax-003-leg-102")!, heldPerson = before.state.passengers.find(person => person.id === held.passengerId)!, heldReservation = before.state.reservations.find(row => row.id === heldPerson.reservationId)!;
    const heldName = `${heldPerson.givenName} ${heldPerson.familyName}`;
    await page.goto(`/app/workspaces/${operations.workspaceId}/passenger-desk/reservations/${heldReservation.id}/overview?runId=${selected.runId}`);
    const partyReplies: ReturnType<typeof receiptSchema.parse>[] = [];
    const mixed = page.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().command === "checkIn" && reply.request().postDataJSON().payload.passengerLegId === "pax-004-leg-102");
    // A review hold blocks check-in before anything is sent. Only the ready sibling is checked in.
    const notReady = page.getByRole("list", {name: "Not ready for check-in", exact: true});
    await expect(notReady.getByRole("listitem").filter({hasText: heldName})).toContainText("Review hold");
    await page.getByRole("button", {name: "Check in 1 passenger", exact: true}).click();
    partyReplies.push(receiptSchema.parse(await (await mixed).json()));
    expect(partyReplies.map(receipt => receipt.outcome.status)).toEqual(["committed"]);
    // The blocker's own action opens the hold resolution for that passenger.
    await notReady.getByRole("listitem").filter({hasText: heldName}).getByRole("button", {name: "Resolve hold", exact: true}).click();
    const modal = page.getByRole("dialog", {name: `Resolve review hold for ${heldName}`, exact: true});
    await expect(modal.getByRole("textbox", {name: "Resolution reason", exact: true})).toBeFocused();
    await modal.getByRole("textbox", {name: "Resolution reason", exact: true}).fill("Synthetic eligibility reviewed at LTM desk one");
    const resolvedHold = page.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().command === "resolveHold");
    await modal.getByRole("button", {name: "Resolve hold", exact: true}).click(); const holdReceipt = receiptSchema.parse(await (await resolvedHold).json()); expect(holdReceipt.outcome.status).toBe("committed");
    await expect(modal).toBeHidden();
    for (const sibling of heldReservation.passengerIds.filter(id => id !== heldPerson.id)) { const person = before.state.passengers.find(person => person.id === sibling)!; await page.getByRole("checkbox", {name: `Select ${person.givenName} ${person.familyName}`, exact: true}).uncheck(); }
    const acceptingHeld = page.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().command === "checkIn");
    await page.getByRole("button", {name: "Check in 1 passenger", exact: true}).click(); expect(receiptSchema.parse(await (await acceptingHeld).json()).outcome.status).toBe("committed");
    const holdOriginalReply = await page.request.get(`${root}/originals/runs/${selected.runId}/operations/${holdReceipt.operationId}`); expect(holdOriginalReply.status()).toBe(200);
    const holdOriginal = originalRunResultSchema.parse(await holdOriginalReply.json()); expect(holdOriginal.envelope.payload).toEqual({passengerLegId: held.id, reason: "Synthetic eligibility reviewed at LTM desk one"});
    const gate = await page.context().newPage();
    await gate.goto(`/app/workspaces/${operations.workspaceId}/gate/flights/${main.id}/boarding?runId=${selected.runId}`);
    await expect(gate.getByRole("heading", {name: "Gate", exact: true, level: 1})).toBeVisible();
    const bind = gate.getByRole("button", {name: `Bind reader to ${main.gate}`, exact: true});
    if (await bind.count()) { await expect(bind).toBeEnabled(); await bind.click(); await expect(bind).toHaveCount(0); }
    await openBoardingSetup(gate);
    for (const label of ["Gate prepared", `Aircraft ${main.aircraftId} acknowledged`, `Reader at ${main.gate} acknowledged`]) { const checkbox = gate.getByRole("checkbox", {name: label, exact: true}); await checkbox.click(); await expect(checkbox).toBeChecked(); }
    const readerPanel = gate.getByRole("region", {name: "Paired boarding pass reader", exact: true}), frames: ScannerScanFrame[] = [];
    const {reader, launch} = await openNativeReader(gate, readerPanel, runRoot, "Open emulator", frames);
    openedReaders.push(reader);
    const loaded = await loadNativeIssuedPass(reader, runRoot, launch.pairing.id, targets[0]!.id);
    expect(loaded.pass.profile).toBe("ltm-bcbp-v1"); expect(loaded.pass.flight.operatingCarrier).toBe("LTM");
    const decoded = Buffer.from(await decodePdf417(Buffer.from(loaded.pass.barcode!.dataUrl.split(",")[1]!, "base64"))).toString("ascii"); expect(decoded).toBe(loaded.pass.rawPayload);
    const owned = operatingWorkstationsSchema.parse(await (await page.request.get(runRoot + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
    const outputBefore = snapshotSchema.parse(await (await page.request.get(runRoot + "/snapshot")).json()), workstation = outputBefore.state.workstations.find(row => row.id === owned.workstationId)!, printer = outputBefore.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!;
    await chooseOwned(lab, "Output fault device", `Pass printer · ${printer.id}`);
    const faulted = lab.waitForResponse(reply => new URL(reply.url()).pathname.endsWith("/commands") && reply.request().postDataJSON().command === "failNextOutput"); await lab.getByRole("button", {name: "Fail next virtual output", exact: true}).click(); expect(receiptSchema.parse(await (await faulted).json()).outcome.status).toBe("committed");
    await page.goto(`/app/workspaces/${operations.workspaceId}/passenger-desk/reservations/${reservation.id}/overview?runId=${selected.runId}`);
    await page.getByRole("region", {name: "Passenger list", exact: true}).getByRole("button", {name: names[0], exact: true}).click();
    const inspector = page.getByRole("region", {name: "Selected passenger", exact: true});
    await expect(inspector.getByText("LTM · SYNTHETIC PASS",{exact:true})).toBeVisible();
    await inspector.getByRole("button", {name: "Print pass", exact: true}).click(); await expect(inspector.getByText("Output failed", {exact: true}).first()).toBeVisible();
    const document = outputBefore.state.boardingDocuments.find(row => row.passengerLegId === targets[0]!.id)!;
    await expect.poll(async () => snapshotSchema.parse(await (await page.request.get(runRoot + "/snapshot")).json()).state.printJobs.filter(job => job.documentId === document.id).map(job => job.state)).toEqual(["failed"]);
    await inspector.getByRole("button", {name: "Reprint pass", exact: true}).click();
    await expect.poll(async () => snapshotSchema.parse(await (await page.request.get(runRoot + "/snapshot")).json()).state.printJobs.filter(job => job.documentId === document.id).map(job => job.state)).toEqual(["failed", "succeeded"]);
    const reprintedReply = await reader.request.get(`${runRoot}/scanner/pairings/${launch.pairing.id}/passes/${targets[0]!.id}`); expect(reprintedReply.status()).toBe(200); expect(issuedPassSchema.parse(await reprintedReply.json())).toEqual(loaded.pass);
    await expect(reader.getByLabel("Loaded issuance", {exact: true})).toHaveText(loaded.pass.issuedReference);
    await info.attach("hold-review-output-failure-frozen-pdf417", {body: JSON.stringify({partyReplies,holdOriginal,loaded: loaded.pass,decoded,document}),contentType: "application/json"});
    await page.screenshot({path: info.outputPath("failed-output-reprinted.png"),fullPage: true});
    await reader.close();
    const changingGate = lab.waitForResponse(reply => new URL(reply.url()).pathname === `${root}/lab/runs/${selected.runId}/commands` && reply.request().postDataJSON().command === "changeGateAndDelay");
    await lab.getByRole("button", {name:"Change gate and delay",exact:true}).click();
    const gateReceipt = receiptSchema.parse(await (await changingGate).json()); expect(gateReceipt.outcome.status).toBe("committed");
    const disrupted = await observe(), delayed = disrupted.state.flights.find(row => row.id === main.id)!;
    expect(delayed.gate).toBe("B18"); expect(Date.parse(delayed.estimatedDeparture) - Date.parse(main.estimatedDeparture)).toBe(15 * 60_000);
    expect(disrupted.state.readiness.filter(row => row.flightLegId === main.id).every(row => !row.gatePrepared && !row.aircraftAcknowledged && !row.readerAcknowledged)).toBe(true);
    await expect(gate.getByRole("region", {name:"Gate context",exact:true})).toContainText("Gate B18");
    await expect(gate.getByRole("button", {name:"Start boarding",exact:true})).toBeDisabled();
    await gate.getByRole("button", {name:"Bind reader to B18",exact:true}).click();
    for (const label of ["Gate prepared", `Aircraft ${delayed.aircraftId} acknowledged`, "Reader at B18 acknowledged"]) {
      const acknowledgement = gate.getByRole("checkbox", {name:label,exact:true}); await expect(acknowledgement).not.toBeChecked(); await acknowledgement.click(); await expect(acknowledgement).toBeChecked();
    }
    const resumed = lab.waitForResponse(reply => new URL(reply.url()).pathname === `${root}/lab/runs/${selected.runId}/commands` && reply.request().postDataJSON().command === "resume");
    await lab.getByRole("button",{name:"Resume simulation",exact:true}).click(); expect(receiptSchema.parse(await (await resumed).json()).outcome.status).toBe("committed");
    await expect.poll(async()=>{const snapshot=await observe();return {state:snapshot.clock.state,speed:snapshot.clock.speed};}).toEqual({state:"running",speed:1});
    await reach(Date.parse(delayed.estimatedDeparture) - 32 * 60_000);
    await expect.poll(async () => (await observe()).state.passengerLegs.filter(row => row.flightLegId === main.id && row.accepted).length).toBe(96);
    const acceptedGraph = await observe(); expect(acceptedGraph.clock).toMatchObject({state:"running",speed:1});
    expect(acceptedGraph.state.passengerLegs.filter(row => row.flightLegId === main.id && row.boarded)).toHaveLength(0);
    await reach(Date.parse(delayed.estimatedDeparture) - 29 * 60_000);
    const starting = gate.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().command === "startBoarding");
    await gate.getByRole("button",{name:"Start boarding",exact:true}).click(); expect(receiptSchema.parse(await (await starting).json()).outcome.status).toBe("committed");
    await expect(gate.getByRole("button",{name:"Pause boarding",exact:true})).toBeEnabled();
    const replacement = await openNativeReader(gate, readerPanel, runRoot, "Replace emulator", frames), currentReader = replacement.reader;
    openedReaders.push(currentReader);
    expect(replacement.launch.pairing.id).not.toBe(launch.pairing.id);
    const originalLoaded = await loadNativeIssuedPass(currentReader, runRoot, replacement.launch.pairing.id, targets[0]!.id);
    expect(originalLoaded.pass).toEqual(loaded.pass);
    await page.getByRole("tab",{name:"Seats",exact:true}).click(); await chooseOwned(page,"Seat passenger",names[0]!);
    for (const label of ["20C","20A"]) {
      await page.getByRole("button",{name:`Seat ${label}, free`,exact:true}).click();
      const reassigned = page.waitForResponse(reply => new URL(reply.url()).pathname === runRoot + "/commands" && reply.request().postDataJSON().payload.seat === label);
      await page.getByRole("button",{name:`Assign ${label}`,exact:true}).click(); expect(receiptSchema.parse(await (await reassigned).json()).outcome.status).toBe("committed");
      await expect(page.getByRole("status",{name:`Seat assignment for ${names[0]}`,exact:true})).toContainText("Completed");
    }
    await readerPanel.getByRole("button",{name:"Arm reader",exact:true}).click();
    await expect(currentReader.getByRole("button",{name:"Scan loaded pass",exact:true})).toBeEnabled();
    await expect(currentReader.getByLabel("Loaded issuance",{exact:true})).toHaveText(loaded.pass.issuedReference);
    await currentReader.getByRole("button",{name:"Scan loaded pass",exact:true}).click();
    await expect(currentReader.getByRole("status",{name:"Scanner result",exact:true})).toContainText("DOCUMENT_OUTDATED");
    expect((await observe()).state.passengerLegs.find(row => row.id === targets[0]!.id)?.boarded).toBe(false);
    await currentReader.getByRole("button",{name:"Load latest",exact:true}).click();
    const latestReply = await currentReader.request.get(`${runRoot}/scanner/pairings/${replacement.launch.pairing.id}/passes/${targets[0]!.id}`);
    const latest = issuedPassSchema.parse(await latestReply.json()); expect(latest.documentRevision).toBe(loaded.pass.documentRevision + 2); expect(latest.seat).toBe("20A"); expect(latest.issuedReference).not.toBe(loaded.pass.issuedReference);
    expect(Buffer.from(await decodePdf417(Buffer.from(latest.barcode!.dataUrl.split(",")[1]!,"base64"))).toString("ascii")).toBe(latest.rawPayload);
    await expect(currentReader.getByLabel("Loaded issuance",{exact:true})).toHaveText(latest.issuedReference);
    await currentReader.getByRole("button",{name:"Scan loaded pass",exact:true}).click(); await expect(currentReader.getByRole("status",{name:"Scanner result",exact:true})).toContainText("Boarded");
    await loadNativeIssuedPass(currentReader,runRoot,replacement.launch.pairing.id,targets[1]!.id);
    await currentReader.getByRole("button",{name:"Scan loaded pass",exact:true}).click(); await expect(currentReader.getByRole("status",{name:"Scanner result",exact:true})).toContainText("Boarded");
    const facilitatorGate = await facilitatorContext.newPage(); await facilitatorGate.goto(`/app/workspaces/${operations.workspaceId}/gate/flights/${main.id}/boarding?runId=${selected.runId}`);
    await facilitatorGate.getByRole("button",{name:"Bind reader to B18",exact:true}).click(); await openBoardingSetup(facilitatorGate);
    for (const label of ["Gate prepared",`Aircraft ${delayed.aircraftId} acknowledged`,"Reader at B18 acknowledged"]) { const box=facilitatorGate.getByRole("checkbox",{name:label,exact:true}); if (!(await box.isChecked())) await box.click(); await expect(box).toBeChecked(); }
    const faultPanel=facilitatorGate.getByRole("region",{name:"Paired boarding pass reader",exact:true}), faultFrames:ScannerScanFrame[]=[], physicalPresentations:ScannerScanFrame[]=[];
    let unsupportedPhysicalInput=false;
    // Exercise the real reader ingress with one unsupported physical version.
    // This adapter changes decoded hardware bytes; it never invents an issuance.
    await facilitatorContext.routeWebSocket(url=>url.pathname===runRoot+"/scanner/socket"&&url.searchParams.get("role")==="emulator",socket=>{
      const server=socket.connectToServer();server.onMessage(message=>socket.send(message));
      socket.onMessage(message=>{const input=JSON.parse(String(message));if(unsupportedPhysicalInput&&input.type==="scan") {const presentation={...input,rawPayload:input.rawPayload.slice(0,61)+"5"+input.rawPayload.slice(62)};physicalPresentations.push(presentation);unsupportedPhysicalInput=false;server.send(JSON.stringify(presentation));}else server.send(message);});
      socket.onClose((code,reason)=>server.close({code,reason}));server.onClose((code,reason)=>socket.close({code,reason}));
    });
    let faultReader=await openNativeReader(facilitatorGate,faultPanel,runRoot,"Open emulator",faultFrames);
    openedReaders.push(faultReader.reader);
    await faultPanel.getByRole("button",{name:"Arm reader",exact:true}).click();
    let scanResult=faultReader.reader.getByRole("status",{name:"Scanner result",exact:true});
    for (const [sample,code] of [["Load wrong-flight pass","WRONG_FLIGHT"],["Load malformed payload","BCBP_MALFORMED"]]) {
      const facts=await observe(),sampleReply=faultReader.reader.waitForResponse(reply=>new URL(reply.url()).pathname===`${runRoot}/scanner/pairings/${faultReader.launch.pairing.id}/faults`);
      await faultReader.reader.getByRole("button",{name:sample!,exact:true}).click();
      const response=await sampleReply;expect(response.status()).toBe(200);const sampleResult=scannerFaultReplySchema.parse(await response.json());
      if(!("rawPayload" in sampleResult))throw Error("An actual decoded input sample is required.");
      await expect(faultReader.reader.getByLabel("Loaded decoded payload",{exact:true})).toHaveText(sampleResult.rawPayload);
      const count=faultFrames.length;await faultReader.reader.getByRole("button",{name:"Scan loaded pass",exact:true}).click();await expect.poll(()=>faultFrames.length).toBe(count+1);
      expect(faultFrames[count]!.rawPayload).toBe(sampleResult.rawPayload);if(count)expect(faultFrames[count]!.scanId).not.toBe(faultFrames[count-1]!.scanId);await expect(scanResult).toContainText(code!);
      expect((await observe()).state.passengerLegs.filter(row=>[...targets.map(target=>target.id),held.id].includes(row.id))).toEqual(facts.state.passengerLegs.filter(row=>[...targets.map(target=>target.id),held.id].includes(row.id)));
    }
    const lostPass=await loadNativeIssuedPass(faultReader.reader,runRoot,faultReader.launch.pairing.id,held.id);
    const unsupportedBefore=(await observe()).state.passengerLegs.find(row=>row.id===held.id);unsupportedPhysicalInput=true;
    await faultReader.reader.getByRole("button",{name:"Scan loaded pass",exact:true}).click();await expect.poll(()=>physicalPresentations.length).toBe(1);
    const unsupportedPresentation=physicalPresentations[0]!;expect(unsupportedPresentation.rawPayload).not.toBe(lostPass.pass.rawPayload);
    async function unsupportedRecord(){return scannerHistorySchema.parse(await (await faultReader.reader.request.get(`${runRoot}/scanner/pairings/${faultReader.launch.pairing.id}/history`)).json()).current.find(row=>row.scanId===unsupportedPresentation.scanId);}
    await expect.poll(async()=>(await unsupportedRecord())?.status).toBe("rejected");const unsupported=await unsupportedRecord();
    expect(unsupported).toMatchObject({scanId:unsupportedPresentation.scanId,armId:unsupportedPresentation.armId,pairingId:faultReader.launch.pairing.id,rawPayload:unsupportedPresentation.rawPayload,status:"rejected",operationId:null,receipt:null,error:{code:"BCBP_UNSUPPORTED_VERSION"}});
    expect((await observe()).state.passengerLegs.find(row=>row.id===held.id)).toEqual(unsupportedBefore);
    // The software presentation was captured before this hardware adapter changed
    // bytes. Its UI must not accept the mismatched terminal response as confirmed.
    await expect(scanResult).toContainText("No admitted receipt is confirmed yet.");
    await info.attach("actual-unsupported-physical-input-and-retained-software-presentation",{body:JSON.stringify({physical:unsupportedPresentation,software:{scanId:unsupportedPresentation.scanId,armId:unsupportedPresentation.armId,pairingId:faultReader.launch.pairing.id,rawPayload:lostPass.pass.rawPayload,source:"Loaded immutable issuance before the hardware adapter"},unsupported,before:unsupportedBefore,after:(await observe()).state.passengerLegs.find(row=>row.id===held.id)}),contentType:"application/json"});
    await faultReader.reader.close();const previousPairing=faultReader.launch.pairing.id;
    faultReader=await openNativeReader(facilitatorGate,faultPanel,runRoot,"Replace emulator",faultFrames);openedReaders.push(faultReader.reader);expect(faultReader.launch.pairing.id).not.toBe(previousPairing);
    const originalHeaders={Origin:new URL(facilitatorGate.url()).origin,"X-CSRF-Token":facilitatorIdentity.csrfToken};
    const oldHistory=await faultReader.reader.request.get(`${runRoot}/scanner/pairings/${previousPairing}/history`);expect(oldHistory.status()).toBe(200);expect(scannerHistorySchema.parse(await oldHistory.json()).current.find(row=>row.scanId===unsupportedPresentation.scanId)).toEqual(unsupported);
    const exactPhysical={pairingId:previousPairing,scanId:unsupportedPresentation.scanId,armId:unsupportedPresentation.armId,rawPayload:unsupportedPresentation.rawPayload};
    const recoveredPhysical=await faultReader.reader.request.post(runRoot+"/scanner/recover",{headers:originalHeaders,data:exactPhysical});expect(recoveredPhysical.status()).toBe(200);expect(scannerRecoveryReplySchema.parse(await recoveredPhysical.json())).toEqual({admission:"admitted",scan:unsupported});
    const softwareOriginal=await faultReader.reader.request.post(runRoot+"/scanner/recover",{headers:originalHeaders,data:{...exactPhysical,rawPayload:lostPass.pass.rawPayload}});expect(softwareOriginal.status()).toBe(409);expect(await softwareOriginal.json()).toMatchObject({error:{code:"SCAN_ID_REUSED"}});
    await faultPanel.getByRole("button",{name:"Arm reader",exact:true}).click();
    const retained=await loadNativeIssuedPass(faultReader.reader,runRoot,faultReader.launch.pairing.id,held.id);expect(retained.pass).toEqual(lostPass.pass);
    scanResult=faultReader.reader.getByRole("status",{name:"Scanner result",exact:true});
    await faultReader.reader.getByRole("button",{name:"Hide next boarding reply",exact:true}).click();
    await expect(faultReader.reader.getByRole("region",{name:"Facilitator faults",exact:true})).toContainText("The next committed boarding reply will be hidden.");
    await faultReader.reader.getByRole("button",{name:"Scan loaded pass",exact:true}).click(); await expect(scanResult).toContainText("Outcome unknown");
    await expect.poll(()=>faultFrames.length).toBe(4);expect(new Set(faultFrames.map(frame=>frame.scanId)).size).toBe(4);const lostFrame=faultFrames[3]!;expect(lostFrame.armId).not.toBe(unsupportedPresentation.armId);
    const lostHistory=scannerHistorySchema.parse(await (await faultReader.reader.request.get(`${runRoot}/scanner/pairings/${faultReader.launch.pairing.id}/history`)).json()), unknown=lostHistory.current.find(row=>row.scanId===lostFrame.scanId)!;
    expect(unknown).toMatchObject({status:"outcome-unknown",rawPayload:lostPass.pass.rawPayload});
    const boardingOriginal=originalRunResultSchema.parse(await (await facilitatorGate.request.get(`${root}/originals/runs/${selected.runId}/operations/${unknown.operationId}`)).json()); expect(boardingOriginal.receipt.outcome.status).toBe("committed");
    const recovered=faultReader.reader.waitForResponse(reply=>new URL(reply.url()).pathname===runRoot+"/scanner/recover");
    await faultReader.reader.getByRole("button",{name:"Recover original presentation",exact:true}).click();
    const recovery=scannerRecoveryReplySchema.parse(await (await recovered).json()); expect(recovery.admission).toBe("admitted"); if(recovery.admission!=="admitted") throw Error("The exact scan was admitted."); expect(recovery.scan.receipt).toEqual(boardingOriginal.receipt);
    await expect(scanResult).toContainText("Boarded"); expect(faultFrames).toHaveLength(4);
    const exactPresentation={pairingId:faultReader.launch.pairing.id,scanId:lostFrame.scanId,armId:lostFrame.armId,rawPayload:lostFrame.rawPayload},facilitatorHeaders={Origin:new URL(facilitatorGate.url()).origin,"X-CSRF-Token":facilitatorIdentity.csrfToken};
    const repeated=await faultReader.reader.request.post(runRoot+"/scanner/recover",{headers:facilitatorHeaders,data:exactPresentation});expect(repeated.status()).toBe(200);expect(scannerRecoveryReplySchema.parse(await repeated.json())).toEqual(recovery);
    const altered=await faultReader.reader.request.post(runRoot+"/scanner/recover",{headers:facilitatorHeaders,data:{...exactPresentation,rawPayload:exactPresentation.rawPayload+" "}});expect(altered.status()).toBe(409);expect(await altered.json()).toMatchObject({error:{code:"SCAN_ID_REUSED"}});
    expect((await observe()).state.audit.filter(row=>row.operationId===unknown.operationId&&row.command==="boardPassenger")).toHaveLength(1);expect(faultFrames).toHaveLength(4);
    await info.attach("real-reader-disruption-outdated-and-lost-original",{body:JSON.stringify({gateReceipt,disrupted,oldPass:loaded.pass,latest,frames,faultFrames,physicalPresentations,unknown,boardingOriginal,recovery}),contentType:"application/json"});
    for(let tick=0;tick<100;tick++) {
      const progress=await observe(), boarded=progress.state.passengerLegs.filter(row=>row.flightLegId===main.id&&row.boarded).length;
      if(boarded===96) break;
      await reach(Date.parse(progress.clock.simulationTime)+10_000, progress);
      await expect.poll(async()=>(await observe()).state.passengerLegs.filter(row=>row.flightLegId===main.id&&row.boarded).length).toBeGreaterThan(boarded);
    }
    await expect.poll(async()=>(await observe()).state.passengerLegs.filter(row=>row.flightLegId===main.id&&row.boarded).length).toBe(96);
    const loadingClock = await observe();
    await reach(Date.parse(loadingClock.clock.simulationTime)+30_000, loadingClock);
    await expect.poll(async()=>{const value=await observe();return value.state.bags.filter(bag=>bag.loaded&&value.state.passengerLegs.some(leg=>leg.id===bag.passengerLegId&&leg.flightLegId===main.id)).length;}).toBe(50);
    await gate.getByRole("button",{name:"Pause boarding",exact:true}).click(); await expect(gate.getByRole("button",{name:"Pause boarding",exact:true})).toBeDisabled();
    await reach(Date.parse(delayed.estimatedDeparture)-5*60_000+1);
    await gate.getByRole("tab",{name:"Closeout",exact:true}).click();
    await expect(gate.getByRole("region",{name:"Closeout",exact:true})).toContainText("0 checked-in passengers not boarded");
    await expect(gate.getByRole("button",{name:"Close out flight",exact:true})).toBeEnabled();
    const closeoutCaptured=Promise.withResolvers<{envelope:ReturnType<typeof commandEnvelopeSchema.parse>;receipt:ReturnType<typeof receiptSchema.parse>}>();
    await gate.route(url=>url.pathname===runRoot+"/commands",async route=>{const envelope=commandEnvelopeSchema.parse(route.request().postDataJSON());expect(envelope.command).toBe("closeoutFlight");const reply=await route.fetch();expect(reply.status()).toBe(200);closeoutCaptured.resolve({envelope,receipt:receiptSchema.parse(await reply.json())});await route.abort("connectionreset");},{times:1});
    await gate.getByRole("button",{name:"Close out flight",exact:true}).click();const closeout=await closeoutCaptured.promise;expect(closeout.receipt.outcome.status).toBe("committed");
    await expect(gate.getByRole("status",{name:"Gate closeout result",exact:true})).toContainText("Closeout result not confirmed");
    await gate.getByRole("button",{name:"Resolve original closeout request",exact:true}).click(); await expect(gate.getByRole("status",{name:"Gate closeout result",exact:true})).toContainText("Completed");
    const closeoutOriginal=originalRunResultSchema.parse(await (await gate.request.get(`${root}/originals/runs/${selected.runId}/operations/${closeout.envelope.operationId}`)).json());expect(closeoutOriginal).toMatchObject(closeout);
    const closeoutEnvelope=closeout.envelope;if(closeoutEnvelope.command!=="closeoutFlight")throw Error("The original departure closeout identity is required.");
    const alteredCloseout=await gate.request.post(runRoot+"/commands",{headers:{Origin:new URL(gate.url()).origin,"X-CSRF-Token":first.csrfToken},data:{...closeoutEnvelope,expected:{...closeoutEnvelope.expected,flightRevision:closeoutEnvelope.expected.flightRevision+1}}});expect(alteredCloseout.status()).toBe(409);expect(await alteredCloseout.json()).toMatchObject({error:{code:"OPERATION_ID_REUSED"}});
    expect(originalRunResultSchema.parse(await (await gate.request.get(`${root}/originals/runs/${selected.runId}/operations/${closeout.envelope.operationId}`)).json())).toEqual(closeoutOriginal);
    const final=await observe(), finalLegs=final.state.passengerLegs.filter(row=>row.flightLegId===main.id), finalBags=final.state.bags.filter(bag=>finalLegs.some(leg=>leg.id===bag.passengerLegId)), finalFlight=final.state.flights.find(row=>row.id===main.id)!;
    expect(finalLegs).toHaveLength(96);expect(finalLegs.every(row=>row.accepted&&row.boarded&&row.seat&&row.boardingDocumentId)).toBe(true);expect(new Set(finalLegs.map(row=>row.seat)).size).toBe(96);
    for(const leg of finalLegs) expect(final.state.seats.find(row=>row.flightLegId===main.id&&row.label===leg.seat)?.passengerLegId).toBe(leg.id);
    expect(finalBags).toHaveLength(50);expect(finalBags.every(row=>row.accepted&&row.loaded)).toBe(true);expect(new Set(finalBags.map(row=>row.licensePlate)).size).toBe(50);
    expect(finalFlight).toMatchObject({mode:"closed",gate:"B18"});expect(finalFlight.closedAt).toBeTruthy();for(const field of ["actualDeparture","actualTakeoff","actualLanding","actualArrival"] as const) expect(finalFlight[field] ?? null).toBeNull();
    for(const collection of ["passengers","reservations","segments","coupons"] as const) expect(final.state[collection].map(row=>row.id).sort()).toEqual(before.state[collection].map(row=>row.id).sort());
    expect(final.state.audit.filter(row=>row.command==="closeoutFlight"&&row.operationId===closeout.envelope.operationId)).toHaveLength(1);
    // Fields cursors bind a complete source revision. Pause the completed departure
    // through the facilitator UI before collecting a bounded multi-page observation.
    const finalPauseReply=lab.waitForResponse(reply=>new URL(reply.url()).pathname===`${root}/lab/runs/${selected.runId}/commands`&&reply.request().postDataJSON().command==="pause");
    await lab.getByRole("button",{name:"Pause simulation",exact:true}).click();
    const finalPause=receiptSchema.parse(await (await finalPauseReply).json());expect(finalPause.outcome.status).toBe("committed");
    await expect.poll(async()=>(await observe()).clock.state).toBe("paused");
    await expect.poll(async()=>(await observe()).state.printJobs.filter(job=>job.state==="pending").length).toBe(0);
    const boundedBefore=await observe();
    const fieldsRoot=`${root}/platform/workspaces/${operations.workspaceId}/customer-schema`, queryUrl=`${fieldsRoot}/query?${new URLSearchParams({runId:selected.runId,namespace:`synthetic:${selected.runId}`})}`;
    const query = (kind:CanonicalKind,cursor?:string)=>({contractVersion:1,kind,fields:{required:[],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]},...(cursor?{cursor}:{})});
    const deskHeaders={Origin:new URL(page.url()).origin,"X-CSRF-Token":first.csrfToken};
    const denied=await page.request.post(queryUrl,{headers:deskHeaders,data:query("flightLeg")});expect(denied.status()).toBe(403);
    administrationContext=await browser.newContext();const admin=await administrationContext.newPage(); const adminIdentity=await login(admin,"ltm.administrator"),adminHeaders={Origin:new URL(admin.url()).origin,"X-CSRF-Token":adminIdentity.csrfToken};
    const grantReply=await admin.request.post(fieldsRoot+"/grants?namespace=synthetic:catalog",{headers:adminHeaders,data:{actorId:first.identity.actorId,permissions:["schema.preview"],airlines:["LTM"],stations:["JFK","BOS"]}});expect(grantReply.status()).toBe(201);const grant=schemaGrantSchema.parse(await grantReply.json());
    const readback=schemaGrantListSchema.parse(await (await admin.request.get(fieldsRoot+"/grants?namespace=synthetic:catalog")).json());expect(readback.grants).toContainEqual(grant);
    const records:CanonicalRecord[]=[];
    for(const kind of ["flightLeg","passengerLeg","passenger","reservation","itinerarySegment","entitlement","seat","acceptance","document","output","bag","loading","boarding","closeout"] as const) {
      let cursor:string|undefined;
      do {const reply=await page.request.post(queryUrl,{headers:deskHeaders,data:query(kind,cursor)});expect(reply.status()).toBe(200);const projection=customerProjectionSchema.parse(await reply.json());records.push(...projection.records.map(row=>row.record));cursor=projection.nextCursor??undefined;}while(cursor);
    }
    const boundedAfter=await observe();expect(boundedAfter.cursor).toEqual(boundedBefore.cursor);expect(boundedAfter.clock.simulationTime).toBe(boundedBefore.clock.simulationTime);
    expect(boundedAfter.state.printJobs).toEqual(boundedBefore.state.printJobs);
    expect(records.every(record=>record.tenantId===ltm.resources.tenantId&&record.namespace===`synthetic:${selected.runId}`&&record.scope.airline==="LTM"&&["JFK","BOS"].includes(record.scope.station))).toBe(true);
    const typedMain=records.find(record=>record.kind==="flightLeg"&&record.data.operatingCarrier==="LTM"&&record.data.operatingFlightNumber==="102"&&record.data.originDate===main.originDate)!;
    expect(typedMain.kind).toBe("flightLeg");if(typedMain.kind!=="flightLeg") throw Error("Explicit dated LTM operating identity is required.");
    expect(typedMain.data).toMatchObject({gate:"B18",estimatedDeparture:delayed.estimatedDeparture});expect(typedMain.data.actualDeparture).toBeUndefined();
    const typedLegs=records.filter(record=>record.kind==="passengerLeg"&&record.relationships.operatingLegId?.id===typedMain.id),legIds=new Set(typedLegs.map(record=>record.id));expect(typedLegs).toHaveLength(96);
    for(const kind of ["acceptance","boarding","document"] as const) {const rows=records.filter(record=>record.kind===kind&&legIds.has(record.relationships.passengerLegId?.id??"")&&(record.kind!=="document"||record.data.documentType==="boarding-pass"));expect(rows).toHaveLength(96);for(const record of rows) {if(record.kind==="acceptance")expect(record.data.status).toBe("accepted");if(record.kind==="boarding")expect(record.data.status).toBe("boarded");}}
    const typedBags=records.filter(record=>record.kind==="bag"&&legIds.has(record.relationships.passengerLegId?.id??"")),bagIds=new Set(typedBags.map(record=>record.id));expect(typedBags).toHaveLength(50);
    const typedLoading=records.filter(record=>record.kind==="loading"&&bagIds.has(record.relationships.bagId?.id??""));expect(typedLoading).toHaveLength(50);for(const row of typedLoading)if(row.kind==="loading")expect(row.data.status).toBe("loaded");
    const typedCloseout=records.filter(record=>record.kind==="closeout"&&record.relationships.operatingLegId?.id===typedMain.id);expect(typedCloseout).toHaveLength(1);if(typedCloseout[0]?.kind==="closeout")expect(typedCloseout[0].data).toMatchObject({status:"closed",closedAt:finalFlight.closedAt});
    const revoked=await admin.request.delete(`${fieldsRoot}/grants/${first.identity.actorId}?namespace=synthetic:catalog`,{headers:adminHeaders});expect(revoked.status()).toBe(200);expect(await revoked.json()).toEqual({status:"revoked"});expect(schemaGrantListSchema.parse(await (await admin.request.get(fieldsRoot+"/grants?namespace=synthetic:catalog")).json()).grants.find(row=>row.actorId===first.identity.actorId)).toMatchObject({revoked:1,version:2});
    expect((await page.request.post(queryUrl,{headers:deskHeaders,data:query("flightLeg")})).status()).toBe(403);
    const station=stationBoardEnvelopeSchema.parse(await (await page.request.get(`/api/v1/app/workspaces/${operations.workspaceId}/station-board?${new URLSearchParams({runId:selected.runId,station:"JFK",date:main.originDate,direction:"departures"})}`)).json());const movement=station.rows.find(row=>row.reference.externalId===main.id)!;
    expect(movement.flight).toMatchObject({operatingCarrier:"LTM",operatingFlightNumber:"102",originDate:main.originDate});expect(movement.movement).toMatchObject({gate:"B18",estimated:delayed.estimatedDeparture,actual:null});
    await info.attach("separate-fields-denial-grant-readback-typed-joins-revocation-and-station",{body:JSON.stringify({denied:await denied.json(),grant,readback,records,station}),contentType:"application/json"});
    await info.attach("complete-independent-main-96-50-graph-and-closeout-original",{body:JSON.stringify({checkpoints,before,final,closeoutOriginal,finalPause,boundedBefore,boundedAfter}),contentType:"application/json"});
    await gate.screenshot({path:info.outputPath("ltm-final-closeout.png"),fullPage:true});
    await currentReader.close();await faultReader.reader.close();await facilitatorGate.close();await gate.close();

    await info.attach("distinct-named-desks", { body: JSON.stringify({ identities: [first.identity, other.identity], selected, initial: before }), contentType: "application/json" });
  } finally { for(const readerPage of openedReaders)if(!readerPage.isClosed())await readerPage.close();await administrationContext?.close();await facilitatorContext.close();await secondContext.close(); }
});

test("Operations controls expose deliberate pause without Scenario acceleration", async ({page}, info) => {
  const file = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), operations = file.ltm.resources.workspaces.operations;
  await login(page, "ltm.facilitator");
  await page.goto(`/app/workspaces/${operations.workspaceId}/home`);
  await page.getByRole("button", {name: "Open shared Operations", exact: true}).click();
  await expect(page).toHaveURL(/runId=[a-f0-9-]{36}$/);
  const runId = new URL(page.url()).searchParams.get("runId")!;
  await page.goto(`/app/workspaces/${operations.workspaceId}/lab?runId=${runId}`);
  await chooseOwned(page, "Lab workstation station", "JFK · New York John F. Kennedy");
  await page.getByRole("button", {name: "Use this station", exact: true}).click();
  await page.getByRole("button", {name: "Run controls", exact: true}).click();
  const dialog = page.getByRole("dialog", {name: "Run controls", exact: true});
  await expect(dialog.getByRole("button", {name: "Step next activity", exact: true})).toHaveCount(0);
  await expect(dialog.getByRole("combobox", {name: "Speed", exact: true})).toHaveCount(0);
  await expect(dialog.getByRole("button", {name: "Advance and pause", exact: true})).toHaveCount(0);
  await expect(dialog.getByRole("button", {name: "Pause simulation", exact: true})).toBeVisible();
  await expect(dialog).toContainText("Shared Operations uses 1×");
  await page.screenshot({path: info.outputPath("operations-deliberate-clock.png"), fullPage: true});
});

test("shared Operations catalog controls preserve light dark narrow and keyboard states", async ({page}, info) => {
  const catalog = await serveCatalog();
  const unexpected:string[]=[],errors:string[]=[];page.on("request",request=>{if(new URL(request.url()).pathname.startsWith("/api/"))unexpected.push(request.url());});page.on("pageerror",error=>errors.push(error.message));
  try {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({width:320,height:900});
      await page.goto(`${catalog.origin}/iframe.html?id=app-lab-run-management--shared-ltm-environment&globals=developerMode:on;theme:${theme}`);
      const trigger = page.getByRole("button", {name: "Run controls", exact: true});
      await trigger.focus(); await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", {name: "Run controls", exact: true});
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", {name: "Step next activity", exact: true})).toHaveCount(0);
      await expect(dialog.getByRole("combobox", {name: "Speed", exact: true})).toHaveCount(0);
      await expect(dialog.getByRole("button", {name: "Resume simulation", exact: true})).toBeVisible();
      await expect(dialog.getByRole("combobox", {name: "Run control flight", exact: true})).toBeVisible();
      await page.screenshot({path: info.outputPath(`operations-controls-${theme}-320.png`),fullPage:true});
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.keyboard.press("Escape"); await expect(dialog).toBeHidden(); await expect(trigger).toBeFocused();
      await page.goto(`${catalog.origin}/iframe.html?id=app-lab-run-management--facilitator&globals=developerMode:on;theme:${theme}`);
      const scenarioTrigger=page.getByRole("button",{name:"Run controls",exact:true});
      await scenarioTrigger.focus();await scenarioTrigger.press("Enter");
      const scenarioDialog=page.getByRole("dialog",{name:"Run controls",exact:true});
      await expect(scenarioDialog.getByRole("button",{name:"Step next activity",exact:true})).toBeVisible();
      await expect(scenarioDialog.getByRole("combobox",{name:"Speed",exact:true})).toBeVisible();
      await expect(scenarioDialog.getByRole("button",{name:"Advance and pause",exact:true})).toBeVisible();
      await page.screenshot({path:info.outputPath(`scenario-controls-${theme}-320.png`),fullPage:true});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.keyboard.press("Escape");await expect(scenarioDialog).toBeHidden();await expect(scenarioTrigger).toBeFocused();
      for(const story of ["running","paused","maintenance","scheduler-fault","pending","unavailable","scoped-read"]) {
        await page.goto(`${catalog.origin}/iframe.html?id=app-runtime-environment-health--${story}&globals=developerMode:on;theme:${theme}`);
        const health=page.getByRole("region",{name:"Environment health",exact:true});await expect(health).toBeVisible();
        if(story==="pending")await expect(page.getByRole("button",{name:"Refresh environment health",exact:true})).toBeDisabled();
        else {const refresh=health.getByRole("button",{name:"Refresh environment health",exact:true});await expect(refresh).toBeEnabled();await refresh.focus();await expect(refresh).toBeFocused();await refresh.press("Enter");}
        await page.screenshot({path:info.outputPath(`health-${story}-${theme}-320.png`),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      }
      await page.goto(`${catalog.origin}/iframe.html?id=app-home-tasks--shared-ltm-environment&globals=developerMode:on;theme:${theme}`);await expect(page.getByRole("region",{name:"Environment health",exact:true})).toContainText("Committed simulation time");await page.screenshot({path:info.outputPath(`shared-home-${theme}-320.png`),fullPage:true});
      for(const carrier of ["lab","ltm"]){
        await page.goto(`${catalog.origin}/iframe.html?id=app-passenger-desk-tasks--${carrier}-virtual-pass&globals=developerMode:on;theme:${theme}`);
        await page.getByRole("region",{name:"Passenger list",exact:true}).getByRole("button",{name:"Avery Example",exact:true}).click();
        const pass=page.getByRole("region",{name:"Boarding pass for Avery Example",exact:true});
        await expect(pass.getByText(`${carrier==="lab"?"LAB AIR":"LTM"} · SYNTHETIC PASS`,{exact:true})).toBeVisible();
        const token=pass.getByRole("textbox",{name:"Virtual boarding pass token",exact:true});await token.focus();await expect(token).toBeFocused();
        await page.screenshot({path:info.outputPath(`${carrier}-virtual-pass-${theme}-320.png`),fullPage:true});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      }
    }
    expect(unexpected).toEqual([]);expect(errors).toEqual([]);
  } finally {await catalog.close();}
});
test("selected Operations exposes its exact synthetic clock basis and environment health", async ({page}, info) => {
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), operations=file.ltm.resources.workspaces.operations;
  const identity=await login(page,"ltm.desk"); await page.goto(`/app/workspaces/${operations.workspaceId}/home`);
  await page.getByRole("button",{name:"Open shared Operations",exact:true}).click();
  await expect(page).toHaveURL(/runId=[a-f0-9-]{36}$/);
  const runId=new URL(page.url()).searchParams.get("runId")!,reply=await page.request.get(`${root}/environments/${operations.environmentId}/health?runId=${runId}`);
  expect(reply.status()).toBe(200);const observation=environmentHealthSchema.parse(await reply.json());
  expect(observation).toMatchObject({environmentId:operations.environmentId,workspaceId:operations.workspaceId,runId,bindingGeneration:1,clock:{basis:"committed-simulation",speed:1},generation:{availability:"unavailable"},observedFlights:{futureLegs:3}});
  expect(observation.clock.simulationMinusWallMs).toBe(Date.parse(observation.clock.simulationTime)-Date.parse(observation.clock.observedWallTime));
  await info.attach("exact-operations-health-observation",{body:JSON.stringify({identity:identity.identity,observation}),contentType:"application/json"});
  const health=page.getByRole("region",{name:"Environment health",exact:true});
  await expect(health).toBeVisible();
  await expect(health).toContainText("Committed simulation time");
  await expect(health).toContainText("Wall time offset");
  await expect(health).toContainText("Rolling generation unavailable");
  await expect(health.getByRole("button",{name:"Refresh environment health",exact:true})).toBeEnabled();
  await page.screenshot({path:info.outputPath("exact-operations-health.png"),fullPage:true});
});

test("a named BOS observer reads the exact inbound LTM movement without JFK departure servicing",async({page,browser},info)=>{
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),operations=file.ltm.resources.workspaces.operations;
  const initializing=await browser.newContext();const facilitator=await initializing.newPage();await login(facilitator,"ltm.facilitator");await facilitator.goto(`/app/workspaces/${operations.workspaceId}/home`);await facilitator.getByRole("button",{name:"Open shared Operations",exact:true}).click();await expect(facilitator).toHaveURL(/runId=[a-f0-9-]{36}$/);const runId=new URL(facilitator.url()).searchParams.get("runId")!;await initializing.close();
  const identity=await login(page,"ltm.observer"),runList=await page.request.get(`/api/v1/app/workspaces/${operations.workspaceId}/station-board/runs`);expect(runList.status()).toBe(200);expect(productStationRunsSchema.parse(await runList.json()).runs.map(row=>row.runId)).toContain(runId);
  const stationRoot=`/api/v1/app/workspaces/${operations.workspaceId}/station-board`,query={runId,station:"BOS",date:"2026-10-04",direction:"arrivals"};
  const reply=await page.request.get(`${stationRoot}?${new URLSearchParams(query)}`);expect(reply.status()).toBe(200);const board=stationBoardEnvelopeSchema.parse(await reply.json()),main=board.rows.find(row=>row.flight.operatingCarrier==="LTM"&&row.flight.operatingFlightNumber==="102"&&row.flight.originDate==="2026-10-04")!;
  expect(main).toMatchObject({direction:"arrivals",flight:{departureStation:"JFK",arrivalStation:"BOS"},movement:{semantics:"gate",actual:null},workflows:{gate:false,lobby:false}});
  await page.goto(`/app/workspaces/${operations.workspaceId}/station-board?runId=${runId}`);await expect(page.getByRole("heading",{name:"Station Board",exact:true,level:1})).toBeVisible();
  await chooseOwned(page,"Station","BOS");await chooseOwned(page,"Direction","Arrivals");await page.getByLabel("Station date",{exact:true}).fill("2026-10-04");await page.getByRole("button",{name:"Get flights",exact:true}).click();
  const flight=page.getByRole("table",{name:"Arrivals",exact:true}).getByRole("button",{name:"LTM102",exact:true});await flight.click();const details=page.getByRole("dialog",{name:"LTM102 · Flight details",exact:true});
  await expect(details).toContainText("Viewing an arrival does not grant departure or passenger authority.");await expect(details.getByRole("button",{name:/Open Lobby|Open Gate/})).toHaveCount(0);await expect(details).toContainText(main.reference.externalId);
  const denied=await page.request.get(`${stationRoot}?${new URLSearchParams({...query,station:"JFK",direction:"departures"})}`);expect(denied.status()).toBe(403);
  const command=commandEnvelopeSchema.parse({operationId:randomUUID(),command:"boardPassenger",workstationId:"unregistered-observer-desk",expected:{passengerLegRevision:1,documentRevision:1,readerBindingRevision:1},payload:{flightLegId:main.reference.externalId,readerId:"unregistered-observer-reader",token:"synthetic-no-issuance"}});
  const deniedWork=await page.request.post(`${root}/runs/${runId}/commands`,{headers:{Origin:new URL(page.url()).origin,"X-CSRF-Token":identity.csrfToken},data:command});expect(deniedWork.status()).toBe(403);
  await page.screenshot({path:info.outputPath("bos-inbound-observation-no-origin-work.png"),fullPage:true});await page.keyboard.press("Escape");await expect(flight).toBeFocused();
  await info.attach("bounded-named-bos-observation-and-origin-denials",{body:JSON.stringify({identity:identity.identity,board,command,denied:await denied.json(),deniedWork:await deniedWork.json()}),contentType:"application/json"});
});

test("named Fields preview is separately denied granted read back and revoked for the selected LTM graph",async({page,browser},info)=>{
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),operations=file.ltm.resources.workspaces.operations,identity=await login(page,"ltm.desk");
  await page.goto(`/app/workspaces/${operations.workspaceId}/home`);await page.getByRole("button",{name:"Open shared Operations",exact:true}).click();await expect(page).toHaveURL(/runId=[a-f0-9-]{36}$/);const runId=new URL(page.url()).searchParams.get("runId")!;
  const fieldsRoot=`${root}/platform/workspaces/${operations.workspaceId}/customer-schema`,queryUrl=`${fieldsRoot}/query?${new URLSearchParams({runId,namespace:`synthetic:${runId}`})}`,headers={Origin:new URL(page.url()).origin,"X-CSRF-Token":identity.csrfToken};
  const query=(kind:CanonicalKind,cursor?:string)=>({contractVersion:1,kind,fields:{required:[],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]},...(cursor?{cursor}:{})});
  const denied=await page.request.post(queryUrl,{headers,data:query("flightLeg")});expect(denied.status()).toBe(403);
  const adminContext=await browser.newContext(),admin=await adminContext.newPage(),facilitatorContext=await browser.newContext();
  try{
    const lab=await facilitatorContext.newPage();await login(lab,"ltm.facilitator");await lab.goto(`/app/workspaces/${operations.workspaceId}/lab?runId=${runId}`);
    await chooseOwned(lab,"Lab workstation station","JFK · New York John F. Kennedy");await lab.getByRole("button",{name:"Use this station",exact:true}).click();
    await lab.getByRole("button",{name:"Run controls",exact:true}).click();
    const pauseReply=lab.waitForResponse(reply=>new URL(reply.url()).pathname===`${root}/lab/runs/${runId}/commands`&&reply.request().postDataJSON().command==="pause");
    await lab.getByRole("button",{name:"Pause simulation",exact:true}).click();const pause=receiptSchema.parse(await (await pauseReply).json());expect(pause.outcome.status).toBe("committed");
    const observe=async()=>snapshotSchema.parse(await (await page.request.get(`${root}/runs/${runId}/snapshot`)).json());
    await expect.poll(async()=>(await observe()).state.printJobs.filter(job=>job.state==="pending").length).toBe(0);const boundedBefore=await observe();expect(boundedBefore.clock.state).toBe("paused");
    const adminIdentity=await login(admin,"ltm.administrator"),adminHeaders={Origin:new URL(admin.url()).origin,"X-CSRF-Token":adminIdentity.csrfToken};
    const posted=await admin.request.post(fieldsRoot+"/grants?namespace=synthetic:catalog",{headers:adminHeaders,data:{actorId:identity.identity.actorId,permissions:["schema.preview"],airlines:["LTM"],stations:["JFK","BOS"]}});expect(posted.status()).toBe(201);const grant=schemaGrantSchema.parse(await posted.json());
    const readback=schemaGrantListSchema.parse(await (await admin.request.get(fieldsRoot+"/grants?namespace=synthetic:catalog")).json());expect(readback.grants).toContainEqual(grant);
    const records:CanonicalRecord[]=[];for(const kind of ["flightLeg","passengerLeg","passenger","reservation","itinerarySegment","entitlement","seat","acceptance","document","output","bag","loading","boarding","closeout"] as const){let cursor:string|undefined;do{const reply=await page.request.post(queryUrl,{headers,data:query(kind,cursor)});expect(reply.status()).toBe(200);const projection=customerProjectionSchema.parse(await reply.json());records.push(...projection.records.map(row=>row.record));cursor=projection.nextCursor??undefined;}while(cursor);}
    const boundedAfter=await observe();expect(boundedAfter.cursor).toEqual(boundedBefore.cursor);expect(boundedAfter.clock.simulationTime).toBe(boundedBefore.clock.simulationTime);expect(boundedAfter.state.printJobs).toEqual(boundedBefore.state.printJobs);
    expect(records.every(record=>record.tenantId===file.ltm.resources.tenantId&&record.namespace===`synthetic:${runId}`&&record.scope.airline==="LTM"&&["JFK","BOS"].includes(record.scope.station))).toBe(true);
    const main=records.find(record=>record.kind==="flightLeg"&&record.data.operatingCarrier==="LTM"&&record.data.operatingFlightNumber==="102"&&record.data.originDate==="2026-10-04")!;expect(main.kind).toBe("flightLeg");if(main.kind!=="flightLeg")throw Error("A real exact dated flight is required.");expect(main.data).toMatchObject({departureStation:"JFK",arrivalStation:"BOS",gate:"B12"});
    const legs=records.filter(record=>record.kind==="passengerLeg"&&record.relationships.operatingLegId?.id===main.id),legIds=new Set(legs.map(row=>row.id));expect(legs).toHaveLength(96);
    expect(records.filter(record=>record.kind==="acceptance"&&record.data.status==="accepted"&&legIds.has(record.relationships.passengerLegId?.id??""))).toHaveLength(56);expect(records.filter(record=>record.kind==="bag"&&record.data.acceptanceStatus==="accepted"&&legIds.has(record.relationships.passengerLegId?.id??""))).toHaveLength(48);
    const revoked=await admin.request.delete(`${fieldsRoot}/grants/${identity.identity.actorId}?namespace=synthetic:catalog`,{headers:adminHeaders});expect(revoked.status()).toBe(200);expect(await revoked.json()).toEqual({status:"revoked"});expect(schemaGrantListSchema.parse(await (await admin.request.get(fieldsRoot+"/grants?namespace=synthetic:catalog")).json()).grants.find(row=>row.actorId===identity.identity.actorId)).toMatchObject({revoked:1,version:2});expect((await page.request.post(queryUrl,{headers,data:query("flightLeg")})).status()).toBe(403);
    await info.attach("initial-typed-ltm-graph-separate-preview-grant-and-revocation",{body:JSON.stringify({identity:identity.identity,denied:await denied.json(),grant,readback,records,pause,boundedBefore,boundedAfter}),contentType:"application/json"});
  }finally{await adminContext.close();await facilitatorContext.close();}
});

test("late old health cannot replace a newer exact Scenario or its draft and focus", async ({page},info)=>{
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),scenario=file.ltm.resources.workspaces.scenarios;
  const identity=await login(page,"ltm.facilitator"),headers={Origin:new URL(page.url()).origin,"X-CSRF-Token":identity.csrfToken};
  async function create(preset:"normal"|"empty-lab") {const reply=await page.request.post(root+"/runs",{headers,data:{workspaceId:scenario.workspaceId,kind:"staff",preset}});expect(reply.status()).toBe(201);return snapshotSchema.parse(await reply.json());}
  const older=await create("normal"),newer=await create("empty-lab");
  const oldResponse=Promise.withResolvers<ReturnType<typeof environmentHealthSchema.parse>>(),released=Promise.withResolvers<void>(),settled=Promise.withResolvers<void>();
  await page.route(url=>url.pathname===`${root}/environments/${scenario.environmentId}/health`&&url.searchParams.get("runId")===older.runId,async route=>{
    try {const reply=await route.fetch();expect(reply.status()).toBe(200);oldResponse.resolve(environmentHealthSchema.parse(await reply.json()));await released.promise;await route.fulfill({response:reply}).catch(()=>{});}finally{settled.resolve();}
  },{times:1});
  try {
    await page.goto(`/app/workspaces/${scenario.workspaceId}/home?runId=${older.runId}`);
    const admitted=await oldResponse.promise;expect(admitted).toMatchObject({environmentId:scenario.environmentId,runId:older.runId,observedFlights:{futureLegs:3}});
    await chooseOwned(page,"Operating run",`Empty Lab · ${newer.runId.slice(0,8)} · Active`);
    await expect(page).toHaveURL(new RegExp(`runId=${newer.runId}`));
    const health=page.getByRole("region",{name:"Environment health",exact:true});
    await expect(health).toContainText(`Execution ${newer.runId.slice(0,8)} · Generation 2`);
    await expect(health.getByText("Future estimated departures",{exact:true}).locator("..")).toContainText("0");
    const draft=page.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true});await draft.fill("Newer unsubmitted LTM draft");await draft.focus();
    released.resolve();await settled.promise;await page.unrouteAll({behavior:"wait"});
    await expect(health).toContainText(`Execution ${newer.runId.slice(0,8)} · Generation 2`);await expect(health).not.toContainText(older.runId.slice(0,8));
    await expect(health.getByText("Future estimated departures",{exact:true}).locator("..")).toContainText("0");await expect(draft).toHaveValue("Newer unsubmitted LTM draft");await expect(draft).toBeFocused();
    const current=environmentHealthSchema.parse(await (await page.request.get(`${root}/environments/${scenario.environmentId}/health?runId=${newer.runId}`)).json());
    await info.attach("held-old-and-current-exact-health",{body:JSON.stringify({identity:identity.identity,older,newer,admitted,current,url:page.url(),query:{environmentId:scenario.environmentId,runId:older.runId},draft:"Newer unsubmitted LTM draft"}),contentType:"application/json"});
    await page.screenshot({path:info.outputPath("newer-scenario-health-draft.png"),fullPage:true});
  } finally {released.resolve();await page.unrouteAll({behavior:"wait"});}
});
test("participation withdrawal hides pending health and releasing its old reply cannot disclose it",async({page,browser},info)=>{
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),operations=file.ltm.resources.workspaces.operations;
  await login(page,"ltm.desk");await page.goto(`/app/workspaces/${operations.workspaceId}/home`);await page.getByRole("button",{name:"Open shared Operations",exact:true}).click();
  const health=page.getByRole("region",{name:"Environment health",exact:true});await expect(health.getByRole("button",{name:"Refresh environment health",exact:true})).toBeEnabled();
  const runId=new URL(page.url()).searchParams.get("runId")!,captured=Promise.withResolvers<ReturnType<typeof environmentHealthSchema.parse>>(),released=Promise.withResolvers<void>(),settled=Promise.withResolvers<void>();
  await page.route(url=>url.pathname===`${root}/environments/${operations.environmentId}/health`&&url.searchParams.get("runId")===runId,async route=>{
    try{const reply=await route.fetch();expect(reply.status()).toBe(200);captured.resolve(environmentHealthSchema.parse(await reply.json()));await released.promise;await route.fulfill({response:reply}).catch(()=>{});}finally{settled.resolve();}
  },{times:1});
  const administration=await browser.newContext(),admin=await administration.newPage();
  try{
    await health.getByRole("button",{name:"Refresh environment health",exact:true}).click();const admitted=await captured.promise;
    const identity=await login(admin,"ltm.administrator"),headers={Origin:new URL(admin.url()).origin,"X-CSRF-Token":identity.csrfToken},control=file.administrationAgent;
    expect((await admin.request.post(control.controlOrigin+"/proposal",{headers:{Authorization:`Bearer ${control.controlToken}`},data:{intents:[{kind:"environment-participation",workspace:operations.workspaceId,account:"ltm.desk",role:"airport-agent",revoked:true}]}})).status()).toBe(204);
    const planned=await admin.request.post(root+"/platform/agent-tasks",{headers,data:{requestId:randomUUID(),installationId:control.installationId,goal:"Withdraw exact desk participation during a pending health read."}});expect(planned.status()).toBe(201);const task=await planned.json();expect(task.status).toBe("awaiting-approval");
    const approval=await admin.request.post(`${root}/platform/agent-tasks/${task.id}/approve`,{headers,data:{requestId:randomUUID(),expectedRevision:task.revision,planDigest:task.planDigest}});expect(approval.status()).toBe(200);
    const approved=await approval.json();const executed=await admin.request.post(`${root}/platform/agent-tasks/${task.id}/execute`,{headers,data:{expectedRevision:approved.revision,planDigest:task.planDigest,secrets:[]}});expect(executed.status()).toBe(200);const execution=await executed.json();
    await expect(page.getByRole("region",{name:"Operating context",exact:true})).toHaveCount(0);await expect(health).toHaveCount(0);
    released.resolve();await settled.promise;await page.unrouteAll({behavior:"wait"});
    await expect(health).toHaveCount(0);await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).toHaveCount(0);await expect(page.getByText(runId.slice(0,8),{exact:false})).toHaveCount(0);
    const denied=await page.request.get(`${root}/environments/${operations.environmentId}/health?runId=${runId}`);expect(denied.status()).toBe(403);expect(await denied.json()).not.toHaveProperty("clock");
    await info.attach("pending-authorized-health-and-current-denial",{body:JSON.stringify({admitted,deniedStatus:denied.status(),selected:{environmentId:operations.environmentId,runId},administrator:identity.identity,task,approved,execution}),contentType:"application/json"});
    await page.screenshot({path:info.outputPath("withdrawn-pending-health.png"),fullPage:true});
  }finally{released.resolve();await page.unrouteAll({behavior:"wait"});await administration.close();}
});
