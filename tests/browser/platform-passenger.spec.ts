import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { commandEnvelopeSchema, originalRunResultSchema, productModuleAdmissionSchema, receiptSchema } from "@airline/contracts";
import { chooseOwned, nativeHomeFixture, nativeOperating, openHomeRun, currentNativeRun } from "./support/product-home.js";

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
  await page.reload();
  await expect(mayaChoice).not.toBeChecked(); await expect(noahChoice).toBeChecked();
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
