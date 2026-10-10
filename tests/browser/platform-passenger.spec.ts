import { readFile as readFixtureConfig, writeFile as writeFixtureConfig } from "node:fs/promises";
import { test, expect, type Page, type Request, type Response, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { commandEnvelopeSchema, originalRunResultSchema, productModuleAdmissionSchema, receiptSchema } from "@airline/contracts";
import { chooseOwned, nativeHomeFixture, nativeOperating, openHomeRun, currentNativeRun } from "./support/product-home.js";

type HeldReplyEvent = { event: string; at: number; released: boolean; status?: number };

async function holdReply<T>(page: Page, options: {
  matchesUrl: (url: URL) => boolean;
  matchesRequest: (request: Request) => boolean;
  decode: (value: unknown) => T;
  eventSink: (event: HeldReplyEvent) => void;
  errors: { premature: string; beforeCapture: string; beforeDelivery: string };
}) {
  function deferred<Value>() { let resolve!: (value: Value) => void, reject!: (failure: unknown) => void; const promise = new Promise<Value>((yes, no) => { resolve = yes; reject = no; }); void promise.catch(() => {}); return { promise, resolve, reject }; }
  const started = deferred<T>(), gate = deferred<void>(), delivered = deferred<void>();
  let claimed = false, released = false, closed = false, premature = false, captured: Request | null = null;
  const record = (event: string, status?: number) => options.eventSink({ event, at: Date.now(), released, status });
  const observe = (response: Response) => { if (response.request() !== captured) return; record("exact-browser-response", response.status()); if (!released) { premature = true; started.reject(Error(options.errors.premature)); } };
  const abandon = () => { closed = true; record("page-closed"); gate.resolve(); if (!claimed) { started.reject(Error(options.errors.beforeCapture)); delivered.reject(Error(options.errors.beforeCapture)); } };
  const handler = async (route: Route) => {
    if (claimed || !options.matchesRequest(route.request())) { await route.fallback(); return; } claimed = true; captured = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(200); const body = options.decode(JSON.parse(bytes.toString()));
      record("native-response-fetched", response.status()); started.resolve(body); await gate.promise; if (closed) throw Error(options.errors.beforeDelivery);
      record("delivery-attempt"); await route.fulfill({ response, body: bytes }); const received = await captured.response(); expect(received).not.toBeNull(); expect(await received!.finished()).toBeNull(); expect(premature).toBe(false); delivered.resolve();
    } catch (failure) { started.reject(failure); delivered.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(options.matchesUrl, handler).catch(() => {}); page.off("response", observe); page.off("close", abandon); record("owner-cleanup"); }
  };
  const release = (event: "caller-release" | "cleanup-release" = "caller-release") => { if (!released) { released = true; record(event); gate.resolve(); } };
  page.on("response", observe); page.once("close", abandon); await page.route(options.matchesUrl, handler);
  return {
    started: started.promise, delivered: delivered.promise, release, record, valid: () => !premature, claimed: () => claimed, premature: () => premature,
    close: async (releaseEvent: "caller-release" | "cleanup-release" = "cleanup-release") => { release(releaseEvent); if (claimed) await delivered.promise.catch(() => {}); await page.unroute(options.matchesUrl, handler).catch(() => {}); page.off("response", observe); page.off("close", abandon); },
  };
}

type CommandTerminal = { operationId: string; event: "requestfinished" | "requestfailed"; at: number; failureText: string | null };

function observeCommandTerminals(page: Page) {
  type Captured = { operationId: string; request: Request; promise: Promise<CommandTerminal>; resolve: (value: CommandTerminal) => void; reject: (failure: unknown) => void };
  const requests = new Map<Request, Captured>(), operations = new Map<string, Captured>();
  let disposed = false;
  const terminal = (event: CommandTerminal["event"]) => (request: Request) => {
    const captured = requests.get(request); if (!captured) return; requests.delete(request);
    captured.resolve({ operationId: captured.operationId, event, at: Date.now(), failureText: request.failure()?.errorText ?? null });
  };
  const finished = terminal("requestfinished"), failed = terminal("requestfailed");
  const dispose = (failure: Error) => {
    if (disposed) return; disposed = true; page.off("requestfinished", finished); page.off("requestfailed", failed); page.off("close", closed);
    for (const captured of requests.values()) captured.reject(failure); requests.clear();
  };
  const closed = () => dispose(Error("Page closed before the captured command reached its terminal event."));
  page.on("requestfinished", finished); page.on("requestfailed", failed); page.once("close", closed);
  return {
    capture(request: Request, operationId: string) {
      if (disposed) throw Error("The command terminal observer has been disposed.");
      if (operations.has(operationId)) throw Error("The submitted operation must identify exactly one captured browser Request.");
      const captured = { ...Promise.withResolvers<CommandTerminal>(), request, operationId }; void captured.promise.catch(() => {});
      requests.set(request, captured); operations.set(operationId, captured);
    },
    async wait(operationId: string) {
      const captured = operations.get(operationId); if (!captured) throw Error("The exact submitted command Request must be captured before its original lookup.");
      const observed = await captured.promise, response = await captured.request.response();
      return { ...observed, status: response?.status() ?? null };
    },
    dispose: () => dispose(Error("The command terminal observer was disposed before its captured request completed.")),
  };
}

test("the admitted named Passenger Overview renders exact party facts and independent traveller selection", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId);
  const maya = before.state.passengers.find(person => person.id === "pax-001")!;
  const reservation = before.state.reservations.find(row => row.id === maya.reservationId)!;
  const legs = before.state.passengerLegs.filter(leg => reservation.passengerIds.includes(leg.passengerId) && leg.flightLegId === "leg-102-20261004");
  expect(legs).toHaveLength(2);
  const admitted = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/passenger-desk`);
  expect(admitted.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admitted.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  for (const leg of legs) {
    const person = before.state.passengers.find(candidate => candidate.id === leg.passengerId)!;
    const name = `${person.givenName} ${person.familyName}`;
    const row = roster.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
    await expect(row).toContainText(reservation.locator);
    await expect(row).toContainText(leg.accepted ? "Accepted" : "Not accepted");
    await expect(row).toContainText(before.state.coupons.find(coupon => coupon.id === leg.couponId)!.cabin);
    await expect(row.getByRole("checkbox", { name: `Select ${name}`, exact: true })).toBeChecked();
  }
  await roster.getByRole("checkbox", { name: "Select Maya Rios", exact: true }).uncheck();
  const noah = before.state.passengers.find(person => person.id === "pax-002")!;
  const noahName = `${noah.givenName} ${noah.familyName}`;
  await roster.getByRole("button", { name: noahName, exact: true }).click();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(noahName);
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeVisible();
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs).toEqual(before.state.passengerLegs);
  expect(after.state.seats).toEqual(before.state.seats);
  expect(after.state.audit).toEqual(before.state.audit);
  await page.screenshot({ path: info.outputPath("native-passenger-overview.png"), fullPage: true });
});

test("Passenger freezes each check-in original and keeps an unattempted sibling through reload and exact recovery", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const current = await currentNativeRun(page, fixture.run.runId), leg = current.state.passengerLegs.find(row => row.id === id)!;
    const seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(current.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } });
    expect(reply.status()).toBe(200); expect(receiptSchema.parse(await reply.json()).outcome.status).toBe("committed");
  }
  const fault = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "loseNextReply", workstationId: workstation.workstationId, expected: {}, payload: { workstationId: workstation.workstationId } } });
  expect(fault.status()).toBe(200); expect(receiptSchema.parse(await fault.json()).outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), maya = before.state.passengers.find(row => row.id === "pax-001")!, noah = before.state.passengers.find(row => row.id === "pax-002")!;
  const names = [maya, noah].map(row => `${row.givenName} ${row.familyName}`), reservation = before.state.reservations.find(row => row.id === maya.reservationId)!;
  const frozen = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  expect(frozen.map(row => [row.accepted, row.hold, row.seat])).toEqual([[false, null, "20A"], [false, null, "20B"]]);
  const originals: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") {
      const envelope = commandEnvelopeSchema.parse(request.postDataJSON());
      if (envelope.command === "checkIn") originals.push(envelope);
    }
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  const submit = page.getByRole("button", { name: "Check in 2 selected travellers", exact: true });
  await expect(submit).toBeEnabled();
  await submit.click();
  const results = page.getByRole("status", { name: "Party check-in results", exact: true });
  const mayaResult = results.getByRole("group", { name: `Check-in result for ${names[0]}`, exact: true });
  const noahResult = results.getByRole("group", { name: `Check-in result for ${names[1]}`, exact: true });
  await expect(mayaResult).toContainText("Unconfirmed"); await expect(noahResult).toContainText("Not attempted");
  expect(originals).toHaveLength(1);
  expect(originals[0]).toMatchObject({ command: "checkIn", workstationId: workstation.workstationId, expected: { passengerLegRevision: frozen[0]!.revision }, payload: { passengerLegId: frozen[0]!.id } });
  await expect(mayaResult).toContainText(originals[0]!.operationId);
  const committed = await currentNativeRun(page, fixture.run.runId);
  expect(frozen.map(row => committed.state.passengerLegs.find(candidate => candidate.id === row.id)!.accepted)).toEqual([true, false]);
  expect(committed.state.passengerLegs.find(row => row.id === frozen[1]!.id)).toEqual(frozen[1]);
  expect(committed.state.boardingDocuments.filter(row => row.passengerLegId === frozen[0]!.id)).toHaveLength(1);
  expect(committed.state.boardingDocuments.filter(row => row.passengerLegId === frozen[1]!.id)).toHaveLength(0);
  expect(committed.state.audit.filter(row => row.command === "checkIn").map(row => row.operationId)).toEqual([originals[0]!.operationId]);
  expect(committed.state.printJobs).toEqual(before.state.printJobs); expect(committed.state.bags).toEqual(before.state.bags);
  const retained = await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage)));
  for (const forbidden of [...names, fixture.headers["X-CSRF-Token"]]) expect(retained).not.toContain(forbidden);
  await page.reload();
  await expect(mayaResult).toContainText("Unconfirmed"); await expect(noahResult).toContainText("Not attempted");
  await expect(mayaResult).toContainText(originals[0]!.operationId);
  expect(originals).toHaveLength(1);
  await mayaResult.getByRole("button", { name: `Resolve original check-in for ${names[0]}`, exact: true }).click();
  await expect(mayaResult).toContainText("Completed"); await expect(noahResult).toContainText("Not attempted");
  expect(originals).toHaveLength(1);
  const recovered = await currentNativeRun(page, fixture.run.runId);
  expect(recovered.state.passengerLegs).toEqual(committed.state.passengerLegs); expect(recovered.state.boardingDocuments).toEqual(committed.state.boardingDocuments); expect(recovered.state.audit).toEqual(committed.state.audit);
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeEnabled();
  await page.screenshot({ path: info.outputPath("native-passenger-party-recovered.png"), fullPage: true });
});

test("Passenger Seats assigns the frozen original while a newer exact seat draft survives its returned receipt and task return", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId);
  const maya = before.state.passengers.find(row => row.id === "pax-001")!, reservation = before.state.reservations.find(row => row.id === maya.reservationId)!;
  const leg = before.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, flight = before.state.flights.find(row => row.id === leg.flightLegId)!;
  const layout = before.state.layouts.find(row => row.id === flight.layoutId)!, coupon = before.state.coupons.find(row => row.id === leg.couponId)!;
  const target = before.state.seats.find(row => row.flightLegId === flight.id && row.label === "20A")!, newer = before.state.seats.find(row => row.flightLegId === flight.id && row.label === "20C")!;
  const occupied = before.state.seats.find(row => row.flightLegId === flight.id && row.cabin === coupon.cabin && row.passengerLegId)!;
  const incompatible = before.state.seats.find(row => row.flightLegId === flight.id && row.cabin !== coupon.cabin)!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, hold: null, seat: null });
  expect([target, newer].map(row => [row.cabin, row.passengerLegId])).toEqual([[coupon.cabin, null], [coupon.cabin, null]]);
  expect(occupied).toBeTruthy(); expect(incompatible).toBeTruthy();
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, name = `${maya.givenName} ${maya.familyName}`;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  const originals: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") {
      const envelope = commandEnvelopeSchema.parse(request.postDataJSON());
      if (envelope.command === "assignSeat") originals.push(envelope);
    }
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  const seats = page.getByRole("tab", { name: "Seats", exact: true });
  await expect(seats).toBeVisible(); await seats.click();
  await expect(page).toHaveURL(new RegExp(`/passenger-desk/reservations/${reservation.id}/seats\\?runId=${fixture.run.runId}$`));
  const map = page.getByRole("region", { name: "Seat map", exact: true });
  await expect(map.getByRole("heading", { name: `Choose a seat for ${name}`, exact: true })).toBeVisible();
  await expect(map).toContainText(`Fictional ${layout.capacity}-seat layout`);
  for (const cabin of new Set(layout.seats.map(row => row.cabin))) await expect(map.getByRole("heading", { name: cabin, exact: true })).toBeVisible();
  await expect(map.getByRole("button", { name: `Seat ${occupied.label}, occupied`, exact: true })).toBeDisabled();
  await expect(map.getByRole("button", { name: `Seat ${incompatible.label}, ${incompatible.passengerLegId ? "occupied" : "free"}, different cabin`, exact: true })).toBeDisabled();
  const chooseTarget = map.getByRole("button", { name: `Seat ${target.label}, free`, exact: true }), chooseNewer = map.getByRole("button", { name: `Seat ${newer.label}, free`, exact: true });
  await expect(chooseTarget).toBeEnabled(); await chooseTarget.click();
  await expect(chooseTarget).toHaveAttribute("aria-pressed", "true");
  const returned = Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>(), release = Promise.withResolvers<void>();
  await page.route(url => url.pathname === root + "/commands", async route => {
    if (route.request().postDataJSON().command !== "assignSeat") { await route.continue(); return; }
    const response = await route.fetch(), bytes = await response.body();
    expect(response.status()).toBe(200);
    returned.resolve(receiptSchema.parse(JSON.parse(bytes.toString("utf8"))));
    await release.promise;
    await route.fulfill({ response, body: bytes }).catch(() => {});
  }, { times: 1 });
  let receipt: ReturnType<typeof receiptSchema.parse> | undefined;
  try {
    const reply = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "assignSeat");
    await map.getByRole("button", { name: `Assign ${target.label}`, exact: true }).click();
    receipt = await returned.promise;
    expect(receipt.outcome.status).toBe("committed");
    expect(originals).toHaveLength(1);
    expect(originals[0]).toEqual({ operationId: receipt.operationId, command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: target.revision }, payload: { passengerLegId: leg.id, seat: target.label } });
    await chooseNewer.click(); await expect(chooseNewer).toHaveAttribute("aria-pressed", "true");
    release.resolve(); expect((await reply).status()).toBe(200); await (await reply).finished();
    const feedback = map.getByRole("status", { name: `Seat assignment for ${name}`, exact: true });
    await expect(feedback).toContainText("Completed"); await expect(feedback).toContainText(`seat ${target.label}`); await expect(feedback).toContainText(receipt.operationId);
    await expect(chooseNewer).toHaveAttribute("aria-pressed", "true");
    await expect(map.getByRole("button", { name: `Assign ${newer.label}`, exact: true })).toBeEnabled();
  } finally { release.resolve(); }
  const applied = await currentNativeRun(page, fixture.run.runId);
  expect(applied.state.passengerLegs.find(row => row.id === leg.id)).toMatchObject({ seat: target.label, revision: leg.revision + 1, accepted: false, boarded: false });
  expect(applied.state.seats.find(row => row.id === target.id)).toMatchObject({ passengerLegId: leg.id, revision: target.revision + 1 });
  expect(applied.state.seats.find(row => row.id === newer.id)).toEqual(newer);
  expect(applied.state.passengerLegs.filter(row => row.id !== leg.id)).toEqual(before.state.passengerLegs.filter(row => row.id !== leg.id));
  expect(applied.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(applied.state.bags).toEqual(before.state.bags); expect(applied.state.printJobs).toEqual(before.state.printJobs);
  expect(applied.state.audit.filter(row => row.command === "assignSeat").map(row => row.operationId)).toEqual([originals[0]!.operationId]);
  const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${originals[0]!.operationId}`); expect(originalReply.status()).toBe(200);
  const original = originalRunResultSchema.parse(await originalReply.json());
  expect(original.envelope).toEqual(originals[0]); expect(original.receipt).toEqual(receipt);
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Home", exact: true, level: 1 })).toBeVisible();
  await page.goBack(); await expect(map).toBeVisible();
  await expect(chooseNewer).toHaveAttribute("aria-pressed", "true"); await expect(map.getByRole("button", { name: `Assign ${newer.label}`, exact: true })).toBeEnabled();
  expect(originals).toHaveLength(1);
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs).toEqual(applied.state.passengerLegs); expect(after.state.seats).toEqual(applied.state.seats); expect(after.state.audit).toEqual(applied.state.audit);
  await info.attach("native-seat-original-and-effects", { body: JSON.stringify({ runId: fixture.run.runId, original, before: { leg, target, newer }, after: { leg: after.state.passengerLegs.find(row => row.id === leg.id), target: after.state.seats.find(row => row.id === target.id), newer: after.state.seats.find(row => row.id === newer.id) }, assignSeatPosts: originals }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-passenger-seat-newer-draft.png"), fullPage: true });
});

test("Passenger hold modal keeps a newer reason while its lost original resolves once with current attributed evidence", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId), held = before.state.passengerLegs.find(row => row.id === "pax-003-leg-102")!;
  const person = before.state.passengers.find(row => row.id === held.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const coupon = before.state.coupons.find(row => row.id === held.couponId)!, seat = before.state.seats.find(row => row.flightLegId === held.flightLegId && row.label === held.seat)!;
  expect(held).toMatchObject({ accepted: false, boarded: false }); expect(held.hold).toBeTruthy(); expect(seat).toMatchObject({ cabin: coupon.cabin, passengerLegId: held.id });
  const name = `${person.givenName} ${person.familyName}`, root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  const holds: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], checkIns: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") {
      const envelope = commandEnvelopeSchema.parse(request.postDataJSON());
      if (envelope.command === "resolveHold") holds.push(envelope);
      if (envelope.command === "checkIn") checkIns.push(envelope);
    }
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  await roster.getByRole("button", { name, exact: true }).click();
  const inspector = page.getByRole("region", { name: "Active traveller", exact: true });
  await expect(inspector).toContainText(held.hold!.reason);
  const trigger = inspector.getByRole("button", { name: "Resolve review hold", exact: true });
  await expect(trigger).toBeEnabled(); await trigger.click();
  const modal = page.getByRole("dialog", { name: `Resolve review hold for ${name}`, exact: true }), reason = modal.getByRole("textbox", { name: "Resolution reason", exact: true });
  await expect(reason).toBeFocused(); await expect(reason).toHaveAttribute("maxlength", "500");
  await reason.press("Shift+Tab"); expect(await modal.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Tab"); expect(await modal.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape"); await expect(modal).toBeHidden(); await expect(trigger).toBeFocused();
  await trigger.click(); await expect(reason).toBeFocused();
  const submit = modal.getByRole("button", { name: "Resolve hold", exact: true });
  await reason.fill("   "); await expect(submit).toBeDisabled();
  await reason.fill(" ab "); await expect(submit).toBeDisabled(); expect(holds).toHaveLength(0);
  const overlong = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "resolveHold", workstationId: workstation.workstationId, expected: { passengerLegRevision: held.revision }, payload: { passengerLegId: held.id, reason: "x".repeat(501) } } });
  expect(overlong.status()).toBe(400);
  const untouched = await currentNativeRun(page, fixture.run.runId); expect(untouched.state.passengerLegs).toEqual(before.state.passengerLegs); expect(untouched.state.audit).toEqual(before.state.audit);
  await reason.fill("  Synthetic eligibility verified  "); await expect(submit).toBeEnabled();
  const returned = Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>(), release = Promise.withResolvers<void>();
  await page.route(url => url.pathname === root + "/commands", async route => {
    if (route.request().postDataJSON().command !== "resolveHold") { await route.continue(); return; }
    const response = await route.fetch(); expect(response.status()).toBe(200);
    returned.resolve(receiptSchema.parse(await response.json()));
    await release.promise;
    await route.abort("connectionreset").catch(() => {});
  }, { times: 1 });
  const newerReason = "Unsubmitted synthetic follow-up";
  let receipt: ReturnType<typeof receiptSchema.parse> | undefined;
  try {
    await submit.click(); receipt = await returned.promise; expect(receipt.outcome.status).toBe("committed");
    expect(holds).toHaveLength(1);
    expect(holds[0]).toEqual({ operationId: receipt.operationId, command: "resolveHold", workstationId: workstation.workstationId, expected: { passengerLegRevision: held.revision }, payload: { passengerLegId: held.id, reason: "Synthetic eligibility verified" } });
    await reason.fill(newerReason); release.resolve();
    const feedback = modal.getByRole("status", { name: `Hold resolution for ${name}`, exact: true });
    await expect(feedback).toContainText("Unconfirmed"); await expect(feedback).toContainText(receipt.operationId);
    const committed = await currentNativeRun(page, fixture.run.runId);
    expect(committed.state.passengerLegs.find(row => row.id === held.id)).toMatchObject({ hold: null, accepted: false, boarded: false, seat: held.seat, revision: held.revision + 1 });
    expect(committed.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(committed.state.seats).toEqual(before.state.seats);
    expect(committed.state.audit.filter(row => row.command === "resolveHold")).toMatchObject([{ operationId: receipt.operationId, actorId: fixture.actorId, actorKind: "employee", workstationId: workstation.workstationId, priorHold: held.hold }]);
    await feedback.getByRole("button", { name: `Resolve original hold for ${name}`, exact: true }).click();
    await expect(feedback).toContainText("Completed"); await expect(reason).toHaveValue(newerReason); await expect(modal).toBeVisible(); expect(holds).toHaveLength(1); expect(checkIns).toHaveLength(0);
    const recovered = await currentNativeRun(page, fixture.run.runId);
    expect(recovered.state.passengerLegs).toEqual(committed.state.passengerLegs); expect(recovered.state.audit).toEqual(committed.state.audit);
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${receipt.operationId}`); expect(originalReply.status()).toBe(200);
    const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(holds[0]); expect(original.receipt).toEqual(receipt);
    expect(await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage)))).not.toContain(newerReason);
    await reason.press("Escape"); await expect(modal).toBeHidden(); await expect(roster.getByRole("button", { name, exact: true })).toBeFocused();
    for (const leg of before.state.passengerLegs.filter(row => row.flightLegId === held.flightLegId && reservation.passengerIds.includes(row.passengerId))) {
      const person = before.state.passengers.find(row => row.id === leg.passengerId)!, checkbox = roster.getByRole("checkbox", { name: `Select ${person.givenName} ${person.familyName}`, exact: true });
      if (leg.id === held.id) await checkbox.check(); else await checkbox.uncheck();
    }
    await page.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click();
    await expect(page.getByRole("group", { name: `Check-in result for ${name}`, exact: true })).toContainText("Completed"); expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ command: "checkIn", workstationId: workstation.workstationId, expected: { passengerLegRevision: held.revision + 1 }, payload: { passengerLegId: held.id } });
    const accepted = await currentNativeRun(page, fixture.run.runId);
    expect(accepted.state.passengerLegs.find(row => row.id === held.id)).toMatchObject({ accepted: true, hold: null }); expect(accepted.state.boardingDocuments.filter(row => row.passengerLegId === held.id)).toHaveLength(1);
    expect(accepted.state.passengerLegs.filter(row => row.id !== held.id)).toEqual(before.state.passengerLegs.filter(row => row.id !== held.id));
    await info.attach("native-hold-original-and-effects", { body: JSON.stringify({ original, submitted: holds[0], before: held, committed: committed.state.passengerLegs.find(row => row.id === held.id), accepted: accepted.state.passengerLegs.find(row => row.id === held.id), holds, checkIns }), contentType: "application/json" });
  } finally { release.resolve(); }
  await page.screenshot({ path: info.outputPath("native-passenger-hold-recovered.png"), fullPage: true });
});

test("ready Passenger handoffs preserve exact flight or reservation context, roster facts and task scroll", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId), flight = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  const legs = before.state.passengerLegs.filter(row => row.flightLegId === flight.id);
  expect(legs.length).toBeGreaterThan(6);
  const nameFor = (passengerId: string) => { const person = before.state.passengers.find(row => row.id === passengerId)!; return `${person.givenName} ${person.familyName}`; };
  const names = legs.map(leg => nameFor(leg.passengerId));
  const admission = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/passenger-desk`);
  expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  const writes: string[] = [], legacy: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path === `${nativeOperating}/runs/${fixture.run.runId}/commands`) writes.push(path);
    if (/\/api\/v1\/(runs|platform|session)(\/|\?|$)/.test(path)) legacy.push(path);
  });
  await page.getByRole("row").filter({ hasText: flight.displayFlight }).getByRole("button", { name: "Lobby", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Choose a reservation · ${flight.displayFlight}`, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Flight and reservation context", exact: true })).toContainText(flight.departureLocalDate ?? flight.originDate);
  const handoff = page.getByRole("button", { name: "Open Passenger Desk", exact: true });
  await expect(handoff).toBeEnabled();
  await handoff.click();
  const base = `${new URL(page.url()).origin}/app/workspaces/${fixture.workspace.id}/passenger-desk`;
  await expect(page).toHaveURL(`${base}/flights/${flight.id}/overview?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  await expect(roster.getByRole("row")).toHaveCount(legs.length + 1);
  const rendered = await roster.getByRole("row").evaluateAll(rows => rows.slice(1).map(row => Array.from(row.querySelectorAll("td")).map(cell => cell.textContent?.trim() ?? "")));
  for (const [index, leg] of legs.entries()) {
    const person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
    expect(rendered[index]![1]).toContain(names[index]!); expect(rendered[index]![1]).toContain(reservation.locator);
    expect(rendered[index]!.slice(2)).toEqual([leg.seat ?? "—", leg.hold ? "Review hold" : leg.accepted ? "Accepted" : "Not accepted", before.state.coupons.find(row => row.id === leg.couponId)!.cabin, String(before.state.bags.filter(row => row.passengerLegId === leg.id).length), person.ssrs?.length ? "WCHR" : "—", leg.boarded ? "Boarded" : leg.accepted ? "Awaiting boarding" : "—"]);
  }
  const rowFor = (leg: typeof legs[number]) => roster.getByRole("row").filter({ has: page.locator(`[id="passenger-select-${leg.id}"]`) });
  for (const [index, leg] of legs.entries()) {
    const person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
    await expect(rowFor(leg)).toContainText(reservation.locator); await expect(rowFor(leg)).toContainText(names[index]!);
    await expect(rowFor(leg).getByRole("checkbox", { name: `Select ${names[index]}`, exact: true })).toHaveAttribute("id", `passenger-select-${leg.id}`);
  }
  const checkbox = rowFor(legs[0]!).getByRole("checkbox", { name: `Select ${names[0]}`, exact: true });
  await expect(checkbox).not.toBeChecked(); await checkbox.check();
  await rowFor(legs[1]!).getByRole("button", { name: names[1], exact: true }).click();
  await expect(rowFor(legs[1]!).getByRole("checkbox", { name: `Select ${names[1]}`, exact: true })).not.toBeChecked();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(names[1]!);
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeVisible();
  const filter = page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true });
  const firstPerson = before.state.passengers.find(row => row.id === legs[0]!.passengerId)!, firstPnr = before.state.reservations.find(row => row.id === firstPerson.reservationId)!;
  for (const query of [names[0]!, firstPnr.locator, legs.find(row => row.seat)!.seat!, "ZZ-NO-SYNTHETIC-MATCH"]) {
    const expected = legs.filter(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!; return `${person.givenName} ${person.familyName} ${reservation.locator} ${leg.seat ?? ""}`.toLowerCase().includes(query.toLowerCase()); });
    await filter.fill(query); await expect(roster.getByRole("row")).toHaveCount(expected.length + 1);
    await expect(page.getByText(`${expected.length} of ${legs.length} travellers`, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeVisible();
  }
  await expect(page.getByText("No travellers match this category or filter.", { exact: true })).toBeVisible(); await filter.fill("");
  const categories = [
    { label: "Accepted", count: legs.filter(row => row.accepted).length },
    { label: "Boarded", count: legs.filter(row => row.boarded).length },
    { label: "Accepted, not boarded", count: legs.filter(row => row.accepted && !row.boarded).length },
    { label: "Review holds", count: legs.filter(row => row.hold).length },
    { label: "Not accepted", count: legs.filter(row => !row.accepted).length },
    { label: "All passengers", count: legs.length },
  ];
  for (const category of categories) {
    await chooseOwned(page, "Passenger category", category.label); await expect(roster.getByRole("row")).toHaveCount(category.count + 1);
    await expect(page.getByText(`${category.count} of ${legs.length} travellers`, { exact: true })).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 400 });
  await roster.focus(); await page.keyboard.press("ArrowRight");
  await roster.evaluate(element => { element.scrollTop = element.scrollHeight - element.clientHeight; element.scrollLeft = element.scrollWidth - element.clientWidth; });
  await expect.poll(() => roster.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect.poll(() => roster.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  const scroll = await roster.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("tab", { name: "Seats", exact: true }).click();
  await expect(page).toHaveURL(`${base}/flights/${flight.id}/seats?runId=${fixture.run.runId}`);
  await expect(page.getByRole("combobox", { name: "Seat traveller", exact: true })).toContainText(names[1]!);
  await page.getByRole("combobox", { name: "Seat traveller", exact: true }).click();
  const choices = page.getByRole("option"), nativeChoice = legs.findIndex(leg => leg.id === legs[2]!.id);
  await expect(choices).toHaveCount(names.length);
  for (const [index, name] of names.entries()) await expect(choices.nth(index)).toHaveAccessibleName(name);
  await choices.nth(nativeChoice).click();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(names[2]!);
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(checkbox).toBeChecked(); await expect(rowFor(legs[2]!).getByRole("checkbox", { name: `Select ${names[2]}`, exact: true })).not.toBeChecked();
  await expect(rowFor(legs[2]!).getByRole("button", { name: names[2], exact: true })).toHaveAttribute("id", `passenger-traveller-${legs[2]!.id}`);
  await expect(rowFor(legs[2]!).getByRole("button", { name: names[2], exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => roster.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }))).toEqual(scroll);
  await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const documentFlow = () => page.evaluate(() => ({ documentHeight: document.documentElement.scrollHeight, flowBottom: Math.max(innerHeight, Math.ceil(document.body.getBoundingClientRect().bottom + scrollY)) }));
  const beforeCapture = await documentFlow();
  await page.screenshot({ path: info.outputPath("native-passenger-flight-short-dark.png"), fullPage: true });
  const afterCapture = await documentFlow();
  await info.attach("native-passenger-document-flow", { body: JSON.stringify({ beforeCapture, afterCapture }), contentType: "application/json" });
  expect(beforeCapture.documentHeight).toBeLessThanOrEqual(beforeCapture.flowBottom);
  expect(afterCapture.documentHeight).toBeLessThanOrEqual(afterCapture.flowBottom);
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Home", exact: true, level: 1 })).toBeVisible();
  await page.goto(`/app/workspaces/${fixture.workspace.id}/home/reservations/${firstPnr.id}/lobby?runId=${fixture.run.runId}`);
  const party = page.getByRole("group", { name: "Reservation travellers", exact: true });
  const partyLegs = legs.filter(row => firstPnr.passengerIds.includes(row.passengerId));
  expect(partyLegs.length).toBeGreaterThan(1);
  await party.getByRole("checkbox", { name: `Select ${nameFor(partyLegs[0]!.passengerId)}`, exact: true }).uncheck();
  await party.getByRole("button", { name: nameFor(partyLegs[1]!.passengerId), exact: true }).click();
  await handoff.click();
  await expect(page).toHaveURL(`${base}/reservations/${firstPnr.id}/overview?runId=${fixture.run.runId}`);
  await expect(roster.getByRole("row")).toHaveCount(partyLegs.length + 1);
  await expect(rowFor(partyLegs[0]!).getByRole("checkbox", { name: `Select ${nameFor(partyLegs[0]!.passengerId)}`, exact: true })).not.toBeChecked();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(nameFor(partyLegs[1]!.passengerId));
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/flights/missing-flight/overview?runId=${fixture.run.runId}`);
  await expect(page.getByText("Selected context unavailable", { exact: true })).toBeVisible(); await expect(roster).toHaveCount(0);
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.audit).toEqual(before.state.audit);
  expect(writes).toEqual([]); expect(legacy).toEqual([]);
  await info.attach("native-passenger-flight-observations", { body: JSON.stringify({ flight, displayedLegIds: legs.map(row => row.id), rendered, scroll, partyLegIds: partyLegs.map(row => row.id), writes, legacy }), contentType: "application/json" });
});

test("unsubmitted exact party intent survives reload in its chosen order without names, credentials or guessed resend", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, ownedReply = await page.request.get(root + "/workstations");
  expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), workstation = owned.workstations.find(row => row.mode === "lobby")!;
  expect(workstation).toBeTruthy();
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const current = await currentNativeRun(page, fixture.run.runId), leg = current.state.passengerLegs.find(row => row.id === id)!, seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(current.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } });
    expect(reply.status()).toBe(200); expect(receiptSchema.parse(await reply.json()).outcome.status).toBe("committed");
  }
  const before = await currentNativeRun(page, fixture.run.runId), maya = before.state.passengers.find(row => row.id === "pax-001")!, noah = before.state.passengers.find(row => row.id === "pax-002")!;
  const names = [maya, noah].map(row => `${row.givenName} ${row.familyName}`), reservation = before.state.reservations.find(row => row.id === maya.reservationId)!;
  const selected = ["pax-002-leg-102", "pax-001-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  expect(selected.map(row => [row.accepted, row.hold, row.seat])).toEqual([[false, null, "20B"], [false, null, "20A"]]);
  const submitted: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); if (envelope.command === "checkIn") submitted.push(envelope); } });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), mayaChoice = roster.getByRole("checkbox", { name: `Select ${names[0]}`, exact: true }), noahChoice = roster.getByRole("checkbox", { name: `Select ${names[1]}`, exact: true });
  await expect(mayaChoice).toBeChecked(); await expect(noahChoice).toBeChecked();
  await mayaChoice.uncheck(); await roster.getByRole("button", { name: names[0], exact: true }).click();
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeEnabled();
  const retainedSelection = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-passenger-intent-")));
  expect(retainedSelection).toHaveLength(1);
  await page.reload();
  await expect(mayaChoice).not.toBeChecked(); await expect(noahChoice).toBeChecked();
  expect(await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-passenger-intent-")))).toEqual(retainedSelection);
  expect(submitted).toEqual([]);
  const reloaded = await currentNativeRun(page, fixture.run.runId);
  expect(reloaded.state.passengerLegs).toEqual(before.state.passengerLegs); expect(reloaded.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(reloaded.state.audit).toEqual(before.state.audit);
  await mayaChoice.check();
  await expect(page.getByRole("button", { name: "Check in 2 selected travellers", exact: true })).toBeEnabled();
  await page.reload(); await expect(mayaChoice).toBeChecked(); await expect(noahChoice).toBeChecked();
  const retained = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-passenger-intent-")));
  expect(retained).toHaveLength(1);
  const bytes = JSON.stringify(retained); for (const forbidden of [...names, fixture.headers["X-CSRF-Token"]]) expect(bytes).not.toContain(forbidden);
  const fault = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "loseNextReply", workstationId: workstation.workstationId, expected: {}, payload: { workstationId: workstation.workstationId } } });
  expect(fault.status()).toBe(200); expect(receiptSchema.parse(await fault.json()).outcome.status).toBe("committed");
  await page.getByRole("button", { name: "Check in 2 selected travellers", exact: true }).click();
  const noahResult = page.getByRole("group", { name: `Check-in result for ${names[1]}`, exact: true }), mayaResult = page.getByRole("group", { name: `Check-in result for ${names[0]}`, exact: true });
  await expect(noahResult).toContainText("Unconfirmed"); await expect(mayaResult).toContainText("Not attempted");
  expect(submitted).toHaveLength(1); expect(submitted[0]).toMatchObject({ command: "checkIn", workstationId: workstation.workstationId, payload: { passengerLegId: selected[0]!.id }, expected: { passengerLegRevision: selected[0]!.revision } });
  const committed = await currentNativeRun(page, fixture.run.runId);
  expect(committed.state.passengerLegs.find(row => row.id === selected[0]!.id)!.accepted).toBe(true); expect(committed.state.passengerLegs.find(row => row.id === selected[1]!.id)).toEqual(selected[1]);
  expect(committed.state.boardingDocuments.filter(row => row.passengerLegId === selected[0]!.id)).toHaveLength(1); expect(committed.state.boardingDocuments.filter(row => row.passengerLegId === selected[1]!.id)).toHaveLength(0);
  await page.reload(); await expect(noahResult).toContainText("Unconfirmed"); await expect(mayaResult).toContainText("Not attempted"); expect(submitted).toHaveLength(1);
  await noahResult.getByRole("button", { name: `Resolve original check-in for ${names[1]}`, exact: true }).click();
  await expect(noahResult).toContainText("Completed"); await expect(mayaResult).toContainText("Not attempted"); expect(submitted).toHaveLength(1);
  await expect(noahChoice).not.toBeChecked(); await expect(mayaChoice).toBeChecked();
  const recovered = await currentNativeRun(page, fixture.run.runId); expect(recovered.state.passengerLegs).toEqual(committed.state.passengerLegs); expect(recovered.state.boardingDocuments).toEqual(committed.state.boardingDocuments); expect(recovered.state.audit).toEqual(committed.state.audit);
  const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${submitted[0]!.operationId}`); expect(originalReply.status()).toBe(200);
  const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(submitted[0]); expect(original.receipt.outcome.status).toBe("committed");
  await info.attach("native-party-retained-order-and-effects", { body: JSON.stringify({ submitted, frozen: selected, original, committed: committed.state.passengerLegs.filter(row => selected.some(target => target.id === row.id)), retained }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-passenger-retained-party-recovered.png"), fullPage: true });
});

test("a frozen mixed party retains each terminal outcome, exact order and deliberate successful deselection", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  const original = await currentNativeRun(page, fixture.run.runId), maya = original.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, target = original.state.seats.find(row => row.flightLegId === maya.flightLegId && row.label === "20A")!;
  expect(maya.accepted).toBe(false); expect(maya.hold).toBeNull(); expect(target.passengerLegId).toBeNull(); expect(target.cabin).toBe(original.state.coupons.find(row => row.id === maya.couponId)!.cabin);
  const assigned = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: maya.revision, targetSeatRevision: target.revision }, payload: { passengerLegId: maya.id, seat: target.label } } });
  expect(assigned.status()).toBe(200); expect(receiptSchema.parse(await assigned.json()).outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), targets = ["pax-003-leg-102", maya.id, "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  expect(targets[0]!.hold).not.toBeNull(); expect(targets[0]!.accepted).toBe(false); expect(targets[1]).toMatchObject({ accepted: false, hold: null, seat: "20A" }); expect(targets[2]).toMatchObject({ accepted: false, hold: null, seat: null });
  const names = targets.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return `${person.givenName} ${person.familyName}`; });
  expect(new Set(names).size).toBe(targets.length);
  const submitted: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], receipts: ReturnType<typeof receiptSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") submitted.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/flights/${maya.flightLegId}/overview?runId=${fixture.run.runId}`);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  const rowFor = (leg: typeof targets[number]) => roster.getByRole("row").filter({ has: page.locator(`[id="passenger-select-${leg.id}"]`) });
  for (const [index, target] of targets.entries()) { await expect(rowFor(target).getByRole("checkbox", { name: `Select ${names[index]}`, exact: true })).toHaveAttribute("id", `passenger-select-${target.id}`); await rowFor(target).getByRole("checkbox", { name: `Select ${names[index]}`, exact: true }).check(); }
  await rowFor(targets[2]!).getByRole("button", { name: names[2], exact: true }).click();
  await expect(page.getByRole("button", { name: "Check in 3 selected travellers", exact: true })).toBeEnabled();
  const finished = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().payload.passengerLegId === targets[2]!.id);
  await page.getByRole("button", { name: "Check in 3 selected travellers", exact: true }).click(); await (await finished).finished();
  const results = page.getByRole("status", { name: "Party check-in results", exact: true });
  await expect(results.getByRole("group")).toHaveCount(3);
  expect(await results.getByRole("group").evaluateAll(rows => rows.map(row => row.getAttribute("aria-label")))).toEqual(names.map(name => `Check-in result for ${name}`));
  for (const [index, name] of names.entries()) {
    const result = results.getByRole("group", { name: `Check-in result for ${name}`, exact: true });
    await expect(result).toContainText(index === 1 ? "Completed" : "Review required");
    const reply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${submitted[index]!.operationId}`); expect(reply.status()).toBe(200);
    const original = originalRunResultSchema.parse(await reply.json()); expect(original.envelope).toEqual(submitted[index]); receipts.push(original.receipt);
    await expect(result).toContainText(original.receipt.operationId);
    if (index === 1) await expect(rowFor(targets[index]!).getByRole("checkbox", { name: `Select ${name}`, exact: true })).not.toBeChecked();
    else await expect(rowFor(targets[index]!).getByRole("checkbox", { name: `Select ${name}`, exact: true })).toBeChecked();
  }
  expect(submitted).toHaveLength(3); expect(new Set(submitted.map(row => row.operationId)).size).toBe(3);
  for (const [index, envelope] of submitted.entries()) expect(envelope).toMatchObject({ command: "checkIn", workstationId: workstation.workstationId, payload: { passengerLegId: targets[index]!.id }, expected: { passengerLegRevision: targets[index]!.revision } });
  expect(receipts.map(row => row.outcome.code)).toEqual(["ELIGIBILITY_HOLD", "OK", "SEAT_REQUIRED"]);
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs.find(row => row.id === targets[0]!.id)).toEqual(targets[0]); expect(after.state.passengerLegs.find(row => row.id === targets[2]!.id)).toEqual(targets[2]);
  expect(after.state.passengerLegs.find(row => row.id === maya.id)).toMatchObject({ accepted: true, revision: targets[1]!.revision + 1 });
  expect(after.state.passengerLegs.filter(row => !targets.some(target => target.id === row.id))).toEqual(before.state.passengerLegs.filter(row => !targets.some(target => target.id === row.id)));
  expect(after.state.seats).toEqual(before.state.seats); expect(after.state.boardingDocuments.filter(row => row.passengerLegId === maya.id)).toHaveLength(1); expect(after.state.boardingDocuments.filter(row => row.passengerLegId !== maya.id)).toEqual(before.state.boardingDocuments);
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(names[2]!);
  await expect(page.getByRole("button", { name: "Check in 2 selected travellers", exact: true })).toBeEnabled();
  await page.getByRole("tab", { name: "Seats", exact: true }).click(); await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(results.getByRole("group", { name: `Check-in result for ${names[1]}`, exact: true })).toContainText("Completed"); expect(submitted).toHaveLength(3);
  const stable = await currentNativeRun(page, fixture.run.runId); expect(stable.state.passengerLegs).toEqual(after.state.passengerLegs); expect(stable.state.boardingDocuments).toEqual(after.state.boardingDocuments); expect(stable.state.audit).toEqual(after.state.audit);
  await info.attach("native-passenger-mixed-party-facts", { body: JSON.stringify({ targets, submitted, receipts, acceptedLeg: after.state.passengerLegs.find(row => row.id === maya.id) }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-passenger-mixed-party-outcomes.png"), fullPage: true });
});

test("two actual Lobby views freeze competing seats and deliberate accepted moves supersede issued credentials", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, gate: { available: true, enabled: true } }));
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, before = await currentNativeRun(page, fixture.run.runId);
  const legs = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!), target = before.state.seats.find(row => row.flightLegId === legs[0]!.flightLegId && row.label === "20A")!;
  expect(target.passengerLegId).toBeNull(); expect(legs.map(row => [row.accepted, row.hold])).toEqual([[false, null], [false, null]]);
  const names = legs.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return `${person.givenName} ${person.familyName}`; }), person = before.state.passengers.find(row => row.id === legs[0]!.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const secondContext = await page.context().browser()!.newContext({ storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
  try {
    const second = await secondContext.newPage(), pages = [page, second], assignments: ReturnType<typeof commandEnvelopeSchema.parse>[][] = [[], []];
    for (const [index, viewer] of pages.entries()) {
      viewer.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands" && request.postDataJSON().command === "assignSeat") assignments[index]!.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
      await viewer.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/seats?runId=${fixture.run.runId}`);
      await expect(viewer.getByRole("region", { name: "Operating context", exact: true })).toContainText("Current");
      await chooseOwned(viewer, "Seat traveller", names[index]!);
      await viewer.getByRole("region", { name: "Seat map", exact: true }).getByRole("button", { name: "Seat 20A, free", exact: true }).click();
    }
    const frozen = pages.map(() => Promise.withResolvers<ReturnType<typeof commandEnvelopeSchema.parse>>()), release = pages.map(() => Promise.withResolvers<void>()), completed = pages.map(() => Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>());
    for (const [index, viewer] of pages.entries()) await viewer.route(url => url.pathname === root + "/commands", async route => {
      frozen[index]!.resolve(commandEnvelopeSchema.parse(route.request().postDataJSON())); await release[index]!.promise;
      const response = await route.fetch(); expect(response.status()).toBe(index === 0 ? 200 : 409); completed[index]!.resolve(receiptSchema.parse(await response.json())); await route.fulfill({ response }).catch(() => {});
    }, { times: 1 });
    let first: ReturnType<typeof receiptSchema.parse>, lost: ReturnType<typeof receiptSchema.parse>;
    try {
      await Promise.all(pages.map(viewer => viewer.getByRole("region", { name: "Seat map", exact: true }).getByRole("button", { name: "Assign 20A", exact: true }).click()));
      const envelopes = await Promise.all(frozen.map(value => value.promise));
      expect(envelopes[0]!.workstationId).not.toBe(envelopes[1]!.workstationId);
      for (const [index, envelope] of envelopes.entries()) expect(envelope).toMatchObject({ command: "assignSeat", payload: { passengerLegId: legs[index]!.id, seat: "20A" }, expected: { passengerLegRevision: legs[index]!.revision, targetSeatRevision: target.revision } });
      await second.getByRole("region", { name: "Seat map", exact: true }).getByRole("button", { name: "Seat 20B, free", exact: true }).click();
      release[0]!.resolve(); first = await completed[0]!.promise; expect(first.outcome.status).toBe("committed");
      await expect(page.getByRole("status", { name: `Seat assignment for ${names[0]}`, exact: true })).toContainText("Completed");
      release[1]!.resolve(); lost = await completed[1]!.promise; expect(lost.outcome).toMatchObject({ status: "rejected", code: "STALE_CONTEXT" });
      const loserMap = second.getByRole("region", { name: "Seat map", exact: true }), feedback = loserMap.getByRole("status", { name: `Seat assignment for ${names[1]}`, exact: true });
      await expect(feedback).toContainText("Review required"); await expect(feedback).toContainText(lost.operationId);
      await expect(loserMap.getByRole("button", { name: "Seat 20B, free", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(second.getByRole("region", { name: "Operating context", exact: true })).toContainText("Current");
      await expect(loserMap.getByRole("button", { name: "Assign 20B", exact: true })).toBeEnabled();
      const contested = await currentNativeRun(page, fixture.run.runId);
      expect(contested.state.passengerLegs.find(row => row.id === legs[0]!.id)).toMatchObject({ seat: "20A", revision: legs[0]!.revision + 1 }); expect(contested.state.passengerLegs.find(row => row.id === legs[1]!.id)).toEqual(legs[1]);
      expect(contested.state.seats.find(row => row.id === target.id)!.passengerLegId).toBe(legs[0]!.id); expect(contested.state.boardingDocuments).toEqual(before.state.boardingDocuments);
      for (const [index, receipt] of [first, lost].entries()) { const reply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${receipt.operationId}`); expect(reply.status()).toBe(200); const original = originalRunResultSchema.parse(await reply.json()); expect(original.envelope).toEqual(envelopes[index]); expect(original.receipt).toEqual(receipt); }
      const fallback = contested.state.seats.find(row => row.flightLegId === legs[1]!.flightLegId && row.label === "20B")!;
      const assigned = second.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().payload.seat === "20B");
      await loserMap.getByRole("button", { name: "Assign 20B", exact: true }).click(); expect(receiptSchema.parse(await (await assigned).json()).outcome.status).toBe("committed");
      await expect(feedback).toContainText("Completed"); expect(assignments[1]).toHaveLength(2); expect(assignments[1]![1]).toMatchObject({ payload: { passengerLegId: legs[1]!.id, seat: "20B" }, expected: { passengerLegRevision: legs[1]!.revision, targetSeatRevision: fallback.revision } });
    } finally { for (const value of release) value.resolve(); }
    await page.getByRole("tab", { name: "Overview", exact: true }).click();
    const roster = page.getByRole("region", { name: "Passenger roster", exact: true }); await roster.getByRole("checkbox", { name: `Select ${names[1]}`, exact: true }).uncheck();
    const accepted = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "checkIn");
    await page.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click(); expect(receiptSchema.parse(await (await accepted).json()).outcome.status).toBe("committed");
    const checked = await currentNativeRun(page, fixture.run.runId), firstDocument = checked.state.boardingDocuments.find(row => row.passengerLegId === legs[0]!.id)!; expect(firstDocument.seat).toBe("20A");
    await page.getByRole("tab", { name: "Seats", exact: true }).click(); const map = page.getByRole("region", { name: "Seat map", exact: true });
    for (const label of ["20C", "20A"]) {
      const current = await currentNativeRun(page, fixture.run.runId), leg = current.state.passengerLegs.find(row => row.id === legs[0]!.id)!, seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!; expect(seat.passengerLegId).toBeNull();
      await map.getByRole("button", { name: `Seat ${label}, free`, exact: true }).click();
      const delivered = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().payload.seat === label);
      await map.getByRole("button", { name: `Assign ${label}`, exact: true }).click(); const receipt = receiptSchema.parse(await (await delivered).json()); expect(receipt.outcome.status).toBe("committed");
      await expect(map.getByRole("status", { name: `Seat assignment for ${names[0]}`, exact: true })).toContainText("Completed");
      expect(assignments[0]!.at(-1)).toMatchObject({ payload: { passengerLegId: leg.id, seat: label }, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision } });
    }
    const moved = await currentNativeRun(page, fixture.run.runId), leg = moved.state.passengerLegs.find(row => row.id === legs[0]!.id)!, latest = moved.state.boardingDocuments.find(row => row.passengerLegId === leg.id)!, seat = moved.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
    expect(latest).toMatchObject({ seat: "20A", revision: firstDocument.revision + 2 }); expect(latest.token).not.toBe(firstDocument.token);
    expect(moved.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20C")!.passengerLegId).toBeNull(); expect(seat.passengerLegId).toBe(leg.id);
    const noOp = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: assignments[0]![0]!.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } }); expect(noOp.status()).toBe(200);
    const stable = await currentNativeRun(page, fixture.run.runId); expect(stable.state.passengerLegs).toEqual(moved.state.passengerLegs); expect(stable.state.boardingDocuments).toEqual(moved.state.boardingDocuments);
    const gate = await page.request.post(root + "/workstations", { headers: fixture.headers, data: { mode: "gate", station: "JFK" } }); expect(gate.status()).toBe(201); const registered = await gate.json(), current = await currentNativeRun(page, fixture.run.runId), reader = current.state.devices.find(row => row.id === registered.readerId)!; expect(reader.bindingRevision).toBeGreaterThan(0);
    const outdated = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "boardPassenger", workstationId: registered.workstationId, expected: { passengerLegRevision: leg.revision, documentRevision: latest.revision, readerBindingRevision: reader.bindingRevision }, payload: { flightLegId: leg.flightLegId, readerId: reader.id, token: firstDocument.token } } }); expect(outdated.status()).toBe(422); const denied = receiptSchema.parse(await outdated.json()); expect(denied.outcome.code).toBe("DOCUMENT_OUTDATED");
    const after = await currentNativeRun(page, fixture.run.runId); expect(after.state.passengerLegs).toEqual(stable.state.passengerLegs); expect(after.state.boardingDocuments).toEqual(stable.state.boardingDocuments); expect(after.state.seats).toEqual(stable.state.seats);
    await info.attach("native-passenger-two-lobby-seat-facts", { body: JSON.stringify({ assignments, winner: first!, loser: lost!, firstDocument, latest, denied, noOp: receiptSchema.parse(await noOp.json()) }), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-passenger-accepted-seat-return.png"), fullPage: true });
  } finally { await secondContext.close(); }
});

// Final public transition proof. No task-retirement repair enters source before its actual boundary result.
test("departing Passenger tasks stop untouched siblings and recover exact originals without replacing newer target intent", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const current = await currentNativeRun(page, fixture.run.runId), leg = current.state.passengerLegs.find(row => row.id === id)!, seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(current.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } });
    expect(reply.status()).toBe(200); expect(receiptSchema.parse(await reply.json()).outcome.status).toBe("committed");
  }
  const before = await currentNativeRun(page, fixture.run.runId), maya = before.state.passengers.find(row => row.id === "pax-001")!, noah = before.state.passengers.find(row => row.id === "pax-002")!;
  const names = [maya, noah].map(row => `${row.givenName} ${row.familyName}`), reservation = before.state.reservations.find(row => row.id === maya.reservationId)!;
  const targets = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  expect(targets.map(row => [row.accepted, row.hold, row.seat])).toEqual([[false, null, "20A"], [false, null, "20B"]]);
  const checkIns: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], assignments: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); if (envelope.command === "checkIn") checkIns.push(envelope); if (envelope.command === "assignSeat") assignments.push(envelope); } });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  const firstReturned = Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>(), firstRelease = Promise.withResolvers<void>();
  await page.route(url => url.pathname === root + "/commands", async route => {
    expect(route.request().postDataJSON().command).toBe("checkIn"); const response = await route.fetch(); expect(response.status()).toBe(200);
    firstReturned.resolve(receiptSchema.parse(await response.json())); await firstRelease.promise;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  let first: ReturnType<typeof receiptSchema.parse>;
  try {
    const delivered = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "checkIn" && response.request().postDataJSON().payload.passengerLegId === targets[0]!.id);
    await page.getByRole("button", { name: "Check in 2 selected travellers", exact: true }).click(); first = await firstReturned.promise;
    expect(first.outcome.status).toBe("committed"); expect(checkIns).toHaveLength(1);
    await page.getByRole("tab", { name: "Seats", exact: true }).click();
    await chooseOwned(page, "Seat traveller", names[1]!);
    await page.getByRole("region", { name: "Seat map", exact: true }).getByRole("button", { name: "Seat 20C, free", exact: true }).click();
    firstRelease.resolve(); await (await delivered).finished();
    await expect(page.getByText("Original request unresolved", { exact: true })).toHaveCount(0);
    expect(checkIns).toHaveLength(1);
    const committed = await currentNativeRun(page, fixture.run.runId);
    expect(committed.state.passengerLegs.find(row => row.id === targets[0]!.id)!.accepted).toBe(true);
    expect(committed.state.passengerLegs.find(row => row.id === targets[1]!.id)).toEqual(targets[1]);
    expect(committed.state.boardingDocuments.filter(row => row.passengerLegId === targets[0]!.id)).toHaveLength(1); expect(committed.state.boardingDocuments.filter(row => row.passengerLegId === targets[1]!.id)).toHaveLength(0);
    await page.getByRole("tab", { name: "Overview", exact: true }).click();
    const firstResult = page.getByRole("group", { name: `Check-in result for ${names[0]}`, exact: true }), untouchedResult = page.getByRole("group", { name: `Check-in result for ${names[1]}`, exact: true });
    await expect(firstResult).toContainText(/Unconfirmed|Completed/); await expect(firstResult).toContainText(first.operationId); await expect(untouchedResult).toContainText("Not attempted");
    await firstResult.getByRole("button", { name: `Resolve original check-in for ${names[0]}`, exact: true }).click();
    await expect(firstResult).toContainText("Completed"); await expect(untouchedResult).toContainText("Not attempted"); expect(checkIns).toHaveLength(1);
    const recovered = await currentNativeRun(page, fixture.run.runId); expect(recovered.state.passengerLegs).toEqual(committed.state.passengerLegs); expect(recovered.state.audit).toEqual(committed.state.audit);
  } finally { firstRelease.resolve(); }
  await page.getByRole("tab", { name: "Seats", exact: true }).click();
  const map = page.getByRole("region", { name: "Seat map", exact: true });
  await expect(map.getByRole("button", { name: "Seat 20C, free", exact: true })).toHaveAttribute("aria-pressed", "true");
  const beforeSeat = await currentNativeRun(page, fixture.run.runId), noahLeg = beforeSeat.state.passengerLegs.find(row => row.id === targets[1]!.id)!, target = beforeSeat.state.seats.find(row => row.flightLegId === noahLeg.flightLegId && row.label === "20C")!;
  expect(target.passengerLegId).toBeNull();
  const seatReturned = Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>(), seatRelease = Promise.withResolvers<void>();
  await page.route(url => url.pathname === root + "/commands", async route => {
    expect(route.request().postDataJSON().command).toBe("assignSeat"); const response = await route.fetch(); expect(response.status()).toBe(200);
    seatReturned.resolve(receiptSchema.parse(await response.json())); await seatRelease.promise;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  let moved: ReturnType<typeof receiptSchema.parse>;
  try {
    const delivered = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "assignSeat");
    await map.getByRole("button", { name: "Assign 20C", exact: true }).click(); moved = await seatReturned.promise; expect(moved.outcome.status).toBe("committed");
    expect(assignments).toHaveLength(1); expect(assignments[0]).toMatchObject({ operationId: moved.operationId, workstationId: workstation.workstationId, payload: { passengerLegId: noahLeg.id, seat: "20C" }, expected: { passengerLegRevision: noahLeg.revision, targetSeatRevision: target.revision } });
    await map.getByRole("button", { name: "Seat 20D, free", exact: true }).click();
    await page.getByRole("tab", { name: "Overview", exact: true }).click();
    seatRelease.resolve(); await (await delivered).finished(); await expect(page.getByText("Original request unresolved", { exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: "Seats", exact: true }).click();
    const feedback = map.getByRole("status", { name: `Seat assignment for ${names[1]}`, exact: true });
    await expect(feedback).toContainText(/Unconfirmed|Completed/); await expect(feedback).toContainText(moved.operationId);
    await expect(map.getByRole("button", { name: "Seat 20D, free", exact: true })).toHaveAttribute("aria-pressed", "true");
    await feedback.getByRole("button", { name: `Resolve original seat assignment for ${names[1]}`, exact: true }).click();
    await expect(feedback).toContainText("Completed"); await expect(map.getByRole("button", { name: "Assign 20D", exact: true })).toBeEnabled(); expect(assignments).toHaveLength(1); expect(checkIns).toHaveLength(1);
    const afterSeat = await currentNativeRun(page, fixture.run.runId);
    expect(afterSeat.state.passengerLegs.find(row => row.id === noahLeg.id)).toMatchObject({ accepted: false, seat: "20C", revision: noahLeg.revision + 1 });
    expect(afterSeat.state.seats.find(row => row.flightLegId === noahLeg.flightLegId && row.label === "20B")!.passengerLegId).toBeNull(); expect(afterSeat.state.seats.find(row => row.flightLegId === noahLeg.flightLegId && row.label === "20C")!.passengerLegId).toBe(noahLeg.id);
    expect(afterSeat.state.boardingDocuments).toEqual(beforeSeat.state.boardingDocuments);
    for (const [receipt, envelope] of [[first!, checkIns[0]!], [moved, assignments[0]!]]) {
      const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${receipt.operationId}`); expect(originalReply.status()).toBe(200);
      const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(envelope); expect(original.receipt).toEqual(receipt);
    }
    await info.attach("native-passenger-task-retirement-facts", { body: JSON.stringify({ checkIns, assignments, first: first!, moved, initialTargets: targets, beforeSeat: noahLeg, afterSeat: afterSeat.state.passengerLegs.find(row => row.id === noahLeg.id) }), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-passenger-retired-task-originals.png"), fullPage: true });
  } finally { seatRelease.resolve(); }
});

test("current Passenger admission preserves Home-independent drafts and retires private intent on module, credential and grant replacement", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { readFile, writeFile } = await import("node:fs/promises"), { FULL_RUN_READ_CAPABILITIES, productBootstrapSchema } = await import("@airline/contracts"), { administrationEmployee } = await import("../support/product-platform-fixture.js");
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, before = await currentNativeRun(page, fixture.run.runId), maya = before.state.passengers.find(row => row.id === "pax-001")!, reservation = before.state.reservations.find(row => row.id === maya.reservationId)!;
  const names = ["pax-001", "pax-002"].map(id => { const person = before.state.passengers.find(row => row.id === id)!; return `${person.givenName} ${person.familyName}`; });
  const route = `/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`;
  const requests: { method: string; path: string }[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (path.startsWith(root)) requests.push({ method: request.method(), path }); });
  const retained = () => page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-passenger-intent-")));
  const refresh = async () => { await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled(); };
  await page.goto(route);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), mayaChoice = roster.getByRole("checkbox", { name: `Select ${names[0]}`, exact: true }), noahChoice = roster.getByRole("checkbox", { name: `Select ${names[1]}`, exact: true });
  await noahChoice.uncheck(); await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true }).fill("Maya");
  await page.getByRole("tab", { name: "Seats", exact: true }).click(); await page.getByRole("region", { name: "Seat map", exact: true }).getByRole("button", { name: "Seat 20D, free", exact: true }).click();
  const originalIntent = await retained(); expect(originalIntent).toHaveLength(1);
  let configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, home: { ...configuration.home, enabled: false } })); await refresh();
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Seat map", exact: true }).getByRole("button", { name: "Seat 20D, free", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("tab", { name: "Overview", exact: true }).click(); await expect(mayaChoice).toBeChecked(); await expect(page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true })).toHaveValue("Maya"); expect(await retained()).toEqual(originalIntent);
  const homeDenied = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/home`); expect(homeDenied.status()).toBe(404);
  const passengerReady = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/passenger-desk`); expect(passengerReady.status()).toBe(200);
  configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, passengerDesk: { ...configuration.passengerDesk, enabled: false } })); await refresh();
  await expect(page.getByText("Application unavailable", { exact: true })).toBeVisible(); await expect(roster).toHaveCount(0); expect(await retained()).toEqual([]);
  const withdrawn = await page.request.get(root + "/snapshot"); expect(withdrawn.status()).toBe(404);
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, passengerDesk: { ...configuration.passengerDesk, enabled: true } })); await refresh(); await page.goto(route);
  await expect(mayaChoice).toBeChecked(); await expect(noahChoice).toBeChecked(); await expect(page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true })).toHaveValue("");
  await noahChoice.uncheck(); await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeEnabled(); const priorCredentialIntent = await retained(); expect(priorCredentialIntent).toHaveLength(1);
  const signedIn = await page.request.post("/api/auth/sign-in/username", { headers: { Origin: new URL(page.url()).origin }, data: { username: administrationEmployee.username, password: administrationEmployee.password } }); expect(signedIn.status()).toBe(200);
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()); expect(bootstrap.identity.actorId).toBe(fixture.actorId); expect(bootstrap.csrfToken).not.toBe(fixture.headers["X-CSRF-Token"]);
  await refresh(); await expect(mayaChoice).toBeChecked(); await expect(noahChoice).toBeChecked();
  expect(await page.evaluate(key => sessionStorage.getItem(key), priorCredentialIntent[0]![0])).toBeNull();
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const stations = ["JFK", "ATL", "BOS", "ORD", "LAX"], grantRoot = `${nativeOperating}/platform/workspaces/${fixture.workspace.id}/grants`;
  await noahChoice.uncheck(); await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeEnabled(); const ownedIntent = await retained(); expect(ownedIntent).toHaveLength(1);
  const revoked = await page.request.delete(`${grantRoot}/${fixture.actorId}`, { headers }); expect(revoked.status()).toBe(200); await refresh();
  await expect(roster.getByRole("row")).toHaveCount(3); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Read only");
  await expect(page.getByRole("button", { name: "Check in 2 selected travellers", exact: true })).toBeDisabled(); expect(await page.evaluate(key => sessionStorage.getItem(key), ownedIntent[0]![0])).toBeNull();
  // Tenant administration and retained run membership permit observation, never an implicit workstation or transaction.
  const afterAdmin = requests.length;
  await page.getByRole("tab", { name: "Seats", exact: true }).click(); const map = page.getByRole("region", { name: "Seat map", exact: true });
  await expect(map.getByRole("button", { name: "Seat 20A, free", exact: true })).toBeDisabled(); await expect(map.getByRole("button", { name: "Assign seat", exact: true })).toBeDisabled();
  expect(requests.slice(afterAdmin).filter(row => row.method === "POST")).toEqual([]);
  const observer = await page.request.post(grantRoot, { headers, data: { actorId: fixture.actorId, role: "observer", airlines: ["LAB"], stations, capabilities: [...FULL_RUN_READ_CAPABILITIES] } }); expect(observer.status()).toBe(201); await refresh(); await page.goto(route);
  await expect(roster.getByRole("row")).toHaveCount(3); await expect(page.getByRole("button", { name: "Check in 2 selected travellers", exact: true })).toBeDisabled();
  const observed = await currentNativeRun(page, fixture.run.runId); expect(observed.state.passengerLegs).toEqual(before.state.passengerLegs); expect(observed.state.seats).toEqual(before.state.seats); expect(observed.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(observed.state.audit).toEqual(before.state.audit);
  expect(requests.filter(row => row.method === "POST" && row.path.endsWith("/commands"))).toEqual([]);
  await info.attach("native-passenger-admission-retirement-facts", { body: JSON.stringify({ originalIntent, priorCredentialScope: priorCredentialIntent.map(([key]) => key), role: "full-observer", requests, effectsUnchanged: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-passenger-full-observer.png"), fullPage: true });
});

test("opaque, foreign and missing exact party records preserve their bytes and cannot authorize a guessed traveller", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId), person = before.state.passengers.find(row => row.id === "pax-001")!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const requests: { method: string; path: string }[] = [], root = `${nativeOperating}/runs/${fixture.run.runId}`;
  page.on("request", request => { const path = new URL(request.url()).pathname; if (path.endsWith("/commands") || path.startsWith(`${nativeOperating}/originals/`)) requests.push({ method: request.method(), path }); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  await expect(page.getByRole("button", { name: "Check in 2 selected travellers", exact: true })).toBeEnabled();
  const stored = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-passenger-intent-"))); expect(stored).toHaveLength(1); const [key, recognized] = stored[0]!, record = JSON.parse(recognized);
  const malformed = [JSON.stringify({ kind: "future-passenger-intent", opaque: "leave-this-record-byte-intact" }), JSON.stringify({ ...record, scope: { ...record.scope, actorId: "foreign-synthetic-owner" } }), JSON.stringify({ ...record, unexpected: "not-our-format" })];
  for (const raw of malformed) {
    await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), { key, raw }); await page.reload();
    await expect(page.getByText("Passenger intent unavailable", { exact: true })).toBeVisible(); await expect(page.getByRole("button", { name: "Check in 2 selected travellers", exact: true })).toBeDisabled();
    expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(raw); expect(requests).toEqual([]);
  }
  const missingId = "missing-exact-native-target", missing = JSON.stringify({ ...record, revision: 0, order: [], rows: [], draft: { targets: [{ passengerLegId: missingId, revision: 1 }] } });
  await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), { key, raw: missing }); await page.reload();
  await expect(page.getByText("Stored traveller unavailable", { exact: true })).toBeVisible(); await expect(page.getByRole("button", { name: "Check in 0 selected travellers", exact: true })).toBeDisabled();
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  await expect(roster.getByRole("checkbox", { name: `Select ${person.givenName} ${person.familyName}`, exact: true })).not.toBeChecked();
  await roster.getByRole("checkbox", { name: `Select ${person.givenName} ${person.familyName}`, exact: true }).check();
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeDisabled(); expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(missing);
  const after = await currentNativeRun(page, fixture.run.runId); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.audit).toEqual(before.state.audit); expect(requests).toEqual([]);
  await info.attach("native-passenger-opaque-and-missing-intent-facts", { body: JSON.stringify({ key, malformed, missing, requests, nativeRunId: before.runId, effectsUnchanged: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-passenger-missing-stored-target.png"), fullPage: true });
});

test("a frozen Passenger assignment cannot dispatch after current grant narrowing and cannot resurrect its retired task", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, before = await currentNativeRun(page, fixture.run.runId), leg = before.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!, seat = before.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
  expect(leg.accepted).toBe(false); expect(leg.hold).toBeNull(); expect(seat.passengerLegId).toBeNull();
  const submitted: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") submitted.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/seats?runId=${fixture.run.runId}`);
  const map = page.getByRole("region", { name: "Seat map", exact: true }); await map.getByRole("button", { name: "Seat 20A, free", exact: true }).click(); await expect(map.getByRole("button", { name: "Assign 20A", exact: true })).toBeEnabled();
  const frozen = Promise.withResolvers<ReturnType<typeof commandEnvelopeSchema.parse>>(), release = Promise.withResolvers<void>(), denied = Promise.withResolvers<{ status: number; body: unknown }>();
  await page.route(url => url.pathname === root + "/commands", async route => { frozen.resolve(commandEnvelopeSchema.parse(route.request().postDataJSON())); await release.promise; const response = await route.fetch(); denied.resolve({ status: response.status(), body: await response.json() }); await route.fulfill({ response }).catch(() => {}); }, { times: 1 });
  try {
    await map.getByRole("button", { name: "Assign 20A", exact: true }).click(); const envelope = await frozen.promise;
    expect(envelope).toMatchObject({ command: "assignSeat", payload: { passengerLegId: leg.id, seat: "20A" }, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision } }); expect(submitted).toEqual([envelope]);
    const grantRoot = `${nativeOperating}/platform/workspaces/${fixture.workspace.id}/grants`, stations = ["JFK", "ATL", "BOS", "ORD", "LAX"];
    const narrowed = await page.request.post(grantRoot, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations, capabilities: ["flight.read"] } }); expect(narrowed.status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(page.getByText("Application access denied", { exact: true })).toBeVisible(); await expect(map).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("airline-passenger-intent-")))).toEqual([]);
    release.resolve(); const actual = await denied.promise; expect(actual.status).toBe(403); expect(actual.body).toMatchObject({ error: { code: "FULL_RUN_READ_REQUIRED" } }); expect(submitted).toEqual([envelope]);
    const noProjection = await page.request.get(root + "/snapshot"); expect(noProjection.status()).toBe(403);
    const restored = await page.request.post(grantRoot, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations } }); expect(restored.status()).toBe(201);
    const after = await currentNativeRun(page, fixture.run.runId); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.audit).toEqual(before.state.audit);
    const original = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`); expect(original.status()).toBe(404);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(page.getByRole("region", { name: "Seat map", exact: true })).toBeVisible();
    await expect(page.getByRole("status", { name: `Seat assignment for ${person.givenName} ${person.familyName}`, exact: true })).toHaveCount(0); expect(submitted).toEqual([envelope]);
    await info.attach("native-passenger-held-grant-denial-facts", { body: JSON.stringify({ envelope, denial: actual, originalStatus: original.status(), effectsUnchanged: true }), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-passenger-retired-grant-assignment.png"), fullPage: true });
  } finally { release.resolve(); }
});

test("a committed hold original stays exact after run replacement without reopening its old dialog or applying its newer reason", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { snapshotSchema } = await import("@airline/contracts"), fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, before = await currentNativeRun(page, fixture.run.runId), leg = before.state.passengerLegs.find(row => row.id === "pax-003-leg-102")!, person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  expect(leg.hold).not.toBeNull(); expect(leg.accepted).toBe(false);
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200); const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  await page.getByRole("region", { name: "Active traveller", exact: true }).getByRole("button", { name: "Resolve review hold", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Resolve review hold for ${person.givenName} ${person.familyName}`, exact: true }), reason = dialog.getByRole("textbox", { name: "Resolution reason", exact: true });
  const firstReason = "Synthetic review approved before run replacement", newerReason = "A newer reason belongs only to the departed dialog";
  await reason.fill(firstReason);
  const committed = Promise.withResolvers<ReturnType<typeof receiptSchema.parse>>(), release = Promise.withResolvers<void>(), delivered = Promise.withResolvers<void>();
  await page.route(url => url.pathname === root + "/commands", async route => { expect(route.request().postDataJSON().command).toBe("resolveHold"); const response = await route.fetch(); expect(response.status()).toBe(200); committed.resolve(receiptSchema.parse(await response.json())); await release.promise; await route.fulfill({ response }).catch(() => {}); delivered.resolve(); }, { times: 1 });
  try {
    await dialog.getByRole("button", { name: "Resolve hold", exact: true }).click(); const receipt = await committed.promise; expect(receipt.outcome.status).toBe("committed"); expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ operationId: receipt.operationId, workstationId: workstation.workstationId, command: "resolveHold", expected: { passengerLegRevision: leg.revision }, payload: { passengerLegId: leg.id, reason: firstReason } });
    await reason.fill(newerReason); await expect(reason).toHaveValue(newerReason);
    const reset = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "reset", workstationId: workstation.workstationId, expected: {}, payload: { preset: "normal" } } }); expect(reset.status()).toBe(200); const resetReceipt = receiptSchema.parse(await reset.json()); expect(resetReceipt.outcome.code).toBe("RUN_REPLACED"); const replacement = snapshotSchema.parse(resetReceipt.outcome.details?.snapshot); expect(replacement.runId).not.toBe(before.runId);
    await expect(page.getByText("Run replaced", { exact: true })).toBeVisible(); await expect(dialog).toHaveCount(0); await expect(page.getByRole("region", { name: "Passenger roster", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("airline-passenger-intent-")))).toEqual([]);
    release.resolve(); await delivered.promise;
    await expect(dialog).toHaveCount(0); expect(writes).toHaveLength(1); expect(await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage)))).not.toContain(newerReason);
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${receipt.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(writes[0]); expect(original.receipt).toEqual(receipt);
    const old = await currentNativeRun(page, fixture.run.runId), current = await currentNativeRun(page, replacement.runId);
    expect(old.run.status).toBe("replaced"); expect(old.state.passengerLegs.find(row => row.id === leg.id)).toMatchObject({ hold: null, accepted: false, revision: leg.revision + 1 }); expect(old.state.boardingDocuments).toEqual(before.state.boardingDocuments);
    expect(old.state.audit.filter(row => row.command === "resolveHold")).toHaveLength(1); expect(current.state.passengerLegs.find(row => row.id === leg.id)!.hold).toEqual(leg.hold); expect(current.state.passengerLegs.find(row => row.id === leg.id)!.accepted).toBe(false);
    expect(current.state.audit).toEqual([]);
    await info.attach("native-passenger-hold-run-replacement-facts", { body: JSON.stringify({ envelope: writes[0], original, reset: resetReceipt, replacementRunId: replacement.runId, oldHeldTraveller: old.state.passengerLegs.find(row => row.id === leg.id), replacementHeldTraveller: current.state.passengerLegs.find(row => row.id === leg.id), browserWriteCount: writes.length }), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-passenger-hold-run-replaced.png"), fullPage: true });
  } finally { release.resolve(); }
});


test("a departed Party cannot submit its first command after held native naming capture while a fresh owner still can", async ({ page }, info) => {
  const { readFile, writeFile } = await import("node:fs/promises");
  const { currentNamingSchema, retainedOriginalIndexSchema, productBootstrapSchema } = await import("@airline/contracts");
  const { registerNativePortable, associateNativeProfile } = await import("./support/product-naming.js");
  const { namingHeaders } = await import("@airline/operational-client");
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const namingPath = nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/client-naming";
  const grantBeforeReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantBeforeReply.status()).toBe(200);
  const grantBefore = productBootstrapSchema.parse(await grantBeforeReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect(grantBefore.stations).toContain("LAX");
  const configuredStations = ["JFK", "ATL", "BOS", "ORD"];
  const narrowed = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: grantBefore.role, airlines: grantBefore.airlines, stations: configuredStations, capabilities: grantBefore.capabilities } }); expect(narrowed.status()).toBe(201);
  const grantAfterReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantAfterReply.status()).toBe(200);
  const grantAfter = productBootstrapSchema.parse(await grantAfterReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect([...grantAfter.stations].sort()).toEqual([...configuredStations].sort());
  expect([grantAfter.role, grantAfter.airlines, grantAfter.capabilities]).toEqual([grantBefore.role, grantBefore.airlines, grantBefore.capabilities]);
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming");
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  const code = await registerNativePortable(page, "Synthetic Passenger preparation client");
  await associateNativeProfile(page);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const currentReply = await page.request.get(namingPath + "/current"); expect(currentReply.status()).toBe(200);
  const named = currentNamingSchema.parse(await currentReply.json());
  expect(named.state).toBe("named"); if (named.state !== "named") throw Error("The native named association must exist before the capture probe.");
  const setupHeaders = { ...fixture.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) };
  await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const current = await currentNativeRun(page, fixture.run.runId), leg = current.state.passengerLegs.find(row => row.id === id)!, seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(current.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const reply = await page.request.post(root + "/commands", { headers: setupHeaders, data: { operationId: randomUUID(), command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } });
    expect(reply.status()).toBe(200); expect(receiptSchema.parse(await reply.json()).outcome.status).toBe("committed");
  }
  const before = await currentNativeRun(page, fixture.run.runId), targets = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  expect(targets.map(row => [row.accepted, row.boarded, row.hold, row.seat])).toEqual([[false, false, null, "20A"], [false, false, null, "20B"]]);
  const names = targets.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return person.givenName + " " + person.familyName; });
  const reservation = before.state.reservations.find(row => row.passengerIds.includes(targets[0]!.passengerId))!;
  expect(reservation.passengerIds).toContain(targets[1]!.passengerId); expect(new Set(names).size).toBe(2);
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), context = page.getByRole("region", { name: "Operating context", exact: true });
  for (const [index, leg] of targets.entries()) {
    const row = roster.getByRole("row").filter({ has: page.getByRole("button", { name: names[index], exact: true }) });
    await expect(row.getByRole("button", { name: names[index], exact: true })).toHaveAttribute("id", "passenger-traveller-" + leg.id);
    await expect(row.getByRole("checkbox", { name: "Select " + names[index], exact: true })).toBeChecked();
  }
  const submit = page.getByRole("button", { name: "Check in 2 selected travellers", exact: true }); await expect(submit).toBeEnabled();
  const originalKey = "airline-original-runs-v1:named:" + fixture.actorId;
  const localBefore = await page.evaluate(key => sessionStorage.getItem(key), originalKey);
  expect(retainedOriginalIndexSchema.parse(JSON.parse(localBefore ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId)).toEqual([]);
  const events: { order: number; event: string; released: boolean; status?: number }[] = [];
  let released = false, claimed = false, closed = false, barrierError: Error | null = null, capturedRequest: import("@playwright/test").Request | null = null;
  const record = (event: string, status?: number) => { if (events.length < 16) events.push({ order: events.length + 1, event, released, ...(status === undefined ? {} : { status }) }); };
  const started = Promise.withResolvers<ReturnType<typeof currentNamingSchema.parse>>(), gate = Promise.withResolvers<void>(), delivered = Promise.withResolvers<void>();
  void started.promise.catch(() => {}); void delivered.promise.catch(() => {});
  const pattern = (url: URL) => url.pathname === namingPath + "/current";
  const observe = (response: import("@playwright/test").Response) => {
    if (response.request() !== capturedRequest) return;
    record("exact-browser-response", response.status());
    if (!released) { barrierError = Error("Native naming response arrived before the owned caller release."); started.reject(barrierError); }
  };
  const abandon = () => { closed = true; record("page-closed"); gate.resolve(); if (!claimed) { const failure = Error("The page closed before capture."); started.reject(failure); delivered.reject(failure); } };
  page.on("response", observe); page.once("close", abandon);
  const handler = async (route: import("@playwright/test").Route) => {
    if (claimed || route.request().method() !== "GET") { await route.fallback(); return; }
    claimed = true; capturedRequest = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), body = await response.body();
      expect(response.status()).toBe(200); const capture = currentNamingSchema.parse(JSON.parse(body.toString())); expect(capture).toEqual(named);
      record("native-response-fetched", response.status()); started.resolve(capture); await gate.promise;
      if (closed) throw Error("The captured page closed before delivery.");
      record("delivery-attempt"); await route.fulfill({ response, body });
      const observed = await capturedRequest.response(); expect(observed).not.toBeNull();
      expect(await observed!.finished()).toBeNull();
      if (barrierError) throw barrierError;
      delivered.resolve();
    } catch (failure) { started.reject(failure); delivered.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); page.off("close", abandon); record("owner-cleanup"); }
  };
  await page.route(pattern, handler);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], receiptPromises: Promise<ReturnType<typeof receiptSchema.parse>>[] = [];
  const noteRequest = (request: import("@playwright/test").Request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); record("command-post"); }
  };
  const noteReceipt = (response: import("@playwright/test").Response) => {
    if (response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands") {
      expect(response.status()).toBe(200); const pending = response.json().then(value => receiptSchema.parse(value)); void pending.catch(() => {}); receiptPromises.push(pending);
    }
  };
  page.on("request", noteRequest); page.on("response", noteReceipt);
  const release = () => { if (!released) { released = true; record("caller-release"); gate.resolve(); } };
  try {
    await submit.click(); await started.promise; expect(writes).toHaveLength(0);
    expect(await page.evaluate(key => sessionStorage.getItem(key), originalKey)).toBe(localBefore);
    await page.getByRole("tab", { name: "Seats", exact: true }).click();
    const map = page.getByRole("region", { name: "Seat map", exact: true }); await expect(map).toBeVisible(); await expect(roster).toBeHidden();
    await expect(context).toContainText(fixture.run.runId.slice(0, 8)); await expect(context).toContainText(before.state.flights.find(row => row.id === targets[0]!.flightLegId)!.displayFlight);
    record("party-departed");
    await chooseOwned(page, "Seat traveller", names[1]!); await map.getByRole("button", { name: "Seat 20C, free", exact: true }).click();
    await expect(map.getByRole("button", { name: "Seat 20C, free", exact: true })).toHaveAttribute("aria-pressed", "true");
    release(); await delivered.promise;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.getByRole("tab", { name: "Overview", exact: true }).click(); await expect(roster).toBeVisible();
    const after = await currentNativeRun(page, fixture.run.runId), localAfter = await page.evaluate(key => sessionStorage.getItem(key), originalKey);
    const local = retainedOriginalIndexSchema.parse(JSON.parse(localAfter ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId);
    const negative = { targets, returnedTargets: targets.map(leg => after.state.passengerLegs.find(row => row.id === leg.id)), writes, localOriginals: local.map(row => ({ kind: row.kind, state: row.state, operationId: row.kind === "run-command" ? row.envelope.operationId : null })), documentTargets: after.state.boardingDocuments.map(row => row.passengerLegId), checkInAuditIds: after.state.audit.filter(row => row.command === "checkIn").map(row => row.operationId), events, prematureDelivery: !!barrierError };
    const negativePath = info.outputPath("native-party-preparation-negative-facts.json"); await writeFile(negativePath, JSON.stringify(negative, null, 2)); await info.attach("native-party-preparation-negative-facts", { path: negativePath, contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-party-preparation-return.png"), fullPage: true });
    expect(barrierError).toBeNull(); expect(events.filter(row => row.event === "exact-browser-response")).toHaveLength(1);
    expect(events.find(row => row.event === "exact-browser-response")!.released).toBe(true);
    expect(writes).toHaveLength(0);
    expect(localAfter).toBe(localBefore); expect(local).toEqual([]);
    expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.audit).toEqual(before.state.audit);
    for (const name of names) { const result = page.getByRole("group", { name: "Check-in result for " + name, exact: true }); await expect(result).toContainText("Not attempted"); await expect(result).not.toContainText("Unconfirmed"); }
    await expect(page.getByText("Original request unresolved", { exact: true })).toHaveCount(0); await expect(submit).toBeEnabled();
    for (const name of names) await expect(roster.getByRole("checkbox", { name: "Select " + name, exact: true })).toBeChecked();
    await page.getByRole("tab", { name: "Seats", exact: true }).click();
    await expect(map.getByRole("button", { name: "Seat 20C, free", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("tab", { name: "Overview", exact: true }).click();
    const freshNaming = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === namingPath + "/current");
    record("fresh-owner-submit"); await submit.click(); const fresh = await freshNaming; expect(fresh.status()).toBe(200); expect(currentNamingSchema.parse(await fresh.json())).toEqual(named);
    for (const name of names) await expect(page.getByRole("group", { name: "Check-in result for " + name, exact: true })).toContainText("Completed");
    expect(writes).toHaveLength(2); const receipts = await Promise.all(receiptPromises); expect(receipts).toHaveLength(2);
    const accepted = await currentNativeRun(page, fixture.run.runId);
    for (const [index, target] of targets.entries()) {
      expect(writes[index]).toEqual({ operationId: receipts[index]!.operationId, command: "checkIn", workstationId: workstation.workstationId, expected: { passengerLegRevision: target.revision }, payload: { passengerLegId: target.id } });
      expect(receipts[index]!.outcome.status).toBe("committed"); expect(accepted.state.passengerLegs.find(row => row.id === target.id)).toMatchObject({ accepted: true, seat: target.seat });
      expect(accepted.state.boardingDocuments.filter(row => row.passengerLegId === target.id)).toHaveLength(1);
      const originalReply = await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + receipts[index]!.operationId); expect(originalReply.status()).toBe(200);
      const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(writes[index]); expect(original.receipt).toEqual(receipts[index]);
      expect(original.clientAttribution).toMatchObject({ associationId: named.association.associationId, associationRevision: named.association.revision, profileId: named.association.profile.id, code, station: named.association.station });
    }
    expect(accepted.state.audit.filter(row => row.command === "checkIn").map(row => row.operationId)).toEqual(writes.map(row => row.operationId));
    expect(accepted.state.seats).toEqual(before.state.seats); expect(accepted.state.printJobs).toEqual(before.state.printJobs); expect(accepted.state.bags).toEqual(before.state.bags);
    const retained = retainedOriginalIndexSchema.parse(JSON.parse(await page.evaluate(key => sessionStorage.getItem(key), originalKey) ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId);
    expect(retained).toHaveLength(2); for (const row of retained) if (row.kind === "run-command") expect(row.naming).toEqual({ associationId: named.association.associationId, captureReference: named.association.captureReference });
    await info.attach("native-party-preparation-current-owner-facts", { body: JSON.stringify({ writes, receipts, acceptedTargets: targets.map(leg => accepted.state.passengerLegs.find(row => row.id === leg.id)), events }), contentType: "application/json" });
  } finally {
    release(); if (claimed) await delivered.promise.catch(() => {}); await page.unroute(pattern, handler).catch(() => {});
    page.off("response", observe); page.off("close", abandon); page.off("request", noteRequest); page.off("response", noteReceipt);
    const orderingPath = info.outputPath("native-party-preparation-held-order.json"); await writeFile(orderingPath, JSON.stringify({ events, claimed, released, closed, prematureDelivery: !!barrierError }, null, 2)); await info.attach("native-party-preparation-held-order", { path: orderingPath, contentType: "application/json" });
  }
});


test("a departed Hold inspector cannot submit after held native naming capture while a fresh owner still can", async ({ page }, info) => {
  const { currentNamingSchema, productBootstrapSchema } = await import("@airline/contracts");
  const { retainedOriginalIndexSchema } = await import("@airline/contracts");
  const { registerNativePortable, associateNativeProfile } = await import("./support/product-naming.js");
  const { readFile, writeFile } = await import("node:fs/promises");
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const namingPath = nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/client-naming";
  const grantBeforeReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantBeforeReply.status()).toBe(200);
  const grantBefore = productBootstrapSchema.parse(await grantBeforeReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect(grantBefore.stations).toContain("LAX");
  const configuredStations = ["JFK", "ATL", "BOS", "ORD"];
  const narrowed = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: grantBefore.role, airlines: grantBefore.airlines, stations: configuredStations, capabilities: grantBefore.capabilities } }); expect(narrowed.status()).toBe(201);
  const grantAfterReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantAfterReply.status()).toBe(200);
  const grantAfter = productBootstrapSchema.parse(await grantAfterReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect([...grantAfter.stations].sort()).toEqual([...configuredStations].sort());
  expect([grantAfter.role, grantAfter.airlines, grantAfter.capabilities]).toEqual([grantBefore.role, grantBefore.airlines, grantBefore.capabilities]);
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming");
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  const code = await registerNativePortable(page, "Synthetic Hold preparation client");
  await associateNativeProfile(page);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const currentReply = await page.request.get(namingPath + "/current"); expect(currentReply.status()).toBe(200);
  const named = currentNamingSchema.parse(await currentReply.json());
  expect(named.state).toBe("named"); if (named.state !== "named") throw Error("The native named association must exist before the capture probe.");
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId), held = before.state.passengerLegs.find(row => row.id === "pax-003-leg-102")!, peer = before.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  expect(held).toMatchObject({ accepted: false, boarded: false }); expect(held.hold).toBeTruthy();
  expect(peer.flightLegId).toBe(held.flightLegId); expect(peer.id).not.toBe(held.id);
  const flight = before.state.flights.find(row => row.id === held.flightLegId)!, coupon = before.state.coupons.find(row => row.id === held.couponId)!, seat = before.state.seats.find(row => row.flightLegId === held.flightLegId && row.label === held.seat)!;
  expect(seat).toMatchObject({ cabin: coupon.cabin, passengerLegId: held.id });
  const person = before.state.passengers.find(row => row.id === held.passengerId)!, peerPerson = before.state.passengers.find(row => row.id === peer.passengerId)!;
  const name = person.givenName + " " + person.familyName, peerName = peerPerson.givenName + " " + peerPerson.familyName;
  expect(peerName).not.toBe(name);
  const flightLegs = before.state.passengerLegs.filter(row => row.flightLegId === flight.id), heldIndex = flightLegs.findIndex(row => row.id === held.id), peerIndex = flightLegs.findIndex(row => row.id === peer.id);
  expect(heldIndex).toBeGreaterThanOrEqual(0); expect(peerIndex).toBeGreaterThanOrEqual(0);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/flights/" + flight.id + "/overview?runId=" + fixture.run.runId);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), inspector = page.getByRole("region", { name: "Active traveller", exact: true }), context = page.getByRole("region", { name: "Operating context", exact: true });
  await expect(roster.locator("tbody > tr")).toHaveCount(flightLegs.length);
  const heldButton = roster.locator("tbody > tr").nth(heldIndex).getByRole("button", { name, exact: true }), peerButton = roster.locator("tbody > tr").nth(peerIndex).getByRole("button", { name: peerName, exact: true });
  await expect(heldButton).toHaveAttribute("id", "passenger-traveller-" + held.id); await expect(peerButton).toHaveAttribute("id", "passenger-traveller-" + peer.id);
  await heldButton.click(); await expect(inspector.getByRole("heading", { name, exact: true })).toBeVisible(); await expect(inspector).toContainText(held.hold!.reason);
  const trigger = inspector.getByRole("button", { name: "Resolve review hold", exact: true }); await expect(trigger).toBeEnabled(); await trigger.click();
  const modal = page.getByRole("dialog", { name: "Resolve review hold for " + name, exact: true }), reason = modal.getByRole("textbox", { name: "Resolution reason", exact: true }), submit = modal.getByRole("button", { name: "Resolve hold", exact: true });
  await expect(reason).toBeFocused(); await reason.fill("  Synthetic eligibility preparation  "); await expect(submit).toBeEnabled();
  const newerReason = "  Unsubmitted newer synthetic eligibility review  ";
  const originalKey = "airline-original-runs-v1:named:" + fixture.actorId;
  const localBefore = await page.evaluate(key => sessionStorage.getItem(key), originalKey);
  expect(retainedOriginalIndexSchema.parse(JSON.parse(localBefore ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId)).toEqual([]);
  const events: { order: number; event: string; released: boolean; status?: number }[] = [];
  let released = false, claimed = false, closed = false, barrierError: Error | null = null, capturedRequest: import("@playwright/test").Request | null = null;
  const record = (event: string, status?: number) => { if (events.length < 16) events.push({ order: events.length + 1, event, released, ...(status === undefined ? {} : { status }) }); };
  const started = Promise.withResolvers<ReturnType<typeof currentNamingSchema.parse>>(), gate = Promise.withResolvers<void>(), delivered = Promise.withResolvers<void>();
  void started.promise.catch(() => {}); void delivered.promise.catch(() => {});
  const pattern = (url: URL) => url.pathname === namingPath + "/current";
  const observe = (response: import("@playwright/test").Response) => {
    if (response.request() !== capturedRequest) return;
    record("exact-browser-response", response.status());
    if (!released) { barrierError = Error("Native naming response arrived before the owned caller release."); started.reject(barrierError); }
  };
  const abandon = () => { closed = true; record("page-closed"); gate.resolve(); if (!claimed) { const failure = Error("The page closed before capture."); started.reject(failure); delivered.reject(failure); } };
  page.on("response", observe); page.once("close", abandon);
  const handler = async (route: import("@playwright/test").Route) => {
    if (claimed || route.request().method() !== "GET") { await route.fallback(); return; }
    claimed = true; capturedRequest = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), body = await response.body();
      expect(response.status()).toBe(200); const capture = currentNamingSchema.parse(JSON.parse(body.toString())); expect(capture).toEqual(named);
      record("native-response-fetched", response.status()); started.resolve(capture); await gate.promise;
      if (closed) throw Error("The captured page closed before delivery.");
      record("delivery-attempt"); await route.fulfill({ response, body });
      const observed = await capturedRequest.response(); expect(observed).not.toBeNull(); expect(await observed!.finished()).toBeNull();
      if (barrierError) throw barrierError;
      delivered.resolve();
    } catch (failure) { started.reject(failure); delivered.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); page.off("close", abandon); record("owner-cleanup"); }
  };
  await page.route(pattern, handler);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], receiptPromises: Promise<ReturnType<typeof receiptSchema.parse>>[] = [];
  const noteRequest = (request: import("@playwright/test").Request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); record("command-post"); }
  };
  const noteReceipt = (response: import("@playwright/test").Response) => {
    if (response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands") {
      expect(response.status()).toBe(200); const pending = response.json().then(value => receiptSchema.parse(value)); void pending.catch(() => {}); receiptPromises.push(pending);
    }
  };
  page.on("request", noteRequest); page.on("response", noteReceipt);
  const release = () => { if (!released) { released = true; record("caller-release"); gate.resolve(); } };
  try {
    await submit.click(); await started.promise; expect(writes).toHaveLength(0);
    expect(await page.evaluate(key => sessionStorage.getItem(key), originalKey)).toBe(localBefore);
    await reason.fill(newerReason); await modal.getByRole("button", { name: "Close dialog", exact: true }).click(); await expect(modal).toBeHidden();
    await peerButton.click(); await expect(inspector.getByRole("heading", { name: peerName, exact: true })).toBeVisible();
    await expect(peerButton).toHaveAttribute("aria-pressed", "true"); await expect(heldButton).toHaveAttribute("aria-pressed", "false");
    await expect(context).toContainText(fixture.run.runId.slice(0, 8)); await expect(context).toContainText(flight.displayFlight); record("hold-inspector-departed");
    release(); await delivered.promise;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await heldButton.click(); await expect(inspector.getByRole("heading", { name, exact: true })).toBeVisible();
    const after = await currentNativeRun(page, fixture.run.runId), localAfter = await page.evaluate(key => sessionStorage.getItem(key), originalKey);
    const local = retainedOriginalIndexSchema.parse(JSON.parse(localAfter ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId);
    const negative = { target: held, returnedTarget: after.state.passengerLegs.find(row => row.id === held.id), writes, localOriginals: local.map(row => ({ kind: row.kind, state: row.state, operationId: row.kind === "run-command" ? row.envelope.operationId : null })), holdAuditIds: after.state.audit.filter(row => row.command === "resolveHold").map(row => row.operationId), checkInAuditIds: after.state.audit.filter(row => row.command === "checkIn").map(row => row.operationId), events, prematureDelivery: !!barrierError };
    const negativePath = info.outputPath("native-hold-preparation-negative-facts.json"); await writeFile(negativePath, JSON.stringify(negative, null, 2)); await info.attach("native-hold-preparation-negative-facts", { path: negativePath, contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-hold-preparation-return.png"), fullPage: true });
    expect(barrierError).toBeNull(); expect(events.filter(row => row.event === "exact-browser-response")).toHaveLength(1); expect(events.find(row => row.event === "exact-browser-response")!.released).toBe(true);
    expect(writes).toHaveLength(0);
    expect(localAfter).toBe(localBefore); expect(local).toEqual([]);
    expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.audit).toEqual(before.state.audit);
    await expect(trigger).toBeEnabled(); await trigger.click(); await expect(reason).toHaveValue(newerReason);
    const feedback = modal.getByRole("status", { name: "Hold resolution for " + name, exact: true });
    await expect(feedback).toContainText("Not attempted"); await expect(feedback).not.toContainText("Unconfirmed"); await expect(feedback).not.toContainText("Original ");
    await expect(modal.getByRole("button", { name: "Resolve original hold for " + name, exact: true })).toHaveCount(0); await expect(page.getByText("Original request unresolved", { exact: true })).toHaveCount(0); await expect(submit).toBeEnabled();
    const freshNaming = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === namingPath + "/current");
    record("fresh-owner-submit"); await submit.click(); const fresh = await freshNaming; expect(fresh.status()).toBe(200); expect(currentNamingSchema.parse(await fresh.json())).toEqual(named);
    await expect(modal).toBeHidden(); expect(writes).toHaveLength(1); const receipts = await Promise.all(receiptPromises); expect(receipts).toHaveLength(1); const receipt = receipts[0]!;
    expect(writes[0]).toEqual({ operationId: receipt.operationId, command: "resolveHold", workstationId: workstation.workstationId, expected: { passengerLegRevision: held.revision }, payload: { passengerLegId: held.id, reason: newerReason.trim() } }); expect(receipt.outcome.status).toBe("committed");
    const resolved = await currentNativeRun(page, fixture.run.runId), resolvedTarget = resolved.state.passengerLegs.find(row => row.id === held.id)!;
    expect(resolvedTarget).toMatchObject({ hold: null, accepted: false, boarded: false, seat: held.seat, revision: held.revision + 1 });
    expect(resolved.state.passengerLegs.filter(row => row.id !== held.id)).toEqual(before.state.passengerLegs.filter(row => row.id !== held.id));
    expect(resolved.state.seats).toEqual(before.state.seats); expect(resolved.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(resolved.state.bags).toEqual(before.state.bags); expect(resolved.state.printJobs).toEqual(before.state.printJobs);
    expect(resolved.state.audit.filter(row => row.command === "resolveHold").map(row => row.operationId)).toEqual([receipt.operationId]); expect(resolved.state.audit.filter(row => row.command === "checkIn")).toEqual(before.state.audit.filter(row => row.command === "checkIn"));
    const originalReply = await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + receipt.operationId); expect(originalReply.status()).toBe(200);
    const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(writes[0]); expect(original.receipt).toEqual(receipt);
    expect(original.clientAttribution).toMatchObject({ associationId: named.association.associationId, associationRevision: named.association.revision, profileId: named.association.profile.id, code, station: named.association.station });
    const retained = retainedOriginalIndexSchema.parse(JSON.parse(await page.evaluate(key => sessionStorage.getItem(key), originalKey) ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId);
    expect(retained).toHaveLength(1); if (retained[0]!.kind === "run-command") expect(retained[0]!.naming).toEqual({ associationId: named.association.associationId, captureReference: named.association.captureReference });
    await info.attach("native-hold-preparation-current-owner-facts", { body: JSON.stringify({ writes, receipts, resolvedTarget, original, events }), contentType: "application/json" });
  } finally {
    release(); if (claimed) await delivered.promise.catch(() => {}); await page.unroute(pattern, handler).catch(() => {});
    page.off("response", observe); page.off("close", abandon); page.off("request", noteRequest); page.off("response", noteReceipt);
    const orderingPath = info.outputPath("native-hold-preparation-held-order.json"); await writeFile(orderingPath, JSON.stringify({ events, claimed, released, closed, prematureDelivery: !!barrierError }, null, 2)); await info.attach("native-hold-preparation-held-order", { path: orderingPath, contentType: "application/json" });
  }
});

test("a departed Seats task cannot submit after held native naming capture while a fresh owner still can", async ({ page }, info) => {
  const { currentNamingSchema, retainedOriginalIndexSchema, productBootstrapSchema } = await import("@airline/contracts");
  const { registerNativePortable, associateNativeProfile } = await import("./support/product-naming.js");
  const { readFile, writeFile } = await import("node:fs/promises");
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const namingPath = nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/client-naming";
  const grantBeforeReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantBeforeReply.status()).toBe(200);
  const grantBefore = productBootstrapSchema.parse(await grantBeforeReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect(grantBefore.stations).toContain("LAX");
  const configuredStations = ["JFK", "ATL", "BOS", "ORD"];
  const narrowed = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: grantBefore.role, airlines: grantBefore.airlines, stations: configuredStations, capabilities: grantBefore.capabilities } }); expect(narrowed.status()).toBe(201);
  const grantAfterReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantAfterReply.status()).toBe(200);
  const grantAfter = productBootstrapSchema.parse(await grantAfterReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect([...grantAfter.stations].sort()).toEqual([...configuredStations].sort());
  expect([grantAfter.role, grantAfter.airlines, grantAfter.capabilities]).toEqual([grantBefore.role, grantBefore.airlines, grantBefore.capabilities]);
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming");
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  const code = await registerNativePortable(page, "Synthetic Seats preparation client");
  await associateNativeProfile(page);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const currentReply = await page.request.get(namingPath + "/current"); expect(currentReply.status()).toBe(200);
  const named = currentNamingSchema.parse(await currentReply.json());
  expect(named.state).toBe("named"); if (named.state !== "named") throw Error("The native named association must exist before the capture probe.");
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId), leg = before.state.passengerLegs.find(row => row.id === "pax-002-leg-102")!;
  const person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!, flight = before.state.flights.find(row => row.id === leg.flightLegId)!, coupon = before.state.coupons.find(row => row.id === leg.couponId)!;
  const target = before.state.seats.find(row => row.flightLegId === flight.id && row.label === "20C")!, newer = before.state.seats.find(row => row.flightLegId === flight.id && row.label === "20D")!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, hold: null, seat: null }); expect(target).toBeTruthy(); expect(newer).toBeTruthy(); expect(target.id).not.toBe(newer.id);
  expect([target, newer].map(row => [row.cabin, row.passengerLegId])).toEqual([[coupon.cabin, null], [coupon.cabin, null]]);
  const name = person.givenName + " " + person.familyName, reservationLegs = before.state.passengerLegs.filter(row => row.flightLegId === flight.id && reservation.passengerIds.includes(row.passengerId)), targetIndex = reservationLegs.findIndex(row => row.id === leg.id);
  expect(targetIndex).toBeGreaterThanOrEqual(0);
  const reservationNames = reservationLegs.map(row => { const passenger = before.state.passengers.find(person => person.id === row.passengerId)!; return passenger.givenName + " " + passenger.familyName; });
  expect(new Set(reservationNames).size).toBe(reservationLegs.length);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const workstation = owned.workstations.find(row => row.mode === "lobby")!; expect(workstation).toBeTruthy();
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), context = page.getByRole("region", { name: "Operating context", exact: true });
  await expect(roster.locator("tbody > tr")).toHaveCount(reservationLegs.length);
  const targetButton = roster.locator("tbody > tr").nth(targetIndex).getByRole("button", { name, exact: true }); await expect(targetButton).toHaveAttribute("id", "passenger-traveller-" + leg.id); await targetButton.click(); await expect(targetButton).toHaveAttribute("aria-pressed", "true");
  const seatsTab = page.getByRole("tab", { name: "Seats", exact: true }), overviewTab = page.getByRole("tab", { name: "Overview", exact: true }); await seatsTab.click();
  const map = page.getByRole("region", { name: "Seat map", exact: true }); await expect(map).toBeVisible(); await expect(roster).toBeHidden();
  await expect(map.getByRole("heading", { name: "Choose a seat for " + name, exact: true })).toBeVisible(); await expect(map.getByRole("combobox", { name: "Seat traveller", exact: true })).toContainText(name);
  const chooseTarget = map.getByRole("button", { name: "Seat " + target.label + ", free", exact: true }), chooseNewer = map.getByRole("button", { name: "Seat " + newer.label + ", free", exact: true });
  await expect(chooseTarget).toBeEnabled(); await expect(chooseNewer).toBeEnabled(); await chooseTarget.click(); await expect(chooseTarget).toHaveAttribute("aria-pressed", "true");
  const submit = map.getByRole("button", { name: "Assign " + target.label, exact: true }); await expect(submit).toBeEnabled();
  const originalKey = "airline-original-runs-v1:named:" + fixture.actorId;
  const localBefore = await page.evaluate(key => sessionStorage.getItem(key), originalKey);
  expect(retainedOriginalIndexSchema.parse(JSON.parse(localBefore ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId)).toEqual([]);
  const events: { order: number; event: string; released: boolean; status?: number }[] = [];
  let released = false, claimed = false, closed = false, barrierError: Error | null = null, capturedRequest: import("@playwright/test").Request | null = null;
  const record = (event: string, status?: number) => { if (events.length < 16) events.push({ order: events.length + 1, event, released, ...(status === undefined ? {} : { status }) }); };
  const started = Promise.withResolvers<ReturnType<typeof currentNamingSchema.parse>>(), gate = Promise.withResolvers<void>(), delivered = Promise.withResolvers<void>();
  void started.promise.catch(() => {}); void delivered.promise.catch(() => {});
  const pattern = (url: URL) => url.pathname === namingPath + "/current";
  const observe = (response: import("@playwright/test").Response) => {
    if (response.request() !== capturedRequest) return;
    record("exact-browser-response", response.status());
    if (!released) { barrierError = Error("Native naming response arrived before the owned caller release."); started.reject(barrierError); }
  };
  const abandon = () => { closed = true; record("page-closed"); gate.resolve(); if (!claimed) { const failure = Error("The page closed before capture."); started.reject(failure); delivered.reject(failure); } };
  page.on("response", observe); page.once("close", abandon);
  const handler = async (route: import("@playwright/test").Route) => {
    if (claimed || route.request().method() !== "GET") { await route.fallback(); return; }
    claimed = true; capturedRequest = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), body = await response.body();
      expect(response.status()).toBe(200); const capture = currentNamingSchema.parse(JSON.parse(body.toString())); expect(capture).toEqual(named);
      record("native-response-fetched", response.status()); started.resolve(capture); await gate.promise;
      if (closed) throw Error("The captured page closed before delivery.");
      record("delivery-attempt"); await route.fulfill({ response, body });
      const observed = await capturedRequest.response(); expect(observed).not.toBeNull(); expect(await observed!.finished()).toBeNull();
      if (barrierError) throw barrierError;
      delivered.resolve();
    } catch (failure) { started.reject(failure); delivered.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); page.off("close", abandon); record("owner-cleanup"); }
  };
  await page.route(pattern, handler);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], receiptPromises: Promise<ReturnType<typeof receiptSchema.parse>>[] = [];
  const noteRequest = (request: import("@playwright/test").Request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); record("command-post"); }
  };
  const noteReceipt = (response: import("@playwright/test").Response) => {
    if (response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands") {
      expect(response.status()).toBe(200); const pending = response.json().then(value => receiptSchema.parse(value)); void pending.catch(() => {}); receiptPromises.push(pending);
    }
  };
  page.on("request", noteRequest); page.on("response", noteReceipt);
  const release = () => { if (!released) { released = true; record("caller-release"); gate.resolve(); } };
  try {
    await submit.click(); await started.promise; expect(writes).toHaveLength(0);
    expect(await page.evaluate(key => sessionStorage.getItem(key), originalKey)).toBe(localBefore);
    await chooseNewer.click(); await expect(chooseNewer).toHaveAttribute("aria-pressed", "true");
    await overviewTab.click(); await expect(map).toBeHidden(); await expect(roster).toBeVisible(); await expect(targetButton).toHaveAttribute("aria-pressed", "true");
    await expect(context).toContainText(fixture.run.runId.slice(0, 8)); await expect(context).toContainText(flight.displayFlight); record("seats-departed");
    release(); await delivered.promise;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await seatsTab.click(); await expect(map).toBeVisible(); await expect(map.getByRole("heading", { name: "Choose a seat for " + name, exact: true })).toBeVisible();
    const after = await currentNativeRun(page, fixture.run.runId), localAfter = await page.evaluate(key => sessionStorage.getItem(key), originalKey);
    const local = retainedOriginalIndexSchema.parse(JSON.parse(localAfter ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId);
    const negative = { leg, target, newer, returnedLeg: after.state.passengerLegs.find(row => row.id === leg.id), returnedTarget: after.state.seats.find(row => row.id === target.id), returnedNewer: after.state.seats.find(row => row.id === newer.id), writes, localOriginals: local.map(row => ({ kind: row.kind, state: row.state, operationId: row.kind === "run-command" ? row.envelope.operationId : null })), assignmentAuditIds: after.state.audit.filter(row => row.command === "assignSeat").map(row => row.operationId), events, prematureDelivery: !!barrierError };
    const negativePath = info.outputPath("native-seat-preparation-negative-facts.json"); await writeFile(negativePath, JSON.stringify(negative, null, 2)); await info.attach("native-seat-preparation-negative-facts", { path: negativePath, contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-seat-preparation-return.png"), fullPage: true });
    expect(barrierError).toBeNull(); expect(events.filter(row => row.event === "exact-browser-response")).toHaveLength(1); expect(events.find(row => row.event === "exact-browser-response")!.released).toBe(true);
    expect(writes).toHaveLength(0);
    expect(localAfter).toBe(localBefore); expect(local).toEqual([]);
    expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.audit).toEqual(before.state.audit);
    await expect(chooseNewer).toHaveAttribute("aria-pressed", "true");
    const feedback = map.getByRole("status", { name: "Seat assignment for " + name, exact: true }); await expect(feedback).toContainText("Not attempted"); await expect(feedback).not.toContainText("Unconfirmed"); await expect(feedback).not.toContainText("Original ");
    await expect(map.getByRole("button", { name: "Resolve original seat assignment for " + name, exact: true })).toHaveCount(0); await expect(page.getByText("Original request unresolved", { exact: true })).toHaveCount(0);
    const freshSubmit = map.getByRole("button", { name: "Assign " + newer.label, exact: true }); await expect(freshSubmit).toBeEnabled();
    const freshNaming = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === namingPath + "/current");
    record("fresh-owner-submit"); await freshSubmit.click(); const fresh = await freshNaming; expect(fresh.status()).toBe(200); expect(currentNamingSchema.parse(await fresh.json())).toEqual(named);
    await expect(feedback).toContainText("Completed"); expect(writes).toHaveLength(1); const receipts = await Promise.all(receiptPromises); expect(receipts).toHaveLength(1); const receipt = receipts[0]!;
    expect(writes[0]).toEqual({ operationId: receipt.operationId, command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: newer.revision }, payload: { passengerLegId: leg.id, seat: newer.label } }); expect(receipt.outcome.status).toBe("committed");
    const assigned = await currentNativeRun(page, fixture.run.runId), assignedLeg = assigned.state.passengerLegs.find(row => row.id === leg.id)!, assignedSeat = assigned.state.seats.find(row => row.id === newer.id)!;
    expect(assignedLeg).toMatchObject({ accepted: false, boarded: false, hold: null, seat: newer.label, revision: leg.revision + 1 }); expect(assignedSeat).toMatchObject({ passengerLegId: leg.id, revision: newer.revision + 1 }); expect(assigned.state.seats.find(row => row.id === target.id)).toEqual(target);
    expect(assigned.state.passengerLegs.filter(row => row.id !== leg.id)).toEqual(before.state.passengerLegs.filter(row => row.id !== leg.id)); expect(assigned.state.seats.filter(row => row.id !== newer.id)).toEqual(before.state.seats.filter(row => row.id !== newer.id));
    expect(assigned.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(assigned.state.bags).toEqual(before.state.bags); expect(assigned.state.printJobs).toEqual(before.state.printJobs);
    expect(assigned.state.audit.filter(row => row.command === "assignSeat").map(row => row.operationId)).toEqual([receipt.operationId]);
    const originalPath = nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + receipt.operationId;
    const originalReply = await page.request.get(originalPath); expect(originalReply.status()).toBe(200);
    const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(writes[0]); expect(original.receipt).toEqual(receipt);
    expect(original.clientAttribution).toMatchObject({ associationId: named.association.associationId, associationRevision: named.association.revision, profileId: named.association.profile.id, code, station: named.association.station });
    await chooseTarget.click(); await expect(chooseTarget).toHaveAttribute("aria-pressed", "true");
    const lookup = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === originalPath);
    record("exact-original-recovery"); await map.getByRole("button", { name: "Resolve original seat assignment for " + name, exact: true }).click(); const recoveredReply = await lookup; expect(recoveredReply.status()).toBe(200); const recovered = originalRunResultSchema.parse(await recoveredReply.json()); expect(recovered).toEqual(original);
    await expect(feedback).toContainText("Completed"); await expect(chooseTarget).toHaveAttribute("aria-pressed", "true"); await expect(map.getByRole("button", { name: "Assign " + target.label, exact: true })).toBeEnabled(); expect(writes).toHaveLength(1);
    await overviewTab.click(); await expect(map).toBeHidden(); await seatsTab.click(); await expect(map).toBeVisible(); await expect(chooseTarget).toHaveAttribute("aria-pressed", "true"); expect(writes).toHaveLength(1);
    const final = await currentNativeRun(page, fixture.run.runId); expect(final.state.passengerLegs).toEqual(assigned.state.passengerLegs); expect(final.state.seats).toEqual(assigned.state.seats); expect(final.state.audit).toEqual(assigned.state.audit);
    const retained = retainedOriginalIndexSchema.parse(JSON.parse(await page.evaluate(key => sessionStorage.getItem(key), originalKey) ?? "[]")).filter(row => row.kind === "run-command" && row.runId === fixture.run.runId);
    expect(retained).toHaveLength(1); if (retained[0]!.kind === "run-command") { expect(retained[0]!.envelope).toEqual(writes[0]); expect(retained[0]!.naming).toEqual({ associationId: named.association.associationId, captureReference: named.association.captureReference }); }
    await info.attach("native-seat-preparation-current-owner-facts", { body: JSON.stringify({ writes, receipts, assignedLeg, assignedSeat, original, recovered, retained, events }), contentType: "application/json" });
  } finally {
    release(); if (claimed) await delivered.promise.catch(() => {}); await page.unroute(pattern, handler).catch(() => {});
    page.off("response", observe); page.off("close", abandon); page.off("request", noteRequest); page.off("response", noteReceipt);
    const orderingPath = info.outputPath("native-seat-preparation-held-order.json"); await writeFile(orderingPath, JSON.stringify({ events, claimed, released, closed, prematureDelivery: !!barrierError }, null, 2)); await info.attach("native-seat-preparation-held-order", { path: orderingPath, contentType: "application/json" });
  }
});

test("Passenger outputs the exact issued virtual pass without repeating acceptance or issuance", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises");
  const receiptPath = info.outputPath("certified-build-receipt.json");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, receiptPath);
  await info.attach("prepared-build-receipt", { path: receiptPath, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const registered = owned.workstations.find(row => row.mode === "lobby")!; expect(registered).toBeTruthy();
  const initial = await currentNativeRun(page, fixture.run.runId);
  const maya = initial.state.passengers.find(row => row.id === "pax-001")!;
  const reservation = initial.state.reservations.find(row => row.id === maya.reservationId)!;
  const leg = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const seat = initial.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null });
  expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(initial.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  const assigned = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: registered.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } });
  expect(assigned.status()).toBe(200); expect(receiptSchema.parse(await assigned.json()).outcome.status).toBe("committed");
  const admitted = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/passenger-desk`);
  expect(admitted.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admitted.json()).module.status).toBe("ready");
  const beforeCheckIn = await currentNativeRun(page, fixture.run.runId), selected = beforeCheckIn.state.passengerLegs.find(row => row.id === leg.id)!;
  expect(selected).toMatchObject({ accepted: false, boarded: false, seat: "20A", boardingDocumentId: null });
  const originals: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") originals.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/overview?runId=${fixture.run.runId}`);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  const name = `${maya.givenName} ${maya.familyName}`;
  const mayaButton = roster.getByRole("button", { name, exact: true });
  await expect(mayaButton).toHaveAttribute("id", `passenger-traveller-${leg.id}`);
  const siblingLeg = beforeCheckIn.state.passengerLegs.find(row => row.flightLegId === leg.flightLegId && row.id !== leg.id && reservation.passengerIds.includes(row.passengerId))!;
  expect(siblingLeg).toBeTruthy(); const sibling = beforeCheckIn.state.passengers.find(row => row.id === siblingLeg.passengerId)!, siblingName = `${sibling.givenName} ${sibling.familyName}`;
  const siblingChoice = roster.getByRole("checkbox", { name: `Select ${siblingName}`, exact: true });
  await expect(siblingChoice).toHaveAttribute("id", `passenger-select-${siblingLeg.id}`); await siblingChoice.uncheck();
  await mayaButton.click(); await page.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click();
  await expect(page.getByRole("status", { name: "Party check-in results", exact: true }).getByRole("group", { name: `Check-in result for ${name}`, exact: true })).toContainText("Completed");
  expect(originals).toHaveLength(1); expect(originals[0]).toMatchObject({ command: "checkIn", workstationId: registered.workstationId, expected: { passengerLegRevision: selected.revision }, payload: { passengerLegId: selected.id } });
  const issued = await currentNativeRun(page, fixture.run.runId), accepted = issued.state.passengerLegs.find(row => row.id === leg.id)!;
  const document = issued.state.boardingDocuments.find(row => row.id === accepted.boardingDocumentId)!;
  expect(accepted).toMatchObject({ accepted: true, boarded: false, seat: "20A" });
  expect(document).toMatchObject({ passengerLegId: leg.id, seat: "20A", revision: 1, outputState: "issued", synthetic: true });
  expect(issued.state.boardingDocuments.filter(row => row.passengerLegId === leg.id)).toHaveLength(1);
  expect(issued.state.passengerLegs.find(row => row.id === siblingLeg.id)).toEqual(siblingLeg);
  const workstation = issued.state.workstations.find(row => row.id === registered.workstationId)!;
  const printer = issued.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!;
  expect(printer).toBeTruthy(); expect(printer.state).toBe("online");
  expect(issued.state.printJobs.filter(row => row.documentId === document.id)).toHaveLength(0);
  await info.attach("native-issued-pass-prerequisites", { body: JSON.stringify({ runId: issued.runId, legId: leg.id, accepted: accepted.accepted, boarded: accepted.boarded, documentId: document.id, documentRevision: document.revision, seat: document.seat, ownPrinterId: printer.id, checkInOperationId: originals[0]!.operationId }), contentType: "application/json" });
  const inspector = page.getByRole("region", { name: "Active traveller", exact: true });
  await expect(inspector.getByRole("heading", { name: "Virtual boarding pass", exact: true })).toBeVisible();
  await expect(inspector).toContainText(name); await expect(inspector).toContainText("Seat 20A · revision 1");
  const token = inspector.getByRole("textbox", { name: "Virtual boarding pass token", exact: true });
  await expect(token).toHaveValue(document.token); await expect(token).toHaveAttribute("readonly", "");
  await token.focus(); expect(await token.evaluate(input => input instanceof HTMLInputElement && input.selectionStart === 0 && input.selectionEnd === input.value.length)).toBe(true);
  await expect(inspector).toContainText("Output required");
  const output = inspector.getByRole("button", { name: "Output pass", exact: true }); await expect(output).toBeEnabled();
  const replyPending = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "printDocument");
  await output.click(); const reply = await replyPending; expect(reply.status()).toBe(200);
  const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed");
  expect(originals).toHaveLength(2); const printOriginal = originals[1]!;
  expect(printOriginal).toMatchObject({ command: "printDocument", workstationId: registered.workstationId, expected: { documentRevision: document.revision }, payload: { documentId: document.id, documentKind: "pass", deviceId: printer.id } });
  expect(receipt.operationId).toBe(printOriginal.operationId);
  const jobUpdates = receipt.changes.updates.flatMap(update => update.collection === "printJobs" ? [update.entity] : []); expect(jobUpdates).toHaveLength(1);
  const job = jobUpdates[0]!; expect(job).toMatchObject({ id: `print-${printOriginal.operationId}`, documentId: document.id, documentKind: "pass", documentRevision: document.revision, deviceId: printer.id, workstationId: registered.workstationId, state: "pending" });
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === job.id)?.state).toBe("succeeded");
  await expect(inspector).toContainText("Completed"); await expect(inspector.getByRole("button", { name: "Reprint pass", exact: true })).toBeEnabled();
  const completed = await currentNativeRun(page, fixture.run.runId), current = completed.state.boardingDocuments.find(row => row.id === document.id)!;
  expect(current).toEqual({ ...document, outputState: "succeeded" });
  expect(completed.state.passengerLegs).toEqual(issued.state.passengerLegs); expect(completed.state.seats).toEqual(issued.state.seats); expect(completed.state.bags).toEqual(issued.state.bags);
  expect(completed.clock).toEqual(issued.clock); expect(completed.clock.state).toBe("paused");
  expect(completed.state.printJobs.filter(row => row.documentId === document.id)).toHaveLength(1);
  expect(completed.state.audit.filter(row => row.command === "checkIn").map(row => row.operationId)).toEqual([originals[0]!.operationId]);
  expect(completed.state.audit.filter(row => row.command === "printDocument").map(row => row.operationId)).toEqual([printOriginal.operationId]);
  const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${printOriginal.operationId}`); expect(originalReply.status()).toBe(200);
  const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(printOriginal); expect(original.receipt).toEqual(receipt);
  const siblingButton = roster.getByRole("button", { name: siblingName, exact: true }); await expect(siblingButton).toHaveAttribute("id", `passenger-traveller-${siblingLeg.id}`); await siblingButton.click();
  await expect(inspector).toContainText("Check in this traveller to issue their virtual pass."); await expect(token).toHaveCount(0); await expect(inspector.getByRole("button", { name: "Output pass", exact: true })).toHaveCount(0);
  await mayaButton.click(); await expect(token).toHaveValue(document.token); expect(originals).toHaveLength(2);
  const returned = await currentNativeRun(page, fixture.run.runId); expect(returned.state.passengerLegs).toEqual(completed.state.passengerLegs); expect(returned.state.boardingDocuments).toEqual(completed.state.boardingDocuments); expect(returned.state.printJobs).toEqual(completed.state.printJobs); expect(returned.state.audit).toEqual(completed.state.audit);
  await info.attach("native-output-independent-result", { body: JSON.stringify({ originalOperationId: printOriginal.operationId, documentId: document.id, documentRevision: document.revision, seat: document.seat, sameIssuedToken: current.token === document.token, sameAcceptance: true, jobId: job.id, jobState: "succeeded", printJobs: 1, pausedSimulation: true, noAdditionalPostOnTravellerReturn: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-passenger-current-pass-output.png"), fullPage: true });
});

test("Passenger accepts one exact bag and reprints its existing tag without loading it", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises");
  const receiptPath = info.outputPath("certified-build-receipt.json"); await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, receiptPath);
  await info.attach("prepared-build-receipt", { path: receiptPath, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const registered = owned.workstations.find(row => row.mode === "lobby")!; expect(registered).toBeTruthy();
  const initial = await currentNativeRun(page, fixture.run.runId), person = initial.state.passengers.find(row => row.id === "pax-001")!;
  const reservation = initial.state.reservations.find(row => row.id === person.reservationId)!, leg = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const seat = initial.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null });
  expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(initial.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  const assignment = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: registered.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } });
  expect(assignment.status()).toBe(200); expect(receiptSchema.parse(await assignment.json()).outcome.status).toBe("committed");
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!;
  const checkIn = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command: "checkIn", workstationId: registered.workstationId, expected: { passengerLegRevision: seated.revision }, payload: { passengerLegId: seated.id } } });
  expect(checkIn.status()).toBe(200); expect(receiptSchema.parse(await checkIn.json()).outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), accepted = before.state.passengerLegs.find(row => row.id === leg.id)!;
  const workstation = before.state.workstations.find(row => row.id === registered.workstationId)!, printer = before.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!;
  expect(accepted).toMatchObject({ accepted: true, boarded: false, seat: seat.label }); expect(printer).toBeTruthy(); expect(printer.state).toBe("online");
  expect(before.state.bags.filter(row => row.passengerLegId === leg.id)).toEqual([]);
  const admitted = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admitted.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admitted.json()).module.status).toBe("ready");
  const name = person.givenName + " " + person.familyName, writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), traveller = roster.getByRole("button", { name, exact: true });
  await expect(traveller).toHaveAttribute("id", "passenger-traveller-" + leg.id); await traveller.click();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(name);
  await info.attach("native-bag-prerequisites", { body: JSON.stringify({ runId: before.runId, legId: leg.id, revision: accepted.revision, accepted: accepted.accepted, boarded: accepted.boarded, currentDocumentId: accepted.boardingDocumentId, ownPrinterId: printer.id, bagCount: 0 }), contentType: "application/json" });
  const bagsTab = page.getByRole("tab", { name: "Bags", exact: true }); await expect(bagsTab).toBeVisible(); await bagsTab.click();
  const bags = page.getByRole("region", { name: "Bags for " + name, exact: true }); await expect(bags.getByRole("heading", { name: "Bags · " + name, exact: true })).toBeVisible();
  const weight = bags.getByRole("spinbutton", { name: "Bag weight (kg)", exact: true }), accept = bags.getByRole("button", { name: "Accept one bag", exact: true });
  await expect(weight).toHaveValue("18"); await expect(accept).toBeEnabled(); await weight.fill("24"); await accept.click();
  expect(await weight.evaluate(input => input instanceof HTMLInputElement && input.validity.rangeOverflow)).toBe(true); expect(writes).toEqual([]);
  await weight.fill("18.5");
  const acceptedReply = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "acceptBag");
  await accept.click(); const reply = await acceptedReply; expect(reply.status()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed");
  expect(writes).toHaveLength(1); const original = writes[0]!;
  expect(original).toEqual({ operationId: receipt.operationId, command: "acceptBag", workstationId: registered.workstationId, expected: { passengerLegRevision: accepted.revision }, payload: { passengerLegId: leg.id, weightKg: 18.5, deviceId: printer.id } });
  const bagUpdates = receipt.changes.updates.flatMap(update => update.collection === "bags" ? [update.entity] : []), jobUpdates = receipt.changes.updates.flatMap(update => update.collection === "printJobs" ? [update.entity] : []);
  expect(bagUpdates).toHaveLength(1); expect(jobUpdates).toHaveLength(1); const bag = bagUpdates[0]!, job = jobUpdates[0]!;
  expect(bag).toMatchObject({ id: "bag-" + leg.id, passengerLegId: leg.id, weightKg: 18.5, accepted: true, loaded: false, revision: 1, tagOutputState: "pending", synthetic: true }); expect(bag.licensePlate).toMatch(/^\d{10}$/);
  expect(job).toMatchObject({ id: "print-" + receipt.operationId, documentId: bag.id, documentKind: "bag", documentRevision: bag.revision, deviceId: printer.id, workstationId: registered.workstationId, state: "pending" });
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === job.id)?.state).toBe("succeeded");
  await expect(bags).toContainText("Tag " + bag.licensePlate); await expect(bags).toContainText("18.5 kg · Accepted · Not yet loaded"); await expect(bags).toContainText("Completed"); await expect(accept).toBeDisabled();
  const completed = await currentNativeRun(page, fixture.run.runId), currentBag = completed.state.bags.find(row => row.id === bag.id)!;
  expect(currentBag).toEqual({ ...bag, tagOutputState: "succeeded" }); expect(completed.state.bags.filter(row => row.passengerLegId === leg.id)).toHaveLength(1);
  expect(completed.state.passengerLegs.find(row => row.id === leg.id)).toEqual({ ...accepted, revision: accepted.revision + 1 });
  expect(completed.state.passengerLegs.filter(row => row.id !== leg.id)).toEqual(before.state.passengerLegs.filter(row => row.id !== leg.id)); expect(completed.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(completed.state.seats).toEqual(before.state.seats); expect(completed.clock).toEqual(before.clock);
  const originalReply = await page.request.get(nativeOperating + "/originals/runs/" + before.runId + "/operations/" + original.operationId); expect(originalReply.status()).toBe(200); const retained = originalRunResultSchema.parse(await originalReply.json()); expect(retained.envelope).toEqual(original); expect(retained.receipt).toEqual(receipt);
  const reprintedReply = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "reprintDocument");
  await bags.getByRole("button", { name: "Reprint bag tag", exact: true }).click(); const reprintReply = await reprintedReply; expect(reprintReply.status()).toBe(200); const reprintReceipt = receiptSchema.parse(await reprintReply.json()); expect(reprintReceipt.outcome.status).toBe("committed");
  expect(writes).toHaveLength(2); expect(writes[1]).toEqual({ operationId: reprintReceipt.operationId, command: "reprintDocument", workstationId: registered.workstationId, expected: { documentRevision: currentBag.revision }, payload: { documentId: bag.id, documentKind: "bag", deviceId: printer.id } });
  const reprintJobs = reprintReceipt.changes.updates.flatMap(update => update.collection === "printJobs" ? [update.entity] : []); expect(reprintJobs).toHaveLength(1); expect(reprintJobs[0]).toMatchObject({ documentId: bag.id, documentKind: "bag", documentRevision: currentBag.revision, state: "pending" });
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === reprintJobs[0]!.id)?.state).toBe("succeeded");
  const final = await currentNativeRun(page, fixture.run.runId); expect(final.state.bags).toEqual(completed.state.bags); expect(final.state.passengerLegs).toEqual(completed.state.passengerLegs); expect(final.state.boardingDocuments).toEqual(completed.state.boardingDocuments); expect(final.state.seats).toEqual(completed.state.seats);
  expect(final.state.printJobs.filter(row => row.documentId === bag.id)).toHaveLength(2); expect(final.state.audit.filter(row => row.command === "acceptBag").map(row => row.operationId)).toEqual([original.operationId]); expect(final.state.audit.filter(row => row.command === "reprintDocument").map(row => row.operationId)).toEqual([reprintReceipt.operationId]); expect(final.clock).toEqual(before.clock);
  const reprintOriginalReply = await page.request.get(nativeOperating + "/originals/runs/" + before.runId + "/operations/" + reprintReceipt.operationId); expect(reprintOriginalReply.status()).toBe(200); const reprintOriginal = originalRunResultSchema.parse(await reprintOriginalReply.json()); expect(reprintOriginal.envelope).toEqual(writes[1]); expect(reprintOriginal.receipt).toEqual(reprintReceipt);
  await info.attach("native-bag-independent-result", { body: JSON.stringify({ original, bag: currentBag, initialJob: job, reprint: writes[1], reprintJobId: reprintJobs[0]!.id, oneIdentity: true, acceptedNotLoaded: true, originals: [retained.envelope.operationId, reprintOriginal.envelope.operationId] }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-bag-record-and-reprint.png"), fullPage: true });
});

test("Passenger loads receipt-era reservation History after audit rollover and retains its own task scroll", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises");
  const { operationalHistorySchema } = await import("@airline/contracts");
  const receiptPath = info.outputPath("certified-build-receipt.json"); await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, receiptPath);
  await info.attach("prepared-build-receipt", { path: receiptPath, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const registered = owned.workstations.find(row => row.mode === "lobby")!; expect(registered).toBeTruthy();
  const initial = await currentNativeRun(page, fixture.run.runId), person = initial.state.passengers.find(row => row.id === "pax-001")!;
  const reservation = initial.state.reservations.find(row => row.id === person.reservationId)!;
  let leg = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const flight = initial.state.flights.find(row => row.id === leg.flightLegId)!, zone = initial.state.stations.find(row => row.code === flight.departureStation)!.timeZone;
  expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null });
  const seats = new Map(initial.state.seats.filter(row => row.flightLegId === leg.flightLegId).map(row => [row.label, row]));
  const startSeat = seats.get("20A")!; expect(startSeat.passengerLegId).toBeNull(); expect(startSeat.cabin).toBe(initial.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  async function command(name: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: name, workstationId: registered.workstationId, expected, payload });
    const response = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope }); expect(response.status()).toBe(200);
    const receipt = receiptSchema.parse(await response.json()); expect(receipt.operationId).toBe(envelope.operationId); expect(receipt.outcome.status).toBe("committed"); return { envelope, receipt };
  }
  await command("assignSeat", { passengerLegId: leg.id, seat: startSeat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: startSeat.revision });
  leg = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!;
  await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision });
  const accepted = await currentNativeRun(page, fixture.run.runId); leg = accepted.state.passengerLegs.find(row => row.id === leg.id)!;
  const document = accepted.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!, workstation = accepted.state.workstations.find(row => row.id === registered.workstationId)!;
  const passPrinter = accepted.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!, bagPrinter = accepted.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!;
  expect(document).toMatchObject({ revision: 1, seat: "20A" }); expect(passPrinter).toBeTruthy(); expect(bagPrinter).toBeTruthy();
  await command("failNextOutput", { deviceId: passPrinter.id });
  const print = await command("printDocument", { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: document.revision });
  const printJobs = print.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); expect(printJobs).toHaveLength(1); const printJob = printJobs[0]!; expect(printJob.state).toBe("pending");
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === printJob.id)?.state).toBe("failed");
  const reprint = await command("reprintDocument", { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: document.revision });
  const reprintJobs = reprint.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); expect(reprintJobs).toHaveLength(1);
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === reprintJobs[0]!.id)?.state).toBe("succeeded");
  const bagAccepted = await command("acceptBag", { passengerLegId: leg.id, weightKg: 18.5, deviceId: bagPrinter.id }, { passengerLegRevision: leg.revision });
  const bags = bagAccepted.receipt.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : []), bagJobs = bagAccepted.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); expect(bags).toHaveLength(1); expect(bagJobs).toHaveLength(1); expect(bags[0]!).toMatchObject({ accepted: true, loaded: false, weightKg: 18.5 });
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === bagJobs[0]!.id)?.state).toBe("succeeded");
  const prepared = await currentNativeRun(page, fixture.run.runId); leg = prepared.state.passengerLegs.find(row => row.id === leg.id)!;
  for (const row of prepared.state.seats.filter(row => row.flightLegId === leg.flightLegId)) seats.set(row.label, row);
  const movedIds: string[] = [];
  for (let index = 0; index < 205; index++) {
    const target = seats.get(index % 2 === 0 ? "20C" : "20A")!; expect(target.passengerLegId).toBeNull();
    const moved = await command("assignSeat", { passengerLegId: leg.id, seat: target.label }, { passengerLegRevision: leg.revision, targetSeatRevision: target.revision }); movedIds.push(moved.envelope.operationId);
    leg = moved.receipt.changes.updates.flatMap(row => row.collection === "passengerLegs" ? [row.entity] : []).find(row => row.id === leg.id)!; expect(leg).toBeTruthy();
    for (const row of moved.receipt.changes.updates.flatMap(row => row.collection === "seats" ? [row.entity] : [])) seats.set(row.label, row);
  }
  const before = await currentNativeRun(page, fixture.run.runId), currentDocument = before.state.boardingDocuments.find(row => row.id === document.id)!;
  expect(currentDocument).toMatchObject({ id: document.id, revision: 206, seat: "20C" }); expect(currentDocument.token).not.toBe(document.token); expect(before.clock.state).toBe("paused");
  expect(before.state.audit).toHaveLength(200); expect(before.state.audit.some(row => row.operationId === print.envelope.operationId)).toBe(false);
  const historyPath = root + "/history?reservationId=" + encodeURIComponent(reservation.id);
  const latestReply = await page.request.get(historyPath); expect(latestReply.status()).toBe(200); const newest = operationalHistorySchema.parse(await latestReply.json()); expect(newest.entries).toHaveLength(100); expect(newest.nextBefore).toBeTruthy();
  const olderReply = await page.request.get(historyPath + "&before=" + newest.nextBefore); expect(olderReply.status()).toBe(200); const older = operationalHistorySchema.parse(await olderReply.json()); expect(older.entries).toHaveLength(100); expect(older.nextBefore).toBeTruthy();
  const oldestReply = await page.request.get(historyPath + "&before=" + older.nextBefore); expect(oldestReply.status()).toBe(200); const oldest = operationalHistorySchema.parse(await oldestReply.json()); expect(oldest.entries.length).toBeGreaterThan(0); expect(oldest.nextBefore).toBeUndefined();
  const all = [...newest.entries, ...older.entries, ...oldest.entries]; expect(new Set(all.map(row => row.sequence)).size).toBe(all.length); expect(all.map(row => row.sequence)).toEqual(all.map(row => row.sequence).toSorted((a, b) => b - a));
  for (const operationId of movedIds) expect(all.some(row => row.operationId === operationId)).toBe(true);
  const originalPrint = all.find(row => row.operationId === print.envelope.operationId)!;
  expect(originalPrint).toMatchObject({ command: "printDocument", actorKind: "employee", workstationId: registered.workstationId, outcome: { status: "committed" } });
  expect(originalPrint.facts).toEqual(expect.arrayContaining([{ label: "Seat", value: "20A" }, { label: "Pass revision", value: "1" }, { label: "Output job", value: printJob.id }, { label: "Printer", value: passPrinter.id }]));
  const deviceEntry = all.find(row => row.actorKind === "device" && row.facts.some(fact => fact.label === "Output job" && fact.value === printJob.id))!; expect(deviceEntry).toBeTruthy();
  const bagEntry = all.find(row => row.operationId === bagAccepted.envelope.operationId)!; expect(bagEntry.facts).toEqual(expect.arrayContaining([{ label: "Bag tag", value: bags[0]!.licensePlate }, { label: "Weight kg", value: "18.5" }]));
  const originalReply = await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + print.envelope.operationId); expect(originalReply.status()).toBe(200); const retained = originalRunResultSchema.parse(await originalReply.json()); expect(retained.envelope).toEqual(print.envelope); expect(retained.receipt).toEqual(print.receipt);
  const admitted = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admitted.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admitted.json()).module.status).toBe("ready");
  const name = person.givenName + " " + person.familyName, writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), traveller = roster.getByRole("button", { name, exact: true });
  await expect(traveller).toHaveAttribute("id", "passenger-traveller-" + leg.id); await traveller.click();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(name);
  await info.attach("native-history-prerequisites", { body: JSON.stringify({ runId: before.runId, reservationId: reservation.id, locator: reservation.locator, exactLegId: leg.id, currentDocumentRevision: currentDocument.revision, currentSeat: currentDocument.seat, boundedAuditRows: before.state.audit.length, retainedRows: all.length, pageSizes: [newest.entries.length, older.entries.length, oldest.entries.length], cursors: [newest.nextBefore, older.nextBefore], originalPrint, deviceEntry, bagEntry, originalGetStatus: originalReply.status(), source: "real Native commands/receipt/job records, not inserted audit rows" }), contentType: "application/json" });
  const historyTab = page.getByRole("tab", { name: "History", exact: true }); await expect(historyTab).toBeVisible(); await historyTab.click();
  const history = page.getByRole("region", { name: "Reservation history", exact: true }), records = history.getByRole("region", { name: "Reservation history records", exact: true });
  await expect(history.getByRole("heading", { name: "History · " + reservation.locator, exact: true })).toBeVisible();
  const operationCells = () => records.getByRole("cell", { name: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/ });
  await expect(records.getByRole("row")).toHaveCount(101); expect(await operationCells().allTextContents()).toEqual(newest.entries.map(row => row.operationId));
  const loadOlder = history.getByRole("button", { name: "Load older", exact: true }); await expect(loadOlder).toBeEnabled(); await loadOlder.click();
  await expect(records.getByRole("row")).toHaveCount(201); expect(await operationCells().allTextContents()).toEqual([...newest.entries, ...older.entries].map(row => row.operationId));
  await expect(loadOlder).toBeEnabled(); await loadOlder.click(); await expect(records.getByRole("row")).toHaveCount(all.length + 1); await expect(loadOlder).toBeDisabled();
  expect(await operationCells().allTextContents()).toEqual(all.map(row => row.operationId));
  const originalRow = records.getByRole("row").filter({ has: page.getByRole("cell", { name: originalPrint.operationId, exact: true }) });
  await expect(originalRow).toContainText(originalPrint.command); await expect(originalRow).toContainText(originalPrint.actorId); await expect(originalRow).toContainText(originalPrint.actorKind); await expect(originalRow).toContainText(originalPrint.workstationId);
  for (const fact of originalPrint.facts) { await expect(originalRow).toContainText(fact.label); await expect(originalRow).toContainText(fact.value); }
  const simulatedTime = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(originalPrint.simulationTime));
  await expect(originalRow.locator(`time[datetime="${originalPrint.simulationTime}"]`)).toContainText(simulatedTime);
  await expect(records.getByRole("row").filter({ has: page.getByRole("cell", { name: deviceEntry.operationId, exact: true }) })).toContainText("device");
  await expect(history).not.toContainText(document.token); await expect(history).not.toContainText(currentDocument.token);
  const scroll = await records.evaluate(element => { element.scrollTop = 400; return { top: element.scrollTop, height: element.clientHeight, extent: element.scrollHeight }; }); expect(scroll.top).toBeGreaterThan(0); expect(scroll.extent).toBeGreaterThan(scroll.height);
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  const siblingLeg = before.state.passengerLegs.find(row => row.id === "pax-002-leg-102")!, sibling = before.state.passengers.find(row => row.id === siblingLeg.passengerId)!, siblingName = sibling.givenName + " " + sibling.familyName;
  const siblingButton = roster.getByRole("button", { name: siblingName, exact: true }); await expect(siblingButton).toHaveAttribute("id", "passenger-traveller-" + siblingLeg.id); await siblingButton.click();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(siblingName);
  await historyTab.click(); await expect(records.getByRole("row")).toHaveCount(all.length + 1); expect(await operationCells().allTextContents()).toEqual(all.map(row => row.operationId));
  await expect.poll(() => records.evaluate(element => element.scrollTop)).toBe(scroll.top);
  expect(writes).toEqual([]); const after = await currentNativeRun(page, fixture.run.runId); expect(after.state).toEqual(before.state); expect(after.clock).toEqual(before.clock);
  await info.attach("native-history-independent-result", { body: JSON.stringify({ runId: before.runId, reservationId: reservation.id, rows: all.length, uniqueDescendingSequences: all.map(row => row.sequence), exactOperationIds: all.map(row => row.operationId), currentDocumentRevision: currentDocument.revision, originalPrint, deviceEntry, bagEntry, retainedTaskScroll: scroll.top, activeTravellerIdOnReturn: siblingLeg.id, commandPosts: writes.length, noPassToken: true, unchangedNativeState: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-reservation-history-paged.png"), fullPage: true });
});

test("Passenger keeps submitted pass output and original recovery with the exact traveller through replacement", async ({ page }, info) => {
  const { copyFile, writeFile } = await import("node:fs/promises");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const { readFile } = await import("node:fs/promises");
  const { currentNamingSchema, productBootstrapSchema } = await import("@airline/contracts");
  const { registerNativePortable, associateNativeProfile } = await import("./support/product-naming.js");
  const { namingHeaders } = await import("@airline/operational-client");
  const { createHash } = await import("node:crypto");
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8")); await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const bootstrapReply = await page.request.get("/api/v1/app/bootstrap"); expect(bootstrapReply.status()).toBe(200); const grantBefore = productBootstrapSchema.parse(await bootstrapReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  const stations = ["JFK", "ATL", "BOS", "ORD"], changedGrant = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: grantBefore.role, airlines: grantBefore.airlines, stations, capabilities: grantBefore.capabilities } }); expect(changedGrant.status()).toBe(201);
  const grantAfterReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantAfterReply.status()).toBe(200); const grantAfter = productBootstrapSchema.parse(await grantAfterReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!; expect([...grantAfter.stations].sort()).toEqual([...stations].sort()); expect([grantAfter.role, grantAfter.airlines, grantAfter.capabilities]).toEqual([grantBefore.role, grantBefore.airlines, grantBefore.capabilities]);
  const namingPath = nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/client-naming"; await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming"); const code = await registerNativePortable(page, "Synthetic Passenger output and bag preparation client"); await associateNativeProfile(page);
  const currentReply = await page.request.get(namingPath + "/current"); expect(currentReply.status()).toBe(200); const named = currentNamingSchema.parse(await currentReply.json()); expect(named.state).toBe("named"); if (named.state !== "named") throw Error("A configured current Native naming association is required before preparation.");
  const setupHeaders = { ...fixture.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) };
  await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  async function command(command: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: setupHeaders, data: envelope });
    expect(reply.status()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return { envelope, receipt };
  }
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const view = await currentNativeRun(page, fixture.run.runId), leg = view.state.passengerLegs.find(row => row.id === id)!, seat = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(leg).toMatchObject({ accepted: false, boarded: false, hold: null }); expect(seat.passengerLegId).toBeNull();
    expect(seat.cabin).toBe(view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision });
    const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!;
    await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: seated.revision });
  }
  const before = await currentNativeRun(page, fixture.run.runId), legs = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  const names = legs.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return person.givenName + " " + person.familyName; }); expect(new Set(names).size).toBe(2);
  const reservation = before.state.reservations.find(row => row.passengerIds.includes(legs[0]!.passengerId))!; expect(reservation.passengerIds).toContain(legs[1]!.passengerId);
  const documents = legs.map(leg => before.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!);
  expect(documents.map(row => [row.revision, row.outputState, row.seat])).toEqual([[1, "issued", "20A"], [1, "issued", "20B"]]);
  const workstation = before.state.workstations.find(row => row.id === lobby.workstationId)!, printer = before.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!;
  expect(printer).toMatchObject({ state: "online" });
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module.status).toBe("ready");
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true }), inspector = page.getByRole("region", { name: "Active traveller", exact: true });
  async function select(index: number) { const button = roster.getByRole("button", { name: names[index], exact: true }); await expect(button).toHaveAttribute("id", "passenger-traveller-" + legs[index]!.id); await button.click(); await expect(inspector.getByRole("heading", { name: names[index], exact: true })).toBeVisible(); }
  await select(0);
  const terminals = observeCommandTerminals(page);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], events: { event: string; barrier?: string; at: number; released?: boolean; status?: number }[] = [];
  const noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); writes.push(envelope); terminals.capture(request, envelope.operationId); events.push({ event: "command-post", at: Date.now() }); } };
  page.on("request", noteWrite);
  try {
  async function holdOutputReply<T>(label: string, matchesUrl: (url: URL) => boolean, matchesRequest: (request: Request) => boolean, decode: (value: unknown) => T) {
    const reply = await holdReply(page, {
      matchesUrl, matchesRequest, decode,
      eventSink: event => events.push({ event: event.event, barrier: label, at: event.at, released: event.released, status: event.status }),
      errors: { premature: "An owned output reply arrived before its explicit release.", beforeCapture: "Page closed before the owned output reply.", beforeDelivery: "Page closed before owned delivery." },
    });
    return { ...reply, close: async () => { await reply.close(); await writeFile(info.outputPath("native-output-" + label + "-held-order.json"), JSON.stringify({ events: events.filter(row => row.barrier === label), claimed: reply.claimed(), premature: reply.premature() }, null, 2)); await info.attach("native-output-" + label + "-held-order", { path: info.outputPath("native-output-" + label + "-held-order.json"), contentType: "application/json" }); } };
  }
  const originalPath = (id: string) => nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + id;
  const originalKey = "airline-original-runs-v1:named:" + fixture.actorId, hashLocal = (value: string | null) => createHash("sha256").update(value ?? "").digest("hex");
  const localBefore = hashLocal(await page.evaluate(key => sessionStorage.getItem(key), originalKey));
  const preparation = await holdOutputReply("naming", url => url.pathname === namingPath + "/current", request => request.method() === "GET", value => { const current = currentNamingSchema.parse(value); return current.state === "named" ? { state: current.state, code: current.association.profile.code } : { state: current.state }; });
  try {
    await inspector.getByRole("button", { name: "Output pass", exact: true }).click(); expect(await preparation.started).toEqual({ state: "named", code }); expect(writes).toEqual([]);
    await select(1); events.push({ event: "active-traveller-departed-before-output-retention", at: Date.now() }); preparation.release(); await preparation.delivered;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const cancelled = await currentNativeRun(page, fixture.run.runId), localAfter = hashLocal(await page.evaluate(key => sessionStorage.getItem(key), originalKey));
    await info.attach("native-output-preparation-cancelled-facts", { body: JSON.stringify({ writes, localBeforeDigest: localBefore, localAfterDigest: localAfter, exactTargets: legs.map(row => row.id), noNativeEffects: cancelled.state.printJobs.length === before.state.printJobs.length, events }), contentType: "application/json" });
    expect(writes).toEqual([]); expect(localAfter).toBe(localBefore); expect(cancelled.state).toEqual(before.state); expect(cancelled.clock).toEqual(before.clock);
    await expect(inspector.getByRole("button", { name: "Output pass", exact: true })).toBeEnabled(); await expect(inspector.getByText("Unconfirmed", { exact: true })).toHaveCount(0);
    await select(0); await expect(inspector.getByRole("button", { name: "Output pass", exact: true })).toBeEnabled(); await expect(inspector.getByRole("status", { name: "Pass output request for " + names[0], exact: true })).toHaveCount(0);
  } finally { await preparation.close(); }
  const first = await holdOutputReply("output", url => url.pathname === root + "/commands", request => request.method() === "POST" && request.postDataJSON().command === "printDocument", receiptSchema.parse);
  try {
    await inspector.getByRole("button", { name: "Output pass", exact: true }).click(); await first.started;
    expect(writes).toHaveLength(1); const envelope = writes[0]!;
    expect(envelope).toMatchObject({ command: "printDocument", workstationId: lobby.workstationId, expected: { documentRevision: documents[0]!.revision }, payload: { documentId: documents[0]!.id, documentKind: "pass", deviceId: printer.id } });
    const committedReply = await page.request.get(originalPath(envelope.operationId)); expect(committedReply.status()).toBe(200); const committed = originalRunResultSchema.parse(await committedReply.json()); expect(committed.envelope).toEqual(envelope);
    expect(committed.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : [])).toHaveLength(1);
    await select(1); events.push({ event: "active-traveller-replaced-before-output-release", at: Date.now() });
    await expect(inspector.getByRole("textbox", { name: "Virtual boarding pass token", exact: true })).toHaveValue(documents[1]!.token);
    first.release(); await first.delivered; expect(first.valid()).toBe(true);
    await expect(inspector.getByRole("status", { name: "Pass output request for " + names[0], exact: true })).toHaveCount(0);
    await expect(inspector.getByText("Pass output could not be confirmed", { exact: true })).toHaveCount(0);
    await expect(inspector.getByRole("button", { name: "Output pass", exact: true })).toBeEnabled(); expect(writes).toHaveLength(1);
    await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + envelope.operationId)?.state).toBe("succeeded");
    const afterFirst = await currentNativeRun(page, fixture.run.runId); expect(afterFirst.state.passengerLegs).toEqual(before.state.passengerLegs); expect(afterFirst.state.boardingDocuments.find(row => row.id === documents[1]!.id)).toEqual(documents[1]);
    await info.attach("native-output-replacement-result", { body: JSON.stringify({ operation: envelope, recorded: committed.receipt.outcome, newActiveLegId: legs[1]!.id, oldPersonResultAbsent: true, noRepeatPost: writes.length === 1 }), contentType: "application/json" });
  } finally { await first.close(); }
  await select(0); await command("loseNextReply", { workstationId: lobby.workstationId });
  await inspector.getByRole("button", { name: "Reprint pass", exact: true }).click();
  const mayaRequest = inspector.getByRole("status", { name: "Pass output request for " + names[0], exact: true }); await expect(mayaRequest).toContainText("Unconfirmed");
  expect(writes).toHaveLength(2); const lost = writes[1]!;
  expect(lost).toMatchObject({ command: "reprintDocument", expected: { documentRevision: 1 }, payload: { documentId: documents[0]!.id, documentKind: "pass", deviceId: printer.id } });
  await expect(mayaRequest).toContainText(lost.operationId);
  expect(await terminals.wait(lost.operationId)).toMatchObject({ operationId: lost.operationId, event: "requestfailed", status: 200, failureText: "net::ERR_CONTENT_LENGTH_MISMATCH" });
  const independentReply = await page.request.get(originalPath(lost.operationId)); expect(independentReply.status()).toBe(200); const independent = originalRunResultSchema.parse(await independentReply.json()); expect(independent.envelope).toEqual(lost); expect(independent.receipt.outcome.status).toBe("committed");
  if (lost.command !== "reprintDocument") throw Error("The captured lost pass request must be the asserted reprintDocument command.");
  const recovery = await holdOutputReply("recovery", url => url.pathname.startsWith(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/"), request => request.method() === "GET" && new URL(request.url()).pathname === originalPath(lost.operationId), originalRunResultSchema.parse);
  try {
    await mayaRequest.getByRole("button", { name: "Resolve original pass output for " + names[0], exact: true }).click(); await recovery.started;
    await select(1); events.push({ event: "active-traveller-replaced-before-recovery-release", at: Date.now() });
    recovery.release(); await recovery.delivered; expect(recovery.valid()).toBe(true);
    await expect(inspector.getByRole("status", { name: "Pass output request for " + names[0], exact: true })).toHaveCount(0);
    await expect(inspector.getByRole("button", { name: "Output pass", exact: true })).toBeEnabled(); expect(writes).toHaveLength(2);
    await expect(inspector.getByText("Pass output could not be confirmed", { exact: true })).toHaveCount(0);
    await info.attach("native-output-exact-original-recovery", { body: JSON.stringify({ envelope: independent.envelope, receipt: independent.receipt, actualNewActiveLegId: legs[1]!.id, noRepeatPost: true }), contentType: "application/json" });
  } finally { await recovery.close(); }
  await command("failNextOutput", { deviceId: printer.id });
  await inspector.getByRole("button", { name: "Output pass", exact: true }).click(); await expect.poll(() => writes.length).toBe(3); const failed = writes[2]!;
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + failed.operationId)?.state).toBe("failed");
  const noahRequest = inspector.getByRole("status", { name: "Pass output request for " + names[1], exact: true }); await expect(noahRequest).toContainText("Output request recorded");
  await expect(inspector.getByText("Output failed", { exact: true })).toHaveCount(2); await expect(inspector.getByRole("button", { name: "Reprint pass", exact: true })).toBeEnabled();
  await inspector.getByRole("button", { name: "Reprint pass", exact: true }).click(); await expect.poll(() => writes.length).toBe(4); const repaired = writes[3]!;
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + repaired.operationId)?.state).toBe("succeeded");
  if (failed.command !== "printDocument" || repaired.command !== "reprintDocument") throw Error("The captured pass output and deliberate reprint must retain their exact asserted command kinds.");
  expect([failed.payload.documentId, repaired.payload.documentId]).toEqual([documents[1]!.id, documents[1]!.id]); expect([failed.expected.documentRevision, repaired.expected.documentRevision]).toEqual([1, 1]); expect(failed.operationId).not.toBe(repaired.operationId);
  const beforeMove = await currentNativeRun(page, fixture.run.runId), mayaLeg = beforeMove.state.passengerLegs.find(row => row.id === legs[0]!.id)!, newSeat = beforeMove.state.seats.find(row => row.flightLegId === mayaLeg.flightLegId && row.label === "20C")!; expect(newSeat.passengerLegId).toBeNull();
  await command("assignSeat", { passengerLegId: mayaLeg.id, seat: newSeat.label }, { passengerLegRevision: mayaLeg.revision, targetSeatRevision: newSeat.revision });
  await select(0); const final = await currentNativeRun(page, fixture.run.runId), currentDocument = final.state.boardingDocuments.find(row => row.id === documents[0]!.id)!;
  expect(currentDocument).toMatchObject({ id: documents[0]!.id, revision: 2, seat: "20C", outputState: "issued" }); expect(currentDocument.token).not.toBe(documents[0]!.token);
  await expect(inspector.getByRole("textbox", { name: "Virtual boarding pass token", exact: true })).toHaveValue(currentDocument.token);
  await expect(mayaRequest).toContainText(lost.operationId); await expect(mayaRequest).toContainText("document revision 1"); await expect(mayaRequest).toContainText("Output request recorded");
  expect(final.state.boardingDocuments.filter(row => legs.some(leg => leg.id === row.passengerLegId))).toHaveLength(2);
  expect(final.state.printJobs.filter(row => documents.some(document => document.id === row.documentId))).toHaveLength(4); expect(final.state.bags).toEqual(before.state.bags); expect(final.clock).toEqual(before.clock);
  for (const [index, leg] of legs.entries()) expect(final.state.passengerLegs.find(row => row.id === leg.id)).toMatchObject({ accepted: true, boarded: false, boardingDocumentId: documents[index]!.id });
  for (const envelope of writes) { const reply = await page.request.get(originalPath(envelope.operationId)); expect(reply.status()).toBe(200); const original = originalRunResultSchema.parse(await reply.json()); expect(original.envelope).toEqual(envelope); expect(original.receipt.outcome.status).toBe("committed"); expect(final.state.audit.filter(row => row.operationId === envelope.operationId)).toHaveLength(1); }
  await writeFile(info.outputPath("native-output-transition-order.json"), JSON.stringify({ events, writes }, null, 2)); await info.attach("native-output-transition-order", { path: info.outputPath("native-output-transition-order.json"), contentType: "application/json" });
  await info.attach("native-output-transition-independent-facts", { body: JSON.stringify({ writes, currentDocument: { id: currentDocument.id, revision: currentDocument.revision, seat: currentDocument.seat }, capturedOldDocumentRevision: lost.expected.documentRevision, jobs: final.state.printJobs.filter(row => documents.some(document => document.id === row.documentId)), currentTargetOnly: true, sameIssuances: true, noRepeatedAcceptance: true, samePausedClock: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-output-traveller-replacement.png"), fullPage: true }); 
  } finally { page.off("request", noteWrite); terminals.dispose(); }
});

test("Passenger recovers an exact lost bag acceptance without replacing newer traveller weight or loading the bag", async ({ page }, info) => {
  const { copyFile, writeFile } = await import("node:fs/promises");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const { readFile } = await import("node:fs/promises");
  const { currentNamingSchema, productBootstrapSchema } = await import("@airline/contracts");
  const { registerNativePortable, associateNativeProfile } = await import("./support/product-naming.js");
  const { namingHeaders } = await import("@airline/operational-client");
  const { createHash } = await import("node:crypto");
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8")); await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const bootstrapReply = await page.request.get("/api/v1/app/bootstrap"); expect(bootstrapReply.status()).toBe(200); const grantBefore = productBootstrapSchema.parse(await bootstrapReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  const stations = ["JFK", "ATL", "BOS", "ORD"], changedGrant = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: grantBefore.role, airlines: grantBefore.airlines, stations, capabilities: grantBefore.capabilities } }); expect(changedGrant.status()).toBe(201);
  const grantAfterReply = await page.request.get("/api/v1/app/bootstrap"); expect(grantAfterReply.status()).toBe(200); const grantAfter = productBootstrapSchema.parse(await grantAfterReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!; expect([...grantAfter.stations].sort()).toEqual([...stations].sort()); expect([grantAfter.role, grantAfter.airlines, grantAfter.capabilities]).toEqual([grantBefore.role, grantBefore.airlines, grantBefore.capabilities]);
  const namingPath = nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/client-naming"; await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming"); const code = await registerNativePortable(page, "Synthetic Passenger output and bag preparation client"); await associateNativeProfile(page);
  const currentReply = await page.request.get(namingPath + "/current"); expect(currentReply.status()).toBe(200); const named = currentNamingSchema.parse(await currentReply.json()); expect(named.state).toBe("named"); if (named.state !== "named") throw Error("A configured current Native naming association is required before preparation.");
  const setupHeaders = { ...fixture.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) };
  await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(); const lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  async function command(command: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const response = await page.request.post(root + "/commands", { headers: setupHeaders, data: envelope }); expect(response.status()).toBe(200); const receipt = receiptSchema.parse(await response.json()); expect(receipt.outcome.status).toBe("committed"); return receipt;
  }
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const view = await currentNativeRun(page, fixture.run.runId), leg = view.state.passengerLegs.find(row => row.id === id)!, seat = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(leg).toMatchObject({ accepted: false, boarded: false, hold: null }); expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision });
    const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === id)!;
    await command("checkIn", { passengerLegId: id }, { passengerLegRevision: seated.revision });
  }
  const before = await currentNativeRun(page, fixture.run.runId), legs = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  const names = legs.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return person.givenName + " " + person.familyName; }); expect(new Set(names).size).toBe(2);
  const reservation = before.state.reservations.find(row => row.passengerIds.includes(legs[0]!.passengerId))!; expect(reservation.passengerIds).toContain(legs[1]!.passengerId);
  const workstation = before.state.workstations.find(row => row.id === lobby.workstationId)!, printer = before.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!; expect(printer).toMatchObject({ state: "online" });
  expect(before.state.bags.filter(row => legs.some(leg => leg.id === row.passengerLegId))).toEqual([]);
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module.status).toBe("ready");
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  async function select(index: number) { await page.getByRole("tab", { name: "Overview", exact: true }).click(); const button = roster.getByRole("button", { name: names[index], exact: true }); await expect(button).toHaveAttribute("id", "passenger-traveller-" + legs[index]!.id); await button.click(); await page.getByRole("tab", { name: "Bags", exact: true }).click(); await expect(page.getByRole("region", { name: "Bags for " + names[index], exact: true })).toBeVisible(); }
  const bags = (index: number) => page.getByRole("region", { name: "Bags for " + names[index], exact: true });
  const weight = (index: number) => bags(index).getByRole("spinbutton", { name: "Bag weight (kg)", exact: true });
  const terminals = observeCommandTerminals(page);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  const noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); writes.push(envelope); terminals.capture(request, envelope.operationId); } }; page.on("request", noteWrite);
  try {
  await select(0);
  const originalKey = "airline-original-runs-v1:named:" + fixture.actorId, hashLocal = (value: string | null) => createHash("sha256").update(value ?? "").digest("hex");
  const localBefore = hashLocal(await page.evaluate(key => sessionStorage.getItem(key), originalKey));
  const prepEvents: HeldReplyEvent[] = [];
  const preparation = await holdReply(page, {
    matchesUrl: url => url.pathname === namingPath + "/current", matchesRequest: request => request.method() === "GET",
    decode: value => { const current = currentNamingSchema.parse(value); expect(current.state).toBe("named"); if (current.state !== "named") throw Error("The held Native bag naming capture must remain named."); expect(current.association.profile.code).toBe(code); },
    eventSink: event => prepEvents.push(event),
    errors: { premature: "The owned bag naming response arrived before release.", beforeCapture: "Page closed before bag preparation capture.", beforeDelivery: "The page closed before bag naming delivery." },
  });
  const prepRecord = preparation.record, prepRelease = preparation.release;
  try {
    await weight(0).fill("18.5"); await bags(0).getByRole("button", { name: "Accept one bag", exact: true }).click(); await preparation.started; expect(writes).toEqual([]);
    await select(1); await weight(1).fill("17.6"); prepRecord("active-traveller-departed-before-bag-retention"); prepRelease(); await preparation.delivered;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const cancelled = await currentNativeRun(page, fixture.run.runId), localAfter = hashLocal(await page.evaluate(key => sessionStorage.getItem(key), originalKey));
    await info.attach("native-bag-preparation-cancelled-facts", { body: JSON.stringify({ writes, localBeforeDigest: localBefore, localAfterDigest: localAfter, exactTargets: legs.map(row => row.id), newerSiblingWeight: await weight(1).inputValue(), nativeTargetBags: cancelled.state.bags.filter(row => legs.some(leg => leg.id === row.passengerLegId)), prepEvents }), contentType: "application/json" });
    expect(writes).toEqual([]); expect(localAfter).toBe(localBefore); expect(cancelled.state).toEqual(before.state); expect(cancelled.clock).toEqual(before.clock); await expect(weight(1)).toHaveValue("17.6"); await expect(bags(1).getByText("Unconfirmed", { exact: true })).toHaveCount(0);
    await select(0); await expect(weight(0)).toHaveValue("18.5"); await expect(bags(0).getByRole("button", { name: "Accept one bag", exact: true })).toBeEnabled(); await expect(bags(0).getByRole("status", { name: "Bag request for " + names[0], exact: true })).toHaveCount(0);
  } finally { await preparation.close("caller-release"); await writeFile(info.outputPath("native-bag-preparation-held-order.json"), JSON.stringify({ prepEvents, premature: preparation.premature() }, null, 2)); await info.attach("native-bag-preparation-held-order", { path: info.outputPath("native-bag-preparation-held-order.json"), contentType: "application/json" }); }
  for (const [value, invalid] of [["", "valueMissing"], ["0", "rangeUnderflow"], ["18.25", "stepMismatch"], ["24", "rangeOverflow"]]) {
    await weight(0).fill(value!); await bags(0).getByRole("button", { name: "Accept one bag", exact: true }).click();
    const validity = await weight(0).evaluate(input => input instanceof HTMLInputElement ? { valueMissing: input.validity.valueMissing, rangeUnderflow: input.validity.rangeUnderflow, stepMismatch: input.validity.stepMismatch, rangeOverflow: input.validity.rangeOverflow } : null);
    expect(validity).not.toBeNull(); expect(Object.entries(validity!).find(([key]) => key === invalid)?.[1]).toBe(true); expect(writes).toEqual([]);
  }
  for (const value of ["0.1", "23"]) { await weight(0).fill(value); expect(await weight(0).evaluate(input => input instanceof HTMLInputElement && input.validity.valid)).toBe(true); }
  await weight(0).fill("18.5"); await command("failNextOutput", { deviceId: printer.id }); await command("loseNextReply", { workstationId: lobby.workstationId });
  await bags(0).getByRole("button", { name: "Accept one bag", exact: true }).click();
  const originalStatus = bags(0).getByRole("status", { name: "Bag request for " + names[0], exact: true }); await expect(originalStatus).toContainText("Unconfirmed"); expect(writes).toHaveLength(1);
  const acceptedEnvelope = writes[0]!; expect(acceptedEnvelope).toMatchObject({ command: "acceptBag", workstationId: lobby.workstationId, expected: { passengerLegRevision: legs[0]!.revision }, payload: { passengerLegId: legs[0]!.id, weightKg: 18.5, deviceId: printer.id } });
  const path = nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + acceptedEnvelope.operationId;
  expect(await terminals.wait(acceptedEnvelope.operationId)).toMatchObject({ operationId: acceptedEnvelope.operationId, event: "requestfailed", status: 200, failureText: "net::ERR_CONTENT_LENGTH_MISMATCH" });
  const originalReply = await page.request.get(path); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(acceptedEnvelope); expect(original.receipt.outcome.status).toBe("committed");
  const acceptedRows = original.receipt.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : []); expect(acceptedRows).toHaveLength(1); const acceptedBag = acceptedRows[0]!;
  expect(acceptedBag).toMatchObject({ passengerLegId: legs[0]!.id, weightKg: 18.5, accepted: true, loaded: false, revision: 1 }); expect(acceptedBag.licensePlate).toMatch(/^\d{10}$/);
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + acceptedEnvelope.operationId)?.state).toBe("failed");
  await expect(bags(0)).toContainText("18.5 kg · Accepted · Not yet loaded"); await expect(bags(0)).toContainText("Output failed");
  await weight(0).fill("19.4"); await select(1); await expect(weight(1)).toHaveValue("17.6"); await select(0);
  await expect(weight(0)).toHaveValue("19.4"); await expect(originalStatus).toContainText("Requested weight 18.5 kg"); await expect(originalStatus).toContainText(acceptedEnvelope.operationId); expect(writes).toHaveLength(1);
  const events: HeldReplyEvent[] = [];
  const recovery = await holdReply(page, {
    matchesUrl: url => url.pathname === path, matchesRequest: request => request.method() === "GET",
    decode: value => { const fetched = originalRunResultSchema.parse(value); expect(fetched.envelope).toEqual(acceptedEnvelope); expect(fetched.receipt).toEqual(original.receipt); },
    eventSink: event => events.push(event),
    errors: { premature: "An owned bag original reply arrived before release.", beforeCapture: "Page closed before the bag original was fetched.", beforeDelivery: "The original bag page closed before delivery." },
  });
  const record = recovery.record, release = recovery.release;
  try {
    await originalStatus.getByRole("button", { name: "Resolve original bag request for " + names[0], exact: true }).click(); await recovery.started;
    await select(1); await expect(weight(1)).toHaveValue("17.6"); record("active-traveller-replaced-before-release");
    expect((await currentNativeRun(page, fixture.run.runId)).state.bags.filter(row => row.passengerLegId === legs[1]!.id)).toEqual([]);
    release(); await recovery.delivered; expect(recovery.premature()).toBe(false); expect(events.filter(row => row.event === "exact-browser-response")).toHaveLength(1); expect(events.find(row => row.event === "exact-browser-response")!.released).toBe(true);
    await expect(bags(1).getByRole("status", { name: "Bag request for " + names[0], exact: true })).toHaveCount(0); await expect(bags(1).getByText("Bag request could not be confirmed", { exact: true })).toHaveCount(0);
    await expect(weight(1)).toHaveValue("17.6"); await expect(bags(1).getByRole("button", { name: "Accept one bag", exact: true })).toBeEnabled(); expect(writes).toHaveLength(1);
  } finally { await recovery.close("caller-release"); await writeFile(info.outputPath("native-bag-recovery-held-order.json"), JSON.stringify({ events, claimed: recovery.claimed(), premature: recovery.premature() }, null, 2)); await info.attach("native-bag-recovery-held-order", { path: info.outputPath("native-bag-recovery-held-order.json"), contentType: "application/json" }); }
  await bags(1).getByRole("button", { name: "Accept one bag", exact: true }).click(); await expect.poll(() => writes.length).toBe(2); const siblingEnvelope = writes[1]!; expect(siblingEnvelope).toMatchObject({ command: "acceptBag", payload: { passengerLegId: legs[1]!.id, weightKg: 17.6, deviceId: printer.id } });
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + siblingEnvelope.operationId)?.state).toBe("succeeded");
  await select(0); await expect(weight(0)).toHaveValue("19.4"); await expect(originalStatus).toContainText("Bag request recorded"); await expect(originalStatus).toContainText("Requested weight 18.5 kg");
  await bags(0).getByRole("button", { name: "Reprint bag tag", exact: true }).click(); await expect.poll(() => writes.length).toBe(3); const reprinted = writes[2]!;
  expect(reprinted).toMatchObject({ command: "reprintDocument", expected: { documentRevision: acceptedBag.revision }, payload: { documentId: acceptedBag.id, documentKind: "bag", deviceId: printer.id } }); expect(reprinted.operationId).not.toBe(acceptedEnvelope.operationId);
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + reprinted.operationId)?.state).toBe("succeeded");
  const beforeReuse = await currentNativeRun(page, fixture.run.runId); const changed = await page.request.post(root + "/commands", { headers: setupHeaders, data: { ...acceptedEnvelope, payload: { ...acceptedEnvelope.payload, weightKg: 20 } } }); expect(changed.status()).toBe(409);
  const after = await currentNativeRun(page, fixture.run.runId); expect(after.state).toEqual(beforeReuse.state); expect(after.clock).toEqual(before.clock);
  const targetBags = after.state.bags.filter(row => legs.some(leg => leg.id === row.passengerLegId)); expect(targetBags).toHaveLength(2); expect(new Set(targetBags.map(row => row.licensePlate)).size).toBe(2);
  expect(targetBags.find(row => row.id === acceptedBag.id)).toEqual({ ...acceptedBag, tagOutputState: "succeeded" }); expect(targetBags.find(row => row.passengerLegId === legs[1]!.id)).toMatchObject({ weightKg: 17.6, accepted: true, loaded: false, revision: 1, tagOutputState: "succeeded" });
  expect(after.state.bags.filter(row => !legs.some(leg => leg.id === row.passengerLegId))).toEqual(before.state.bags); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.seats).toEqual(before.state.seats); expect(targetBags.map(row => row.loaded)).toEqual([false, false]);
  expect(after.state.printJobs.filter(row => targetBags.some(bag => bag.id === row.documentId))).toHaveLength(3); expect(writes).toHaveLength(3);
  for (const envelope of writes) { const reply = await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + envelope.operationId); expect(reply.status()).toBe(200); const result = originalRunResultSchema.parse(await reply.json()); expect(result.envelope).toEqual(envelope); expect(result.receipt.outcome.status).toBe("committed"); expect(after.state.audit.filter(row => row.operationId === envelope.operationId)).toHaveLength(1); }
  await info.attach("native-bag-lost-original-independent-result", { body: JSON.stringify({ writes, original: { envelope: original.envelope, receipt: original.receipt }, bags: targetBags, newerDrafts: ["19.4", "17.6"], changedOriginalReuseStatus: changed.status(), noAdditionalAcceptanceOrIssuance: true, noLoadingEffect: true, samePausedClock: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-bag-lost-original-newer-draft.png"), fullPage: true }); 
  } finally { page.off("request", noteWrite); terminals.dispose(); }
});

test("Passenger merges live History with held older pages and preserves admitted naming across current task and grant changes", async ({ page }, info) => {
  const { copyFile, readFile, writeFile } = await import("node:fs/promises");
  const { operationalHistorySchema, currentNamingSchema, productBootstrapSchema, FULL_RUN_READ_CAPABILITIES } = await import("@airline/contracts");
  const { registerNativePortable, associateNativeProfile } = await import("./support/product-naming.js");
  const { namingHeaders } = await import("@airline/operational-client");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json")); await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true }, clientNaming: { enabled: true, available: true } }));
  const beforeGrantReply = await page.request.get("/api/v1/app/bootstrap"); expect(beforeGrantReply.status()).toBe(200); const beforeGrant = productBootstrapSchema.parse(await beforeGrantReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  const stations = ["JFK", "ATL", "BOS", "ORD"];
  const grantReply = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: beforeGrant.role, airlines: beforeGrant.airlines, stations, capabilities: beforeGrant.capabilities } }); expect(grantReply.status()).toBe(201);
  const afterGrantReply = await page.request.get("/api/v1/app/bootstrap"); expect(afterGrantReply.status()).toBe(200); const grant = productBootstrapSchema.parse(await afterGrantReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect([...grant.stations].sort()).toEqual([...stations].sort()); expect([grant.role, grant.airlines, grant.capabilities]).toEqual([beforeGrant.role, beforeGrant.airlines, beforeGrant.capabilities]);
  const namingPath = nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/client-naming";
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming"); const oldLabel = "Original Native Passenger history client", newLabel = "Current Native Passenger history client";
  const oldCode = await registerNativePortable(page, oldLabel); await associateNativeProfile(page);
  const namedReply = await page.request.get(namingPath + "/current"); expect(namedReply.status()).toBe(200); const named = currentNamingSchema.parse(await namedReply.json()); expect(named.state).toBe("named"); if (named.state !== "named") throw Error("The Native current naming association must exist.");
  let commandHeaders = { ...fixture.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) };
  await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId, ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  async function command(command: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const response = await page.request.post(root + "/commands", { headers: commandHeaders, data: envelope }); expect(response.status()).toBe(200); const receipt = receiptSchema.parse(await response.json()); expect(receipt.outcome.status).toBe("committed"); return { envelope, receipt };
  }
  const initial = await currentNativeRun(page, fixture.run.runId), person = initial.state.passengers.find(row => row.id === "pax-001")!, reservation = initial.state.reservations.find(row => row.id === person.reservationId)!;
  let leg = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const seat = initial.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!; expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(initial.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }); leg = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!;
  await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision });
  const accepted = await currentNativeRun(page, fixture.run.runId), document = accepted.state.boardingDocuments.find(row => row.passengerLegId === leg.id)!;
  const workstation = accepted.state.workstations.find(row => row.id === lobby.workstationId)!, printer = accepted.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!; expect(document).toMatchObject({ revision: 1, seat: "20A", outputState: "issued" }); expect(printer.state).toBe("online");
  const passengerPath = (id: string, task: string) => "/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + id + "/" + task + "?runId=" + fixture.run.runId;
  await page.goto(passengerPath(reservation.id, "overview")); const name = person.givenName + " " + person.familyName;
  const traveller = page.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("button", { name, exact: true }); await expect(traveller).toHaveAttribute("id", "passenger-traveller-" + leg.id); await traveller.click();
  const inspector = page.getByRole("region", { name: "Active traveller", exact: true });
  const terminals = observeCommandTerminals(page);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); writes.push(envelope); terminals.capture(request, envelope.operationId); } }; page.on("request", noteWrite);
  try {
  await command("loseNextReply", { workstationId: lobby.workstationId }); await inspector.getByRole("button", { name: "Output pass", exact: true }).click();
  const outputStatus = inspector.getByRole("status", { name: "Pass output request for " + name, exact: true }); await expect(outputStatus).toContainText("Unconfirmed"); expect(writes).toHaveLength(1); const originalEnvelope = writes[0]!;
  const originalPath = nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + originalEnvelope.operationId;
  expect(await terminals.wait(originalEnvelope.operationId)).toMatchObject({ operationId: originalEnvelope.operationId, event: "requestfailed", status: 200, failureText: "net::ERR_CONTENT_LENGTH_MISMATCH" });
  const originalReply = await page.request.get(originalPath); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(originalEnvelope); expect(original.clientAttribution).toMatchObject({ code: oldCode, friendlyLabel: oldLabel });
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/client-naming"); const newCode = await registerNativePortable(page, newLabel); expect(newCode).not.toBe(oldCode); await associateNativeProfile(page);
  const replacementReply = await page.request.get(namingPath + "/current"); expect(replacementReply.status()).toBe(200); const replacement = currentNamingSchema.parse(await replacementReply.json()); expect(replacement.state).toBe("named"); if (replacement.state !== "named") throw Error("The replacement Native naming association must exist.");
  expect(replacement.association.profile.code).toBe(newCode); commandHeaders = { ...fixture.headers, ...namingHeaders({ associationId: replacement.association.associationId, captureReference: replacement.association.captureReference }) };
  await page.goto(passengerPath(reservation.id, "overview")); await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(newCode); await expect(traveller).toHaveAttribute("id", "passenger-traveller-" + leg.id); await traveller.click();
  await expect(outputStatus).toContainText(originalEnvelope.operationId); await outputStatus.getByRole("button", { name: "Resolve original pass output for " + name, exact: true }).click(); await expect(outputStatus).toContainText("Output request recorded"); expect(writes).toHaveLength(1);
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + originalEnvelope.operationId)?.state).toBe("succeeded");
  let moved = await currentNativeRun(page, fixture.run.runId); leg = moved.state.passengerLegs.find(row => row.id === leg.id)!; const layout = new Map(moved.state.seats.filter(row => row.flightLegId === leg.flightLegId).map(row => [row.label, row]));
  for (let index = 0; index < 105; index++) {
    const target = layout.get(index % 2 === 0 ? "20C" : "20A")!; expect(target.passengerLegId).toBeNull();
    const result = await command("assignSeat", { passengerLegId: leg.id, seat: target.label }, { passengerLegRevision: leg.revision, targetSeatRevision: target.revision });
    leg = result.receipt.changes.updates.flatMap(row => row.collection === "passengerLegs" ? [row.entity] : []).find(row => row.id === leg.id)!;
    for (const updated of result.receipt.changes.updates.flatMap(row => row.collection === "seats" ? [row.entity] : [])) layout.set(updated.label, updated);
  }
  const historyPath = root + "/history?" + new URLSearchParams({ reservationId: reservation.id, flightLegId: leg.flightLegId });
  const readHistory = async (path: string) => { const reply = await page.request.get(path); expect(reply.status()).toBe(200); return operationalHistorySchema.parse(await reply.json()); };
  const latest = await readHistory(historyPath); expect(latest.entries).toHaveLength(100); expect(latest.nextBefore).toBeDefined();
  const older = await readHistory(historyPath + "&before=" + latest.nextBefore); expect(older.entries.length).toBeGreaterThan(0); expect(older.nextBefore).toBeUndefined();
  const originalEntry = older.entries.find(row => row.operationId === originalEnvelope.operationId)!; expect(originalEntry).toBeTruthy(); expect(originalEntry.facts).toContainEqual({ label: "Client code", value: oldCode }); expect(originalEntry.facts).toContainEqual({ label: "Client label", value: oldLabel }); expect(originalEntry.facts).toContainEqual({ label: "Seat", value: "20A" }); expect(originalEntry.facts).toContainEqual({ label: "Pass revision", value: "1" });
  expect(latest.entries[0]!.facts).toContainEqual({ label: "Client code", value: newCode });
  const events: { event: string; barrier: string; at: number; released: boolean; status?: number }[] = [];
  function deferred<T>() { let resolve!: (value: T) => void, reject!: (failure: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); void promise.catch(() => {}); return { promise, resolve, reject }; }
  async function holdHistory(label: string, before?: number) {
    const started = deferred<ReturnType<typeof operationalHistorySchema.parse>>(), gate = deferred<void>(), finished = deferred<void>(); let claimed = false, released = false, closed = false, premature = false, captured: import("@playwright/test").Request | null = null;
    let navigation: import("@playwright/test").Request | null = null, documentRetired = false;
    const pattern = (url: URL) => url.pathname === root + "/history" && url.searchParams.get("reservationId") === reservation.id && url.searchParams.get("flightLegId") === leg.flightLegId && (before === undefined ? !url.searchParams.has("before") : url.searchParams.get("before") === String(before));
    const record = (event: string, status?: number) => events.push({ event, barrier: label, at: Date.now(), released, status });
    const observe = (response: import("@playwright/test").Response) => { if (response.request() !== captured) return; record("exact-browser-response", response.status()); if (!released) { premature = true; started.reject(Error("Owned History arrived before explicit release.")); } };
    const observeNavigation = (request: import("@playwright/test").Request) => { if (captured && request.isNavigationRequest() && request.frame() === page.mainFrame()) navigation = request; };
    const observeDocument = (frame: import("@playwright/test").Frame) => { if (navigation && frame === page.mainFrame() && navigation.frame() === frame) { documentRetired = true; record("originating-main-document-retired"); } };
    const abandon = () => { closed = true; record("page-closed"); gate.resolve(); if (!claimed) { started.reject(Error("Page closed before owned History was fetched.")); finished.reject(Error("Page closed before owned History was fetched.")); } };
    const handler = async (route: import("@playwright/test").Route) => {
      if (claimed || route.request().method() !== "GET") { await route.fallback(); return; } claimed = true; captured = route.request();
      try { const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(200); const body = operationalHistorySchema.parse(JSON.parse(bytes.toString())); expect(body.runId).toBe(fixture.run.runId); expect(body.reservationId).toBe(reservation.id); expect(body.flightLegId).toBe(leg.flightLegId);
        record("native-response-fetched", response.status()); started.resolve(body); await gate.promise; if (closed) throw Error("History page closed before delivery."); record("delivery-attempt");
        try { await route.fulfill({ response, body: bytes }); } catch (failure) { if (!captured.failure()) throw failure; record("delivery-cancelled"); }
        if (documentRetired) record("retired-document-delivery-unobservable");
        else { const received = await captured.response(); if (received) { expect(await received.finished()).toBeNull(); record("delivered", received.status()); } else { expect(captured.failure()).not.toBeNull(); record("retired-request-cancelled"); } }
        expect(premature).toBe(false); finished.resolve();
      } catch (failure) { started.reject(failure); finished.reject(failure); await route.abort("failed").catch(() => {}); }
      finally { await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); page.off("request", observeNavigation); page.off("framenavigated", observeDocument); page.off("close", abandon); record("owner-cleanup"); }
    };
    page.on("response", observe); page.on("request", observeNavigation); page.on("framenavigated", observeDocument); page.once("close", abandon); await page.route(pattern, handler);
    const release = () => { if (!released) { released = true; record("caller-release"); gate.resolve(); } };
    return { started: started.promise, finished: finished.promise, release, close: async () => { release(); if (claimed) await finished.promise.catch(() => {}); await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); page.off("request", observeNavigation); page.off("framenavigated", observeDocument); page.off("close", abandon); await writeFile(info.outputPath("native-history-" + label + "-order.json"), JSON.stringify({ events: events.filter(row => row.barrier === label), premature }, null, 2)); await info.attach("native-history-" + label + "-order", { path: info.outputPath("native-history-" + label + "-order.json"), contentType: "application/json" }); } };
  }
  await page.getByRole("tab", { name: "History", exact: true }).click(); const history = page.getByRole("region", { name: "Reservation history", exact: true }), records = history.getByRole("region", { name: "Reservation history records", exact: true });
  const operationIds = () => records.getByRole("cell", { name: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/ }).allTextContents();
  await expect(records.getByRole("row")).toHaveCount(101); expect(await operationIds()).toEqual(latest.entries.map(row => row.operationId));
  const pendingOlder = await holdHistory("older", latest.nextBefore);
  let all: ReturnType<typeof operationalHistorySchema.parse>["entries"] = [];
  try {
    await history.getByRole("button", { name: "Load older", exact: true }).click(); expect(await pendingOlder.started).toEqual(older);
    moved = await currentNativeRun(page, fixture.run.runId); leg = moved.state.passengerLegs.find(row => row.id === leg.id)!; const free = moved.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!; expect(free.passengerLegId).toBeNull();
    const newOperation = await command("assignSeat", { passengerLegId: leg.id, seat: free.label }, { passengerLegRevision: leg.revision, targetSeatRevision: free.revision });
    const newLatest = await readHistory(historyPath); expect(newLatest.entries[0]!.operationId).toBe(newOperation.envelope.operationId);
    await expect(records.getByRole("cell", { name: newOperation.envelope.operationId, exact: true })).toBeVisible(); await expect(history.getByRole("button", { name: "Load older", exact: true })).toBeDisabled();
    pendingOlder.release(); await pendingOlder.finished;
    const allNative = await readHistory(historyPath + "&before=" + newLatest.nextBefore); all = [...newLatest.entries, ...allNative.entries]; expect(new Set(all.map(row => row.sequence)).size).toBe(all.length); expect(all.map(row => row.sequence)).toEqual(all.map(row => row.sequence).toSorted((a, b) => b - a));
    await expect(records.getByRole("row")).toHaveCount(all.length + 1); expect(await operationIds()).toEqual(all.map(row => row.operationId)); await expect(history.getByRole("button", { name: "Load older", exact: true })).toBeDisabled();
    const originalRow = records.getByRole("row").filter({ has: page.getByRole("cell", { name: originalEnvelope.operationId, exact: true }) }); await expect(originalRow).toContainText(oldCode); await expect(originalRow).toContainText(oldLabel); await expect(originalRow).not.toContainText(newCode); await expect(originalRow).not.toContainText(newLabel); await expect(originalRow).toContainText("20A"); await expect(originalRow).toContainText("Pass revision");
    await info.attach("native-history-naming-and-merge", { body: JSON.stringify({ originalEnvelope, receipt: original.receipt, oldCode, oldLabel, newCode, newLabel, originalEntry, allSequences: all.map(row => row.sequence), allOperationIds: all.map(row => row.operationId), independentLatestOperationId: newOperation.envelope.operationId, noRepeatedOriginal: writes.length === 1 }), contentType: "application/json" });
  } finally { await pendingOlder.close(); }
  const retired = await holdHistory("retired-task");
  let current: Awaited<ReturnType<typeof holdHistory>> | null = null;
  try {
    await history.getByRole("button", { name: "Refresh History", exact: true }).click(); await retired.started;
    await page.getByRole("tab", { name: "Overview", exact: true }).click(); current = await holdHistory("current-task"); await page.getByRole("tab", { name: "History", exact: true }).click(); await current.started;
    const refresh = history.getByRole("button", { name: "Refresh History", exact: true }); await expect(refresh).toBeDisabled();
    retired.release(); await retired.finished; await expect(refresh).toBeDisabled(); await expect(page.getByText("Reading latest History", { exact: true })).toBeVisible();
    current.release(); await current.finished; await expect(refresh).toBeEnabled(); await expect(page.getByText("History could not be refreshed", { exact: true })).toHaveCount(0); expect(await operationIds()).toEqual(all.map(row => row.operationId));
  } finally { await retired.close(); if (current) await current.close(); }
  const other = accepted.state.reservations.find(row => row.id !== reservation.id && row.passengerIds.includes("pax-003"))!; expect(other).toBeTruthy(); const otherLegs = accepted.state.passengerLegs.filter(row => other.passengerIds.includes(row.passengerId)); expect(new Set(otherLegs.map(row => row.flightLegId)).size).toBe(1);
  const otherHistory = await readHistory(root + "/history?" + new URLSearchParams({ reservationId: other.id, flightLegId: otherLegs[0]!.flightLegId })); expect(otherHistory.entries).toEqual([]);
  const oldScope = await holdHistory("retired-reservation");
  try {
    await history.getByRole("button", { name: "Refresh History", exact: true }).click(); await oldScope.started; await page.goto(passengerPath(other.id, "history"));
    await expect(history.getByRole("heading", { name: "History · " + other.locator, exact: true })).toBeVisible(); await expect(page.getByText("No reservation History", { exact: true })).toBeVisible(); oldScope.release(); await oldScope.finished;
    await expect(history.getByRole("region", { name: "Reservation history records", exact: true })).toHaveCount(0); await expect(history).not.toContainText(originalEnvelope.operationId); await expect(history).not.toContainText(oldLabel); await expect(page.getByText("History could not be refreshed", { exact: true })).toHaveCount(0);
  } finally { await oldScope.close(); }
  await page.goto(passengerPath(reservation.id, "history")); await expect(history.getByRole("heading", { name: "History · " + reservation.locator, exact: true })).toBeVisible(); await expect(records.getByRole("row")).toHaveCount(101); expect(await operationIds()).toEqual((await readHistory(historyPath)).entries.map(row => row.operationId));
  const observerGrant = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: "observer", airlines: grant.airlines, stations: grant.stations, capabilities: [...FULL_RUN_READ_CAPABILITIES] } }); expect(observerGrant.status()).toBe(201);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Read only"); await expect(records.getByRole("row")).toHaveCount(101);
  await expect(inspector.getByRole("button", { name: "Reprint pass", exact: true })).toBeDisabled(); await expect(history.getByRole("button", { name: "Refresh History", exact: true })).toBeEnabled(); await history.getByRole("button", { name: "Refresh History", exact: true }).click(); await expect(history.getByRole("button", { name: "Refresh History", exact: true })).toBeEnabled();
  const readonly = await currentNativeRun(page, fixture.run.runId), finalOriginalReply = await page.request.get(originalPath); expect(finalOriginalReply.status()).toBe(200); const finalOriginal = originalRunResultSchema.parse(await finalOriginalReply.json()); expect(finalOriginal.envelope).toEqual(originalEnvelope); expect(finalOriginal.receipt).toEqual(original.receipt); expect(finalOriginal.clientAttribution).toMatchObject({ code: oldCode, friendlyLabel: oldLabel });
  const withdrawal = await holdHistory("withdrawn-module");
  try {
    await history.getByRole("button", { name: "Refresh History", exact: true }).click(); await withdrawal.started; const currentConfiguration = JSON.parse(await readFile(fixture.configurationPath, "utf8")); await writeFile(fixture.configurationPath, JSON.stringify({ ...currentConfiguration, passengerDesk: { enabled: false, available: true } }));
    const denied = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(denied.status()).toBe(404); expect(await denied.json()).toMatchObject({ error: { code: "MODULE_WITHDRAWN" } });
    await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(history).toHaveCount(0); withdrawal.release(); await withdrawal.finished; await expect(history).toHaveCount(0);
    const home = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/home"); expect(home.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await home.json()).module.status).toBe("ready");
  } finally { await withdrawal.close(); }
  expect(writes).toHaveLength(1); const after = await currentNativeRun(page, fixture.run.runId); expect(after.state).toEqual(readonly.state); expect(after.clock).toEqual(readonly.clock);
  await info.attach("native-history-lifetime-and-readonly-result", { body: JSON.stringify({ exactRunId: fixture.run.runId, reservationId: reservation.id, otherReservationId: other.id, oldOperationId: originalEnvelope.operationId, originalReceiptUnchanged: true, oldCode, oldLabel, newCode, newLabel, taskAndReservationRetirement: true, observerReads: true, passengerWithdrawnWhileHomeReady: true, browserCommandPosts: writes.length, unchangedNativeStateDuringReads: true, events }), contentType: "application/json" }); 
  } finally { page.off("request", noteWrite); terminals.dispose(); }
});

test("Passenger retires a held History success after an independently denied current older read", async ({ page }, info) => {
  const { copyFile, writeFile } = await import("node:fs/promises");
  const { operationalHistorySchema, productBootstrapSchema, FULL_RUN_READ_CAPABILITIES } = await import("@airline/contracts");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const bootstrap = await page.request.get("/api/v1/app/bootstrap"); expect(bootstrap.status()).toBe(200);
  const grant = productBootstrapSchema.parse(await bootstrap.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  const grantCapabilities = grant.capabilities;
  if (!grantCapabilities) throw Error("The Native fixture must return its explicit full-run capabilities.");
  expect(FULL_RUN_READ_CAPABILITIES.every(capability => grantCapabilities.includes(capability))).toBe(true);
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  let view = await currentNativeRun(page, fixture.run.runId), leg = view.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const person = view.state.passengers.find(row => row.id === leg.passengerId)!, reservation = view.state.reservations.find(row => row.id === person.reservationId)!;
  for (let index = 0; index < 102; index++) {
    const target = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === (index % 2 === 0 ? "20A" : "20C"))!;
    expect(target.passengerLegId).toBeNull(); expect(target.cabin).toBe(view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "assignSeat", workstationId: lobby.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: target.revision }, payload: { passengerLegId: leg.id, seat: target.label } });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope }); expect(reply.status()).toBe(200); expect(receiptSchema.parse(await reply.json()).outcome.status).toBe("committed");
    view = await currentNativeRun(page, fixture.run.runId); leg = view.state.passengerLegs.find(row => row.id === leg.id)!;
  }
  const historyPath = root + "/history?" + new URLSearchParams({ reservationId: reservation.id, flightLegId: leg.flightLegId });
  const latestReply = await page.request.get(historyPath); expect(latestReply.status()).toBe(200); const latest = operationalHistorySchema.parse(await latestReply.json());
  expect(latest.entries).toHaveLength(100); expect(latest.nextBefore).toBeDefined();
  const olderPath = historyPath + "&before=" + latest.nextBefore, olderReply = await page.request.get(olderPath); expect(olderReply.status()).toBe(200);
  expect(operationalHistorySchema.parse(await olderReply.json()).entries).toHaveLength(2);
  const baseline = await currentNativeRun(page, fixture.run.runId);
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/history?runId=" + fixture.run.runId);
  const history = page.getByRole("region", { name: "Reservation history", exact: true }), records = history.getByRole("region", { name: "Reservation history records", exact: true });
  await expect(records.getByRole("row")).toHaveCount(101); await expect(history.getByRole("button", { name: "Load older", exact: true })).toBeEnabled();
  const writes: string[] = [], events: { event: string; at: number; released?: boolean; status?: number; code?: string }[] = [];
  const grantRevisions = [{ role: grant.role, capabilities: grantCapabilities, visibilityVersion: grant.visibilityVersion, moduleRevision: grant.modules.find(row => row.id === "passenger-desk")!.revision }];
  const noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(commandEnvelopeSchema.parse(request.postDataJSON()).operationId); }; page.on("request", noteWrite);
  function deferred<T>() { let resolve!: (value: T) => void, reject!: (failure: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); void promise.catch(() => {}); return { promise, resolve, reject }; }
  const held = deferred<void>(), releaseLatest = deferred<void>(), latestFinished = deferred<void>(), deniedFinished = deferred<void>(), restored = deferred<void>(), releaseContext = deferred<void>(), contextFinished = deferred<void>();
  let capturedLatest: import("@playwright/test").Request | null = null, capturedContext: import("@playwright/test").Request | null = null;
  let latestClaimed = false, olderClaimed = false, contextClaimed = false, latestReleased = false, contextReleased = false, premature = false, closed = false;
  const latestPattern = (url: URL) => url.pathname === root + "/history" && url.searchParams.get("reservationId") === reservation.id && url.searchParams.get("flightLegId") === leg.flightLegId && !url.searchParams.has("before");
  const olderPattern = (url: URL) => url.pathname === root + "/history" && url.searchParams.get("reservationId") === reservation.id && url.searchParams.get("flightLegId") === leg.flightLegId && url.searchParams.get("before") === String(latest.nextBefore);
  const contextPattern = (url: URL) => url.pathname === root + "/context";
  const record = (event: string, extra: { released?: boolean; status?: number; code?: string } = {}) => events.push({ event, at: Date.now(), ...extra });
  const observe = (response: import("@playwright/test").Response) => {
    if (response.request() === capturedLatest) { record("exact-late-history-browser-response", { status: response.status(), released: latestReleased }); if (!latestReleased) { premature = true; held.reject(Error("Held History arrived before caller release.")); } }
    if (response.request() === capturedContext) { record("exact-context-browser-response", { status: response.status(), released: contextReleased }); if (!contextReleased) { premature = true; contextFinished.reject(Error("Runtime context arrived before caller release.")); } }
  };
  const abandon = () => { closed = true; releaseLatest.resolve(); releaseContext.resolve(); restored.resolve(); if (!latestClaimed) held.reject(Error("Page closed before a held Native History response.")); };
  async function setGrant(role: typeof grant.role, capabilities: readonly string[]) {
    const reply = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role, airlines: grant.airlines, stations: grant.stations, capabilities } }); expect(reply.status()).toBe(201);
    const currentReply = await page.request.get("/api/v1/app/bootstrap"); expect(currentReply.status()).toBe(200); const current = productBootstrapSchema.parse(await currentReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
    if (!current.capabilities) throw Error("The Native grant read-back must return its explicit capability array.");
    expect(current.role).toBe(role); expect(current.capabilities.toSorted()).toEqual([...capabilities].sort()); expect(current.stations).toEqual(grant.stations); expect(current.airlines).toEqual(grant.airlines);
    expect(current.visibilityVersion).toBeGreaterThan(grantRevisions.at(-1)!.visibilityVersion); grantRevisions.push({ role: current.role, capabilities: current.capabilities, visibilityVersion: current.visibilityVersion, moduleRevision: current.modules.find(row => row.id === "passenger-desk")!.revision });
  }
  const latestHandler = async (route: import("@playwright/test").Route) => {
    if (latestClaimed || route.request().method() !== "GET") { await route.fallback(); return; } latestClaimed = true; capturedLatest = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(200); expect(operationalHistorySchema.parse(JSON.parse(bytes.toString()))).toEqual(latest);
      record("native-latest-fetched", { status: response.status() }); held.resolve(); await releaseLatest.promise; if (closed) throw Error("Page closed before late History delivery."); record("late-history-delivery-attempt", { released: latestReleased });
      try { await route.fulfill({ response, body: bytes }); } catch (failure) { if (!capturedLatest.failure()) throw failure; record("late-history-delivery-cancelled"); }
      const received = await capturedLatest.response(); if (received) { expect(await received.finished()).toBeNull(); } else { expect(capturedLatest.failure()).not.toBeNull(); record("late-history-request-retired"); }
      expect(premature).toBe(false); latestFinished.resolve();
    } catch (failure) { held.reject(failure); latestFinished.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(latestPattern, latestHandler).catch(() => {}); record("latest-owner-cleanup"); }
  };
  const olderHandler = async (route: import("@playwright/test").Route) => {
    if (olderClaimed || route.request().method() !== "GET") { await route.fallback(); return; } olderClaimed = true;
    try {
      const partial = FULL_RUN_READ_CAPABILITIES.filter(capability => capability !== "loading.read"); await setGrant("observer", partial); record("current-read-grant-withdrawn");
      const independent = await page.request.get(olderPath); expect(independent.status()).toBe(403); expect(await independent.json()).toMatchObject({ error: { code: "FULL_RUN_READ_REQUIRED" } });
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(403); expect(JSON.parse(bytes.toString())).toMatchObject({ error: { code: "FULL_RUN_READ_REQUIRED" } }); record("native-older-denied", { status: response.status(), code: "FULL_RUN_READ_REQUIRED" });
      await setGrant(grant.role, grantCapabilities); record("original-grant-restored"); restored.resolve(); await route.fulfill({ response, body: bytes }); const received = await route.request().response(); expect(received).not.toBeNull(); expect(received!.status()).toBe(403); expect(await received!.finished()).toBeNull(); record("exact-older-browser-denial", { status: received!.status() }); deniedFinished.resolve();
    } catch (failure) { restored.resolve(); deniedFinished.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(olderPattern, olderHandler).catch(() => {}); record("older-owner-cleanup"); }
  };
  const contextHandler = async (route: import("@playwright/test").Route) => {
    if (contextClaimed || route.request().method() !== "GET") { await route.fallback(); return; } contextClaimed = true; capturedContext = route.request();
    try {
      await restored.promise; const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(200); record("native-current-context-fetched", { status: response.status() });
      await releaseContext.promise; if (closed) throw Error("Page closed before current context delivery."); record("current-context-delivery-attempt", { released: contextReleased }); await route.fulfill({ response, body: bytes }); const received = await capturedContext.response(); if (received) expect(await received.finished()).toBeNull(); else expect(capturedContext.failure()).not.toBeNull(); expect(premature).toBe(false); contextFinished.resolve();
    } catch (failure) { contextFinished.reject(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(contextPattern, contextHandler).catch(() => {}); record("context-owner-cleanup"); }
  };
  page.on("response", observe); page.once("close", abandon); await page.route(contextPattern, contextHandler); await page.route(latestPattern, latestHandler); await page.route(olderPattern, olderHandler);
  try {
    await history.getByRole("button", { name: "Refresh History", exact: true }).click(); await held.promise;
    await history.getByRole("button", { name: "Load older", exact: true }).click(); await deniedFinished.promise;
    await expect(history.getByText("Older History could not be read", { exact: true })).toBeVisible(); await expect(records).toHaveCount(0);
    record("denied-current-history-cleared"); latestReleased = true; record("caller-late-history-release", { released: latestReleased }); releaseLatest.resolve(); await latestFinished.promise;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const restoredNative = await currentNativeRun(page, fixture.run.runId); expect(restoredNative.state).toEqual(baseline.state); expect(restoredNative.clock).toEqual(baseline.clock); expect(writes).toEqual([]);
    await info.attach("native-history-denial-late-response-facts", { body: JSON.stringify({ exactRunId: fixture.run.runId, reservationId: reservation.id, flightId: leg.flightLegId, latestSequences: latest.entries.map(row => row.sequence), deniedOlderCursor: latest.nextBefore, nativeDeniedStatus: 403, nativeDeniedCode: "FULL_RUN_READ_REQUIRED", rowsAfterDenial: 0, rowsAfterLateReply: await records.count(), commandPosts: writes, noOperationalEffects: true, grantRevisions, events, premature }), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-history-after-denial-and-late-success.png"), fullPage: true });
    await expect(records).toHaveCount(0); await expect(history).not.toContainText(latest.entries[0]!.operationId); expect(premature).toBe(false);
  } finally {
    latestReleased = true; contextReleased = true; releaseLatest.resolve(); releaseContext.resolve(); restored.resolve();
    if (latestClaimed) await latestFinished.promise.catch(() => {}); if (contextClaimed) await contextFinished.promise.catch(() => {}); if (olderClaimed) await deniedFinished.promise.catch(() => {});
    await page.unroute(latestPattern, latestHandler).catch(() => {}); await page.unroute(olderPattern, olderHandler).catch(() => {}); await page.unroute(contextPattern, contextHandler).catch(() => {}); page.off("response", observe); page.off("close", abandon); page.off("request", noteWrite);
    await writeFile(info.outputPath("native-history-denial-held-order.json"), JSON.stringify({ events, grantRevisions, latestClaimed, olderClaimed, contextClaimed, premature }, null, 2)); await info.attach("native-history-denial-held-order", { path: info.outputPath("native-history-denial-held-order.json"), contentType: "application/json" });
  }
});

test("Passenger keeps the oldest failed bag output visible after three successful reprints of the same accepted tag", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  const initial = await currentNativeRun(page, fixture.run.runId), person = initial.state.passengers.find(row => row.id === "pax-001")!, leg = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const reservation = initial.state.reservations.find(row => row.id === person.reservationId)!, seat = initial.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null }); expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(initial.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  async function setup(command: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope }); expect(reply.status()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return envelope;
  }
  await setup("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision });
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!;
  const checkIn = await setup("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: seated.revision });
  const before = await currentNativeRun(page, fixture.run.runId), accepted = before.state.passengerLegs.find(row => row.id === leg.id)!, workstation = before.state.workstations.find(row => row.id === lobby.workstationId)!;
  const printer = before.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!;
  expect(accepted).toMatchObject({ accepted: true, boarded: false, seat: "20A" }); expect(printer).toMatchObject({ state: "online" }); expect(before.clock.state).toBe("paused");
  expect(before.state.bags.filter(row => row.passengerLegId === leg.id)).toEqual([]);
  await setup("failNextOutput", { deviceId: printer.id });
  const armed = await currentNativeRun(page, fixture.run.runId); expect(armed.state.devices.find(row => row.id === printer.id)).toMatchObject({ state: "online", failNext: true });
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module.status).toBe("ready");
  await page.goto("/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/overview?runId=" + fixture.run.runId);
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  const name = person.givenName + " " + person.familyName, traveller = page.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("button", { name, exact: true });
  await expect(traveller).toHaveAttribute("id", "passenger-traveller-" + leg.id); await traveller.click(); await page.getByRole("tab", { name: "Bags", exact: true }).click();
  const bags = page.getByRole("region", { name: "Bags for " + name, exact: true }), accept = bags.getByRole("button", { name: "Accept one bag", exact: true });
  await expect(bags.getByRole("heading", { name: "Bags · " + name, exact: true })).toBeVisible(); await expect(accept).toBeEnabled(); await bags.getByRole("spinbutton", { name: "Bag weight (kg)", exact: true }).fill("18.5");
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], receipts: ReturnType<typeof receiptSchema.parse>[] = [];
  const noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); }; page.on("request", noteWrite);
  try {
    const firstReply = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "acceptBag");
    await accept.click(); const first = await firstReply; expect(first.status()).toBe(200); const receipt = receiptSchema.parse(await first.json()); expect(receipt.outcome.status).toBe("committed"); receipts.push(receipt);
    expect(writes).toHaveLength(1); const original = writes[0]!;
    expect(original).toEqual({ operationId: receipt.operationId, command: "acceptBag", workstationId: lobby.workstationId, expected: { passengerLegRevision: accepted.revision }, payload: { passengerLegId: leg.id, weightKg: 18.5, deviceId: printer.id } });
    const bagUpdates = receipt.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : []); expect(bagUpdates).toHaveLength(1); const bag = bagUpdates[0]!;
    expect(bag).toMatchObject({ id: "bag-" + leg.id, passengerLegId: leg.id, weightKg: 18.5, accepted: true, loaded: false, revision: 1, tagOutputState: "pending", synthetic: true }); expect(bag.licensePlate).toMatch(/^\d{10}$/);
    await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + original.operationId)?.state).toBe("failed");
    const failedView = await currentNativeRun(page, fixture.run.runId), failedBag = failedView.state.bags.find(row => row.id === bag.id)!, oldest = failedView.state.printJobs.find(row => row.id === "print-" + original.operationId)!;
    expect(failedBag).toEqual({ ...bag, tagOutputState: "failed" }); expect(oldest).toMatchObject({ documentId: bag.id, documentKind: "bag", documentRevision: 1, deviceId: printer.id, workstationId: lobby.workstationId, state: "failed", failureReason: "The virtual output failed." });
    const failureLine = oldest.failureReason + " · " + printer.id + " · document revision 1";
    await expect(bags.getByText(failureLine, { exact: true })).toBeVisible(); await expect(bags.getByText("Output failed", { exact: true })).toHaveCount(2); await expect(accept).toBeDisabled();
    const reprint = bags.getByRole("button", { name: "Reprint bag tag", exact: true });
    for (let index = 0; index < 3; index++) {
      await expect(reprint).toBeEnabled();
      const reprintReply = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON().command === "reprintDocument");
      await reprint.click(); const reply = await reprintReply; expect(reply.status()).toBe(200); const result = receiptSchema.parse(await reply.json()); expect(result.outcome.status).toBe("committed"); receipts.push(result);
      expect(writes).toHaveLength(index + 2); const envelope = writes[index + 1]!;
      expect(envelope).toEqual({ operationId: result.operationId, command: "reprintDocument", workstationId: lobby.workstationId, expected: { documentRevision: 1 }, payload: { documentId: bag.id, documentKind: "bag", deviceId: printer.id } });
      const updates = result.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); expect(updates).toHaveLength(1); expect(updates[0]).toMatchObject({ id: "print-" + result.operationId, documentId: bag.id, documentKind: "bag", documentRevision: 1, deviceId: printer.id, workstationId: lobby.workstationId, state: "pending" });
      await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === "print-" + result.operationId)?.state).toBe("succeeded");
    }
    const final = await currentNativeRun(page, fixture.run.runId), jobs = final.state.printJobs.filter(row => row.documentKind === "bag" && row.documentId === bag.id), finalBag = final.state.bags.find(row => row.id === bag.id)!;
    expect(jobs).toHaveLength(4); expect(new Set(jobs.map(row => row.id)).size).toBe(4); expect(new Set(writes.map(row => row.operationId)).size).toBe(4);
    expect(jobs.map(row => row.id)).toEqual(writes.map(row => "print-" + row.operationId)); expect(jobs.map(row => row.state)).toEqual(["failed", "succeeded", "succeeded", "succeeded"]);
    expect(jobs[0]).toEqual(oldest); expect(jobs.map(row => [row.documentId, row.documentRevision, row.deviceId])).toEqual(Array.from({ length: 4 }, () => [bag.id, 1, printer.id]));
    expect(finalBag).toEqual({ ...bag, tagOutputState: "succeeded" }); expect(final.state.bags.filter(row => row.passengerLegId === leg.id)).toEqual([finalBag]);
    expect(final.state.passengerLegs).toEqual(failedView.state.passengerLegs); expect(final.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(final.state.seats).toEqual(before.state.seats); expect(final.clock).toEqual(before.clock);
    expect(final.state.audit.filter(row => row.command === "checkIn").map(row => row.operationId)).toEqual([checkIn.operationId]); expect(final.state.audit.filter(row => row.command === "acceptBag").map(row => row.operationId)).toEqual([original.operationId]); expect(final.state.audit.filter(row => row.command === "reprintDocument").map(row => row.operationId)).toEqual(writes.slice(1).map(row => row.operationId));
    const retainedIds: string[] = [];
    for (const [index, envelope] of writes.entries()) {
      const reply = await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + envelope.operationId); expect(reply.status()).toBe(200); const retained = originalRunResultSchema.parse(await reply.json()); expect(retained.envelope).toEqual(envelope); expect(retained.receipt).toEqual(receipts[index]); retainedIds.push(retained.envelope.operationId);
    }
    await info.attach("native-four-bag-output-jobs-public-facts", { body: JSON.stringify({ runId: final.runId, passengerLegId: leg.id, ownLobbyId: lobby.workstationId, bag: finalBag, jobs, writes, retainedOriginalIds: retainedIds, expectedVisibleFailure: failureLine, acceptedBags: 1, matchingJobs: 4, uniqueOutputOperations: 4, acceptedNotLoaded: true, sameIssuanceAndPausedClock: true, noRepeatedAcceptance: true }), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-four-bag-output-job-history.png"), fullPage: true });
    await expect(bags).toContainText("Tag " + bag.licensePlate); await expect(bags).toContainText("18.5 kg · Accepted · Not yet loaded"); await expect(accept).toBeDisabled();
    await expect(bags.getByText("Virtual bag tag output · " + printer.id + " · document revision 1", { exact: true })).toHaveCount(3);
    await expect(bags.getByText(failureLine, { exact: true })).toBeVisible();
    await expect(bags.getByText("Output failed", { exact: true })).toHaveCount(1);
    expect(writes).toHaveLength(4);
  } finally { page.off("request", noteWrite); }
});


test("Passenger Bags changes the exact traveller in its current task while drafts and late original recovery stay with their target", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises");
  const { snapshotSchema } = await import("@airline/contracts");
  const { holdNextRequest } = await import("./helpers.js");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const enabledModuleConfiguration = JSON.parse(await readFixtureConfig(fixture.configurationPath, "utf8"));
  await writeFixtureConfig(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  async function command(command: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect(reply.status()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return receipt;
  }
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const view = await currentNativeRun(page, fixture.run.runId), leg = view.state.passengerLegs.find(row => row.id === id)!, seat = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(leg).toMatchObject({ accepted: false, boarded: false, hold: null }); expect(seat.passengerLegId).toBeNull();
    expect(seat.cabin).toBe(view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision });
    const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === id)!;
    await command("checkIn", { passengerLegId: id }, { passengerLegRevision: seated.revision });
  }
  const before = await currentNativeRun(page, fixture.run.runId), legs = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  const names = legs.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return person.givenName + " " + person.familyName; }); expect(new Set(names).size).toBe(2);
  const reservation = before.state.reservations.find(row => row.passengerIds.includes(legs[0]!.passengerId))!; expect(reservation.passengerIds).toContain(legs[1]!.passengerId);
  const workstation = before.state.workstations.find(row => row.id === lobby.workstationId)!, printer = before.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!;
  expect(printer).toMatchObject({ state: "online" }); expect(before.state.bags.filter(row => legs.some(leg => leg.id === row.passengerLegId))).toEqual([]);
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk");
  expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  const taskPath = "/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id, query = "?runId=" + fixture.run.runId;
  await page.goto(taskPath + "/bags" + query);
  const inspector = page.getByRole("region", { name: "Active traveller", exact: true }), selector = page.getByRole("combobox", { name: "Bag traveller", exact: true });
  const bags = (index: number) => page.getByRole("region", { name: "Bags for " + names[index], exact: true });
  const weight = (index: number) => bags(index).getByRole("spinbutton", { name: "Bag weight (kg)", exact: true });
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  await expect(bags(0).getByRole("heading", { name: "Bags · " + names[0], exact: true })).toBeVisible();
  await expect(page.getByText("2 selected for check-in", { exact: true })).toBeVisible();
  await info.attach("native-bag-selector-prerequisites", { body: JSON.stringify({ runId: before.runId, reservationId: reservation.id, exactLegIds: legs.map(row => row.id), names, selectedPartyCount: 2, accepted: legs.map(row => row.accepted), ownPrinterId: printer.id, currentTask: "bags" }), contentType: "application/json" });
  await expect(selector).toBeVisible();
  await selector.click(); const options = page.getByRole("option"); await expect(options).toHaveCount(2);
  for (const [index, name] of names.entries()) await expect(options.nth(index)).toHaveAccessibleName(name);
  await page.keyboard.press("Escape");
  await expect(selector).toContainText(names[0]!); await expect(weight(0)).toHaveValue("18"); await weight(0).fill("18.5");
  await chooseOwned(page, "Bag traveller", names[1]!); await expect(page).toHaveURL(new URL(taskPath + "/bags" + query, page.url()).href);
  await expect(inspector.getByRole("heading", { name: names[1], exact: true })).toBeVisible(); await expect(weight(1)).toHaveValue("18"); await weight(1).fill("17.6");
  await chooseOwned(page, "Bag traveller", names[0]!); await expect(weight(0)).toHaveValue("18.5");
  const terminals = observeCommandTerminals(page);
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  const noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); writes.push(envelope); terminals.capture(request, envelope.operationId); } };
  page.on("request", noteWrite);
  try {
  await command("loseNextReply", { workstationId: lobby.workstationId });
  await bags(0).getByRole("button", { name: "Accept one bag", exact: true }).click();
  const originalStatus = bags(0).getByRole("status", { name: "Bag request for " + names[0], exact: true }); await expect(originalStatus).toContainText("Unconfirmed");
  expect(writes).toHaveLength(1); const envelope = writes[0]!;
  expect(envelope).toMatchObject({ command: "acceptBag", workstationId: lobby.workstationId, expected: { passengerLegRevision: legs[0]!.revision }, payload: { passengerLegId: legs[0]!.id, weightKg: 18.5, deviceId: printer.id } });
  const originalPath = nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + envelope.operationId;
  expect(await terminals.wait(envelope.operationId)).toMatchObject({ operationId: envelope.operationId, event: "requestfailed", status: 200, failureText: "net::ERR_CONTENT_LENGTH_MISMATCH" });
  const independentReply = await page.request.get(originalPath); expect(independentReply.status()).toBe(200);
  const independent = originalRunResultSchema.parse(await independentReply.json()); expect(independent.envelope).toEqual(envelope); expect(independent.receipt.outcome.status).toBe("committed");
  const acceptedBags = independent.receipt.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : []), acceptedJobs = independent.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []);
  expect(acceptedBags).toHaveLength(1); expect(acceptedJobs).toHaveLength(1); const acceptedBag = acceptedBags[0]!, job = acceptedJobs[0]!;
  expect(acceptedBag).toMatchObject({ passengerLegId: legs[0]!.id, weightKg: 18.5, accepted: true, loaded: false, revision: 1 }); expect(acceptedBag.licensePlate).toMatch(/^\d{10}$/);
  expect(job).toMatchObject({ documentId: acceptedBag.id, documentKind: "bag", documentRevision: 1, deviceId: printer.id, workstationId: lobby.workstationId });
  await weight(0).fill("19.4");
  const originalURL = new URL(originalPath, page.url()).href, held = await holdNextRequest(page, originalURL);
  const late = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === originalPath); void late.catch(() => {});
  let reached = false;
  try {
    await originalStatus.getByRole("button", { name: "Resolve original bag request for " + names[0], exact: true }).click(); await held.started; reached = true;
    await chooseOwned(page, "Bag traveller", names[1]!); await expect(page).toHaveURL(new URL(taskPath + "/bags" + query, page.url()).href);
    await expect(weight(1)).toHaveValue("17.6"); await expect(bags(1).getByRole("status", { name: "Bag request for " + names[0], exact: true })).toHaveCount(0);
    held.release(); const delivered = await late; expect(delivered.status()).toBe(200); expect(await delivered.finished()).toBeNull();
    expect(originalRunResultSchema.parse(await delivered.json())).toEqual(independent);
    await expect(bags(1).getByRole("status", { name: "Bag request for " + names[0], exact: true })).toHaveCount(0);
    await expect(bags(1).getByText("Bag request could not be confirmed", { exact: true })).toHaveCount(0);
    await expect(weight(1)).toHaveValue("17.6"); await expect(bags(1).getByRole("button", { name: "Accept one bag", exact: true })).toBeEnabled(); expect(writes).toHaveLength(1);
    await info.attach("native-bag-selector-held-original-order", { body: JSON.stringify({ originalOperationId: envelope.operationId, heldOriginalPath: originalPath, targetBeforeRelease: legs[0]!.id, activeAtRelease: legs[1]!.id, currentTask: "bags", deliveredStatus: delivered.status(), currentDraft: await weight(1).inputValue(), oldTargetFeedbackAbsent: true, browserCommandPosts: writes.length }), contentType: "application/json" });
  } finally { held.release(); if (reached) await late.catch(() => {}); await page.unroute(originalURL); }
  await chooseOwned(page, "Bag traveller", names[0]!); await expect(weight(0)).toHaveValue("19.4");
  await expect(originalStatus).toContainText("Bag request recorded"); await expect(originalStatus).toContainText("Requested weight 18.5 kg"); await expect(originalStatus).toContainText(envelope.operationId);
  const refresh = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === root + "/snapshot");
  await originalStatus.getByRole("button", { name: "Resolve original bag request for " + names[0], exact: true }).click(); const refreshedReply = await refresh;
  expect(refreshedReply.status()).toBe(200); expect(snapshotSchema.parse(await refreshedReply.json()).runId).toBe(fixture.run.runId);
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Current"); await expect(weight(0)).toHaveValue("19.4"); expect(writes).toHaveLength(1);
  await chooseOwned(page, "Bag traveller", names[1]!); await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "History traveller", exact: true })).toContainText(names[1]!);
  await page.getByRole("tab", { name: "Seats", exact: true }).click(); await expect(page.getByRole("combobox", { name: "Seat traveller", exact: true })).toContainText(names[1]!);
  await page.getByRole("tab", { name: "Bags", exact: true }).click(); await expect(selector).toContainText(names[1]!); await expect(weight(1)).toHaveValue("17.6");
  await chooseOwned(page, "Bag traveller", names[0]!); await expect(weight(0)).toHaveValue("19.4");
  await page.getByRole("tab", { name: "Overview", exact: true }).click(); const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  for (const [index, name] of names.entries()) await expect(roster.getByRole("checkbox", { name: "Select " + name, exact: true })).toBeChecked();
  await expect(roster.getByRole("button", { name: names[0], exact: true })).toHaveAttribute("id", "passenger-traveller-" + legs[0]!.id);
  await expect(roster.getByRole("button", { name: names[0], exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("tab", { name: "Bags", exact: true }).click(); await expect(weight(0)).toHaveValue("19.4"); await expect(originalStatus).toContainText(envelope.operationId);
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.printJobs.find(row => row.id === job.id)?.state).toBe("succeeded");
  const after = await currentNativeRun(page, fixture.run.runId), targetBags = after.state.bags.filter(row => legs.some(leg => leg.id === row.passengerLegId));
  expect(targetBags).toEqual([{ ...acceptedBag, tagOutputState: "succeeded" }]);
  expect(after.state.printJobs.filter(row => row.documentKind === "bag" && row.documentId === acceptedBag.id)).toHaveLength(1);
  expect(after.state.audit.filter(row => row.command === "acceptBag").map(row => row.operationId)).toEqual([envelope.operationId]);
  expect(after.state.passengerLegs.find(row => row.id === legs[0]!.id)).toEqual({ ...legs[0]!, revision: legs[0]!.revision + 1 });
  expect(after.state.passengerLegs.filter(row => row.id !== legs[0]!.id)).toEqual(before.state.passengerLegs.filter(row => row.id !== legs[0]!.id));
  expect(after.state.bags.filter(row => !legs.some(leg => leg.id === row.passengerLegId))).toEqual(before.state.bags);
  expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.seats).toEqual(before.state.seats); expect(after.clock).toEqual(before.clock); expect(writes).toEqual([envelope]);
  const retainedReply = await page.request.get(originalPath); expect(retainedReply.status()).toBe(200); expect(originalRunResultSchema.parse(await retainedReply.json())).toEqual(independent);
  await info.attach("native-bag-selector-exact-effects", { body: JSON.stringify({ original: independent, browserWrites: writes, exactPartyLegIds: legs.map(row => row.id), retainedDrafts: ["19.4", "17.6"], bags: targetBags, matchingOutputJobs: after.state.printJobs.filter(row => row.documentId === acceptedBag.id), currentTask: "bags", acceptanceEffects: 1, outputEffects: 1, noLoadingEffect: true, sameIssuanceAndClock: true }), contentType: "application/json" });
  
  } finally { page.off("request", noteWrite); terminals.dispose(); }
});

test("Passenger History changes its exact active traveller without leaving the task or narrowing reservation records", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises"); const { operationalHistorySchema } = await import("@airline/contracts");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json();
  const lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  const setupOperations: string[] = [];
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const view = await currentNativeRun(page, fixture.run.runId), leg = view.state.passengerLegs.find(row => row.id === id)!, seat = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    expect(leg).toMatchObject({ accepted: false, boarded: false, hold: null }); expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "assignSeat", workstationId: lobby.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope }); expect(reply.status()).toBe(200);
    const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); expect(receipt.operationId).toBe(envelope.operationId); setupOperations.push(receipt.operationId);
  }
  const before = await currentNativeRun(page, fixture.run.runId), legs = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(row => row.id === id)!);
  const names = legs.map(leg => { const person = before.state.passengers.find(row => row.id === leg.passengerId)!; return person.givenName + " " + person.familyName; }); expect(new Set(names).size).toBe(2);
  const reservation = before.state.reservations.find(row => row.passengerIds.includes(legs[0]!.passengerId))!; expect(reservation.passengerIds).toContain(legs[1]!.passengerId);
  const historyPath = root + "/history?" + new URLSearchParams({ reservationId: reservation.id, flightLegId: legs[0]!.flightLegId });
  const independentReply = await page.request.get(historyPath); expect(independentReply.status()).toBe(200); const independent = operationalHistorySchema.parse(await independentReply.json());
  expect(independent).toMatchObject({ runId: before.runId, reservationId: reservation.id, flightLegId: legs[0]!.flightLegId }); expect(independent.entries).toHaveLength(2);
  expect(independent.entries.map(row => row.operationId)).toEqual([...setupOperations].reverse());
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk");
  expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "passenger-desk", status: "ready" });
  const taskPath = "/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id, query = "?runId=" + fixture.run.runId;
  await page.goto(taskPath + "/history" + query);
  const history = page.getByRole("region", { name: "Reservation history", exact: true }), records = history.getByRole("region", { name: "Reservation history records", exact: true });
  const inspector = page.getByRole("region", { name: "Active traveller", exact: true }), selector = page.getByRole("combobox", { name: "History traveller", exact: true });
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible(); await expect(history.getByRole("heading", { name: "History · " + reservation.locator, exact: true })).toBeVisible();
  await expect(records.getByRole("row")).toHaveCount(3); await expect(page.getByText("2 selected for check-in", { exact: true })).toBeVisible();
  await info.attach("native-history-selector-prerequisites", { body: JSON.stringify({ runId: before.runId, reservationId: reservation.id, flightLegId: legs[0]!.flightLegId, exactLegIds: legs.map(row => row.id), names, selectedPartyCount: 2, visibleReservationOperations: independent.entries.map(row => row.operationId), currentTask: "history" }), contentType: "application/json" });
  await expect(selector).toBeVisible();
  await selector.click(); const options = page.getByRole("option"); await expect(options).toHaveCount(2);
  for (const [index, name] of names.entries()) await expect(options.nth(index)).toHaveAccessibleName(name); await page.keyboard.press("Escape");
  const operationIds = () => records.getByRole("row").evaluateAll(rows => rows.slice(1).map(row => row.querySelectorAll("td")[3]?.textContent?.trim()));
  expect(await operationIds()).toEqual(independent.entries.map(row => row.operationId));
  const writes: string[] = []; const noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(request.url()); }; page.on("request", noteWrite);
  await chooseOwned(page, "History traveller", names[1]!); await expect(page).toHaveURL(new URL(taskPath + "/history" + query, page.url()).href);
  await expect(inspector.getByRole("heading", { name: names[1], exact: true })).toBeVisible(); await expect(inspector).toContainText("20B");
  expect(await operationIds()).toEqual(independent.entries.map(row => row.operationId)); await expect(page.getByText("2 selected for check-in", { exact: true })).toBeVisible();
  const refreshed = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === root + "/history");
  await history.getByRole("button", { name: "Refresh History", exact: true }).click(); const refreshedReply = await refreshed;
  expect(refreshedReply.status()).toBe(200); expect(operationalHistorySchema.parse(await refreshedReply.json())).toEqual(independent);
  await expect(history.getByRole("button", { name: "Refresh History", exact: true })).toBeEnabled(); await expect(selector).toContainText(names[1]!); expect(await operationIds()).toEqual(independent.entries.map(row => row.operationId));
  await page.getByRole("tab", { name: "Seats", exact: true }).click(); await expect(page.getByRole("combobox", { name: "Seat traveller", exact: true })).toContainText(names[1]!);
  await chooseOwned(page, "Seat traveller", names[0]!); await page.getByRole("tab", { name: "Bags", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Bag traveller", exact: true })).toContainText(names[0]!); await expect(page.getByRole("region", { name: "Bags for " + names[0], exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "History", exact: true }).click(); await expect(selector).toContainText(names[0]!); expect(await operationIds()).toEqual(independent.entries.map(row => row.operationId));
  await chooseOwned(page, "History traveller", names[1]!); await expect(page).toHaveURL(new URL(taskPath + "/history" + query, page.url()).href);
  await page.getByRole("tab", { name: "Overview", exact: true }).click(); const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  for (const [index, name] of names.entries()) await expect(roster.getByRole("checkbox", { name: "Select " + name, exact: true })).toBeChecked();
  await expect(roster.getByRole("button", { name: names[1], exact: true })).toHaveAttribute("id", "passenger-traveller-" + legs[1]!.id); await expect(roster.getByRole("button", { name: names[1], exact: true })).toHaveAttribute("aria-pressed", "true");
  const after = await currentNativeRun(page, fixture.run.runId); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments);
  expect(after.state.bags).toEqual(before.state.bags); expect(after.state.printJobs).toEqual(before.state.printJobs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.audit).toEqual(before.state.audit); expect(after.clock).toEqual(before.clock); expect(writes).toEqual([]);
  await info.attach("native-history-selector-preserved-scope", { body: JSON.stringify({ nativeHistory: independent, exactActiveLegId: legs[1]!.id, selectedPartyLegIds: legs.map(row => row.id), sameReservationAndFlight: true, browserWrites: writes, existingSeatTravellerNamePreserved: true }), contentType: "application/json" });
  page.off("request", noteWrite);
});

test("Passenger History retains exact pages and nonzero scroll while its traveller changes during held older and latest reads", async ({ page }, info) => {
  const { copyFile } = await import("node:fs/promises"), { operationalHistorySchema } = await import("@airline/contracts");
  await copyFile(process.env.OPS_E2E_BUILD_RECEIPT!, info.outputPath("certified-build-receipt.json"));
  await info.attach("prepared-build-receipt", { path: info.outputPath("certified-build-receipt.json"), contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  const root = nativeOperating + "/runs/" + fixture.run.runId;
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned: { workstations: { workstationId: string; mode: string }[] } = await ownedReply.json(), lobby = owned.workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  const initial = await currentNativeRun(page, fixture.run.runId), ids = ["pax-001-leg-102", "pax-002-leg-102"], currentLegs = new Map(ids.map(id => [id, initial.state.passengerLegs.find(row => row.id === id)!]));
  const reservation = initial.state.reservations.find(row => row.passengerIds.includes(currentLegs.get(ids[0]!)!.passengerId))!, flightLegId = currentLegs.get(ids[0]!)!.flightLegId;
  expect(reservation.passengerIds).toContain(currentLegs.get(ids[1]!)!.passengerId); expect(currentLegs.get(ids[1]!)!.flightLegId).toBe(flightLegId);
  const names = ids.map(id => { const leg = currentLegs.get(id)!, person = initial.state.passengers.find(row => row.id === leg.passengerId)!; expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null }); return person.givenName + " " + person.familyName; }); expect(new Set(names).size).toBe(2);
  const layout = new Map(initial.state.seats.filter(row => row.flightLegId === flightLegId).map(row => [row.label, row])), seedOperations: string[] = [];
  for (let index = 0; index < 106; index++) {
    const targetIndex = index % 2, id = ids[targetIndex]!, leg = currentLegs.get(id)!, turn = Math.floor(index / 2);
    const label = targetIndex === 0 ? turn % 2 === 0 ? "20A" : "20C" : turn % 2 === 0 ? "20B" : "20D", seat = layout.get(label)!;
    expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(initial.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "assignSeat", workstationId: lobby.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: id, seat: label } });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope }); expect(reply.status()).toBe(200);
    const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); expect(receipt.operationId).toBe(envelope.operationId); seedOperations.push(envelope.operationId);
    const changedLeg = receipt.changes.updates.flatMap(row => row.collection === "passengerLegs" ? [row.entity] : []).find(row => row.id === id)!; expect(changedLeg).toBeTruthy(); currentLegs.set(id, changedLeg);
    for (const updated of receipt.changes.updates.flatMap(row => row.collection === "seats" ? [row.entity] : [])) layout.set(updated.label, updated);
  }
  const before = await currentNativeRun(page, fixture.run.runId); expect(before.clock.state).toBe("paused");
  const historyPath = root + "/history?" + new URLSearchParams({ reservationId: reservation.id, flightLegId });
  const readHistory = async (path: string) => { const reply = await page.request.get(path); expect(reply.status()).toBe(200); const body = operationalHistorySchema.parse(await reply.json()); expect(body).toMatchObject({ runId: before.runId, reservationId: reservation.id, flightLegId }); return body; };
  const latest = await readHistory(historyPath); expect(latest.entries).toHaveLength(100); expect(latest.nextBefore).toBe(latest.entries.at(-1)!.sequence);
  const older = await readHistory(historyPath + "&before=" + latest.nextBefore); expect(older.entries).toHaveLength(6); expect(older.nextBefore).toBeUndefined();
  const all = [...latest.entries, ...older.entries]; expect(all.map(row => row.operationId)).toEqual([...seedOperations].reverse()); expect(new Set(all.map(row => row.sequence)).size).toBe(106); expect(all.map(row => row.sequence)).toEqual(all.map(row => row.sequence).toSorted((a, b) => b - a));
  for (const name of names) expect(latest.entries.some(row => row.facts.some(fact => fact.label === "Traveller" && fact.value === name))).toBe(true);
  const admission = await page.request.get("/api/v1/app/workspaces/" + fixture.workspace.id + "/modules/passenger-desk"); expect(admission.status()).toBe(200); expect(productModuleAdmissionSchema.parse(await admission.json()).module.status).toBe("ready");
  const taskPath = "/app/workspaces/" + fixture.workspace.id + "/passenger-desk/reservations/" + reservation.id + "/history?runId=" + fixture.run.runId;
  const writes: string[] = [], noteWrite = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(request.url()); }; page.on("request", noteWrite);
  await page.goto(taskPath);
  const history = page.getByRole("region", { name: "Reservation history", exact: true }), records = history.getByRole("region", { name: "Reservation history records", exact: true }), selector = page.getByRole("combobox", { name: "History traveller", exact: true }), inspector = page.getByRole("region", { name: "Active traveller", exact: true });
  const operationIds = () => records.getByRole("row").evaluateAll(rows => rows.slice(1).map(row => row.querySelectorAll("td")[3]?.textContent?.trim()));
  const scrollPosition = () => records.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }));
  await expect(history.getByRole("heading", { name: "History · " + reservation.locator, exact: true })).toBeVisible(); await expect(records.getByRole("row")).toHaveCount(101);
  expect(await operationIds()).toEqual(latest.entries.map(row => row.operationId)); await expect(selector).toContainText(names[0]!); await expect(page.getByText("2 selected for check-in", { exact: true })).toBeVisible();
  await selector.click(); await expect(page.getByRole("option")).toHaveCount(2); for (const [index, name] of names.entries()) await expect(page.getByRole("option").nth(index)).toHaveAccessibleName(name); await page.keyboard.press("Escape");
  const scroll = await records.evaluate(async element => { element.scrollTop = 400; element.scrollLeft = 80; await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); return { top: element.scrollTop, left: element.scrollLeft, height: element.clientHeight, extent: element.scrollHeight, width: element.clientWidth, horizontalExtent: element.scrollWidth }; });
  expect(scroll.top).toBeGreaterThan(0); expect(scroll.left).toBeGreaterThan(0); expect(scroll.extent).toBeGreaterThan(scroll.height); expect(scroll.horizontalExtent).toBeGreaterThan(scroll.width);
  const retainedScroll = { top: scroll.top, left: scroll.left }; await expect.poll(scrollPosition).toEqual(retainedScroll);
  await info.attach("native-history-selector-paged-prerequisites", { body: JSON.stringify({ runId: before.runId, reservationId: reservation.id, flightLegId, exactLegIds: ids, names, seedOperations, pageSizes: [latest.entries.length, older.entries.length], requestedBefore: latest.nextBefore, terminalNextBeforeAbsent: older.nextBefore === undefined, independentDescendingSequences: all.map(row => row.sequence), selectedPartyCount: 2, nonzeroScroll: scroll, nativeCommandsNotInsertedRows: true }), contentType: "application/json" });
  const events: { barrier: string; event: string; at: number; released: boolean; path?: string; status?: number; activeLegId?: string }[] = [];
  function deferred<T>() { let resolve!: (value: T) => void, reject!: (failure: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); void promise.catch(() => {}); return { promise, resolve, reject }; }
  async function holdHistory(label: string, beforeSequence?: number) {
    const started = deferred<ReturnType<typeof operationalHistorySchema.parse>>(), gate = deferred<void>(), finished = deferred<void>(); let claimed = false, released = false, premature = false, captured: import("@playwright/test").Request | null = null;
    const pattern = (url: URL) => url.pathname === root + "/history" && url.searchParams.get("reservationId") === reservation.id && url.searchParams.get("flightLegId") === flightLegId && (beforeSequence === undefined ? !url.searchParams.has("before") : url.searchParams.get("before") === String(beforeSequence));
    const record = (event: string, status?: number) => events.push({ barrier: label, event, at: Date.now(), released, path: captured ? new URL(captured.url()).pathname + new URL(captured.url()).search : undefined, status });
    const observe = (response: import("@playwright/test").Response) => { if (response.request() === captured) { record("exact-browser-response", response.status()); if (!released) premature = true; } };
    const handler = async (route: import("@playwright/test").Route) => {
      if (claimed || route.request().method() !== "GET") { await route.fallback(); return; } claimed = true; captured = route.request();
      try {
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(200); const body = operationalHistorySchema.parse(JSON.parse(bytes.toString())); expect(body).toMatchObject({ runId: before.runId, reservationId: reservation.id, flightLegId });
        record("native-response-fetched", response.status()); started.resolve(body); await gate.promise; record("delivery-attempt");
        await route.fulfill({ response, body: bytes }); const received = await captured.response(); expect(received).not.toBeNull(); if (!received) throw Error("The same-task History read retired before its declared delivery.");
        expect(await received.finished()).toBeNull(); expect(received.status()).toBe(200); expect(premature).toBe(false); record("delivered", received.status()); finished.resolve();
      } catch (failure) { started.reject(failure); finished.reject(failure); await route.abort("failed").catch(() => {}); }
      finally { await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); record("owner-cleanup"); }
    };
    page.on("response", observe); await page.route(pattern, handler);
    const release = () => { if (!released) { released = true; record("caller-release"); gate.resolve(); } };
    return { started: started.promise, finished: finished.promise, release, selection: (activeLegId: string) => events.push({ barrier: label, event: "history-traveller-changed-before-release", at: Date.now(), released, activeLegId }), close: async () => { release(); if (claimed) await finished.promise.catch(() => {}); await page.unroute(pattern, handler).catch(() => {}); page.off("response", observe); await info.attach("native-history-selector-" + label + "-order", { body: JSON.stringify({ events: events.filter(row => row.barrier === label), premature }), contentType: "application/json" }); } };
  }
  const loadOlder = history.getByRole("button", { name: "Load older", exact: true }), refresh = history.getByRole("button", { name: "Refresh History", exact: true }); await expect(loadOlder).toBeEnabled();
  const pendingOlder = await holdHistory("older", latest.nextBefore);
  try {
    await loadOlder.click(); expect(await pendingOlder.started).toEqual(older); await expect(loadOlder).toBeDisabled();
    await chooseOwned(page, "History traveller", names[1]!); pendingOlder.selection(ids[1]!); await expect(page).toHaveURL(new URL(taskPath, page.url()).href);
    await expect(inspector.getByRole("heading", { name: names[1], exact: true })).toBeVisible(); await expect(inspector).toContainText("20B"); await expect(selector).toContainText(names[1]!);
    await expect(records.getByRole("row")).toHaveCount(101); expect(await operationIds()).toEqual(latest.entries.map(row => row.operationId)); await expect.poll(scrollPosition).toEqual(retainedScroll); await expect(loadOlder).toBeDisabled();
    expect(writes).toEqual([]); pendingOlder.release(); await pendingOlder.finished;
    await expect(records.getByRole("row")).toHaveCount(107); expect(await operationIds()).toEqual(all.map(row => row.operationId)); await expect(loadOlder).toBeDisabled(); await expect(history.getByText("All retained records loaded.", { exact: true })).toBeVisible();
    await expect.poll(scrollPosition).toEqual(retainedScroll); await expect(selector).toContainText(names[1]!); await expect(page.getByText("2 selected for check-in", { exact: true })).toBeVisible(); await expect(page.getByText("Older History could not be read", { exact: true })).toHaveCount(0);
  } finally { await pendingOlder.close(); }
  const pendingLatest = await holdHistory("latest");
  try {
    await refresh.click(); expect(await pendingLatest.started).toEqual(latest); await expect(refresh).toBeDisabled(); await expect(page.getByText("Reading latest History", { exact: true })).toBeVisible();
    await chooseOwned(page, "History traveller", names[0]!); pendingLatest.selection(ids[0]!); await expect(page).toHaveURL(new URL(taskPath, page.url()).href);
    await expect(inspector.getByRole("heading", { name: names[0], exact: true })).toBeVisible(); await expect(inspector).toContainText("20A"); await expect(selector).toContainText(names[0]!);
    await expect(records.getByRole("row")).toHaveCount(107); expect(await operationIds()).toEqual(all.map(row => row.operationId)); await expect.poll(scrollPosition).toEqual(retainedScroll); await expect(refresh).toBeDisabled(); await expect(loadOlder).toBeDisabled();
    expect(writes).toEqual([]); pendingLatest.release(); await pendingLatest.finished;
    await expect(refresh).toBeEnabled(); await expect(page.getByText("Reading latest History", { exact: true })).toHaveCount(0); await expect(page.getByText("History could not be refreshed", { exact: true })).toHaveCount(0);
    await expect(records.getByRole("row")).toHaveCount(107); expect(await operationIds()).toEqual(all.map(row => row.operationId)); await expect(loadOlder).toBeDisabled(); await expect.poll(scrollPosition).toEqual(retainedScroll); await expect(selector).toContainText(names[0]!);
  } finally { await pendingLatest.close(); }
  expect(await readHistory(historyPath)).toEqual(latest); expect(await readHistory(historyPath + "&before=" + latest.nextBefore)).toEqual(older);
  const after = await currentNativeRun(page, fixture.run.runId); expect(after.state).toEqual(before.state); expect(after.clock).toEqual(before.clock); expect(writes).toEqual([]);
  await info.attach("native-history-selector-paged-independent-result", { body: JSON.stringify({ runId: before.runId, reservationId: reservation.id, flightLegId, activeLegIdAfterOlder: ids[1], activeLegIdAfterLatest: ids[0], requestedBefore: latest.nextBefore, terminalNextBeforeAbsent: true, exactOrderedOperationIds: all.map(row => row.operationId), uniqueDescendingSequences: all.map(row => row.sequence), retainedScroll, selectedPartyLegIds: ids, browserCommandPosts: writes, unchangedPublicStateAndClock: true, sameHistoryTaskDuringBothDeliveries: true, events }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-history-selector-pages-and-scroll.png"), fullPage: true });
  await page.getByRole("tab", { name: "Overview", exact: true }).click(); const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  for (const [index, name] of names.entries()) await expect(roster.getByRole("checkbox", { name: "Select " + name, exact: true })).toBeChecked();
  await expect(roster.getByRole("button", { name: names[0], exact: true })).toHaveAttribute("id", "passenger-traveller-" + ids[0]); await expect(roster.getByRole("button", { name: names[0], exact: true })).toHaveAttribute("aria-pressed", "true");
  page.off("request", noteWrite);
});
