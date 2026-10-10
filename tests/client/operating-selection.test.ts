import test from "node:test";
import assert from "node:assert/strict";
import { operatingSearchSchema, snapshotSchema, type Flight, type Snapshot } from "@airline/contracts";
import { createOperationalTransport, OperationalContext, StaleContextError, type ClientContext } from "@airline/operational-client";
import { OperatingSelection } from "../../apps/platform-ui/src/runtime/selection";
import { OperatingRuntime, OriginalOperations } from "../../apps/platform-ui/src/runtime/index.js";
import { nativeDeskFixture } from "../support/product-desk-fixture.js";
import { testOrigin } from "../api/helpers.js";

function datedFlight(id = "flight-boston", station = "BOS", date = "2026-11-12"): Flight {
  return {
    id, flightNumber: "LAB204", displayFlight: "LAB204", originDate: date,
    departureLocalDate: date, departureStation: station, arrivalStation: "LAX",
    scheduledDeparture: `${date}T14:00:00Z`, estimatedDeparture: `${date}T14:00:00Z`,
    scheduledArrival: `${date}T20:00:00Z`, estimatedArrival: `${date}T20:00:00Z`,
    gate: "B4", layoutId: "layout-one", aircraftId: "aircraft-one", mode: "preparation", revision: 1,
    readiness: { crewReady: false, gatePrepared: false, readerAcknowledged: false, aircraftAcknowledged: false },
  };
}

function frame(flights: Flight[] = [datedFlight()], runId = "run-selection-one"): Snapshot {
  return {
    schemaVersion: 1, runId, cursor: { runId, sequence: 0 },
    clock: { state: "paused", speed: 1, simulationTime: "2026-11-12T12:00:00Z" },
    run: { id: runId, preset: "empty-lab", kind: "staff", status: "active" },
    state: {
      runId, seed: 12, versions: { fixtureId: "selection-fixture", policyId: "selection-policy", generatorVersion: "v1", programId: "empty" },
      stations: [{ code: "BOS", name: "Boston", timeZone: "America/New_York" }, { code: "LAX", name: "Los Angeles", timeZone: "America/Los_Angeles" }],
      layouts: [], flights, reservations: [], passengers: [], segments: [], coupons: [], passengerLegs: [],
      boardingDocuments: [], bags: [], devices: [], seats: [], printJobs: [], readiness: [], workstations: [], audit: [],
    },
  };
}

function partyFrame(): Snapshot {
  const snapshot = frame([datedFlight(), datedFlight("flight-other", "LAX", "2026-12-09")]);
  snapshot.state.reservations = [
    { id: "reservation-main", locator: "LAB100", passengerIds: ["passenger-maya", "passenger-jon"], synthetic: true, revision: 1 },
    { id: "reservation-other", locator: "LAB101", passengerIds: ["passenger-zoe"], synthetic: true, revision: 1 },
  ];
  snapshot.state.passengers = [
    { id: "passenger-maya", reservationId: "reservation-main", givenName: "Maya", familyName: "Rios", type: "adult", synthetic: true, ssrs: [] },
    { id: "passenger-jon", reservationId: "reservation-main", givenName: "Jon", familyName: "Rios", type: "adult", synthetic: true, ssrs: [] },
    { id: "passenger-zoe", reservationId: "reservation-other", givenName: "Zoe", familyName: "Park", type: "adult", synthetic: true, ssrs: [] },
  ];
  snapshot.state.passengerLegs = [
    { id: "leg-maya", passengerId: "passenger-maya", segmentId: "segment-maya", couponId: "coupon-maya", flightLegId: "flight-boston", seat: null, accepted: false, boarded: false, hold: null, boardingDocumentId: null, revision: 1 },
    { id: "leg-jon", passengerId: "passenger-jon", segmentId: "segment-jon", couponId: "coupon-jon", flightLegId: "flight-boston", seat: null, accepted: false, boarded: false, hold: null, boardingDocumentId: null, revision: 1 },
    { id: "leg-zoe", passengerId: "passenger-zoe", segmentId: "segment-zoe", couponId: "coupon-zoe", flightLegId: "flight-other", seat: null, accepted: false, boarded: false, hold: null, boardingDocumentId: null, revision: 1 },
  ];
  return snapshot;
}

test("the first dated flight establishes a fresh Home scope without a hardcoded station or date", () => {
  const selection = new OperatingSelection();
  assert.deepEqual(selection.snapshot().draft, { q: "", station: "", date: "", kind: "all" });
  selection.reconcile(frame());
  assert.deepEqual(selection.snapshot().draft, { q: "", station: "BOS", date: "2026-11-12", kind: "all" });
  assert.equal(selection.snapshot().flightId, "flight-boston");
});

test("an empty run adopts the actual first flight when it arrives in the same context", () => {
  const selection = new OperatingSelection();
  selection.reconcile(frame([]));
  selection.reconcile(frame([datedFlight("flight-los-angeles", "LAX", "2026-12-09")]));
  assert.deepEqual(selection.snapshot().draft, { q: "", station: "LAX", date: "2026-12-09", kind: "all" });
  assert.equal(selection.snapshot().flightId, "flight-los-angeles");
});

test("first-flight delivery preserves a newer Home query, station, date and retrieval type", () => {
  const selection = new OperatingSelection();
  selection.reconcile(frame([]));
  selection.updateDraft({ q: "Rios", station: "BOS", date: "2026-12-10", kind: "pnr" });
  selection.reconcile(frame([datedFlight("flight-los-angeles", "LAX", "2026-12-09")]));
  assert.deepEqual(selection.snapshot().draft, { q: "Rios", station: "BOS", date: "2026-12-10", kind: "pnr" });
  assert.equal(selection.snapshot().draftRevision, 1);
});

test("clear search removes only the query while retaining station, date and retrieval type", () => {
  const selection = new OperatingSelection();
  selection.reconcile(frame());
  selection.updateDraft({ q: "LAB204", station: "LAX", date: "2026-12-09", kind: "flight" });
  selection.clearSearch();
  assert.deepEqual(selection.snapshot().draft, { q: "", station: "LAX", date: "2026-12-09", kind: "flight" });
  assert.equal(selection.snapshot().draftRevision, 2);
});

test("opening an exact PNR selects its actual party and remembers its durable reservation identity", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  assert.equal(selection.snapshot().reservationId, "reservation-main");
  assert.equal(selection.snapshot().flightId, "flight-boston");
  assert.deepEqual(selection.snapshot().selectedLegIds, ["leg-maya", "leg-jon"]);
  assert.equal(selection.snapshot().activeLegId, "leg-maya");
  assert.deepEqual(selection.snapshot().recent, ["reservation-main"]);
  assert.equal(selection.snapshot().task, "lobby");
});

test("returning to the same PNR after refresh preserves the newer party, active traveller and task scroll", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  selection.setParty(["leg-jon"], "leg-jon");
  selection.rememberScroll("lobby:reservation-main:Seats", { top: 421, left: 83 });
  selection.setTask("home");
  const refreshed = structuredClone(snapshot);
  refreshed.cursor.sequence = 3;
  refreshed.state.passengerLegs[0]!.revision = 2;
  selection.reconcile(refreshed);
  selection.selectReservation(refreshed, "reservation-main");
  assert.deepEqual(selection.snapshot().selectedLegIds, ["leg-jon"]);
  assert.equal(selection.snapshot().activeLegId, "leg-jon");
  assert.deepEqual(selection.snapshot().scroll["lobby:reservation-main:Seats"], { top: 421, left: 83 });
  assert.deepEqual(selection.snapshot().recent, ["reservation-main"]);
});

test("a deliberate different flight clears the unrelated PNR and party without losing recent reservations", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  selection.selectFlight(snapshot, "flight-other", "gate");
  assert.equal(selection.snapshot().flightId, "flight-other");
  assert.equal(selection.snapshot().reservationId, "");
  assert.deepEqual(selection.snapshot().selectedLegIds, []);
  assert.equal(selection.snapshot().activeLegId, "");
  assert.equal(selection.snapshot().task, "gate");
  assert.deepEqual(selection.snapshot().recent, ["reservation-main"]);
});

test("Lobby and Gate retain their own traveller and group intent across Home and same-flight returns", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  selection.setParty(["leg-jon"], "leg-jon");
  selection.selectFlight(snapshot, "flight-boston", "gate");
  selection.setParty(["leg-maya"], "leg-maya");
  selection.setTask("home");
  selection.setTask("lobby");
  assert.deepEqual(selection.snapshot().selectedLegIds, ["leg-jon"]);
  assert.equal(selection.snapshot().activeLegId, "leg-jon");
  selection.setTask("gate");
  assert.deepEqual(selection.snapshot().selectedLegIds, ["leg-maya"]);
  assert.equal(selection.snapshot().activeLegId, "leg-maya");
});

test("an unavailable exact flight retains its identity without adopting another flight from refresh", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectFlight(snapshot, "flight-other", "gate");
  const changed = structuredClone(snapshot);
  changed.state.flights = [datedFlight()];
  selection.reconcile(changed);
  selection.selectFlight(changed, "flight-other", "gate");
  assert.equal(selection.snapshot().flightId, "flight-other");
  assert.equal(selection.snapshot().task, "gate");
  assert.match(selection.snapshot().error!, /exact dated flight is unavailable/);
});

test("run replacement disposes private queries, task intent, recent reservations and scroll", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  selection.setParty(["leg-jon"], "leg-jon");
  selection.updateDraft({ q: "Rios", kind: "pnr" });
  selection.rememberScroll("lobby:reservation-main:Seats", { top: 421, left: 83 });
  selection.reconcile(frame([datedFlight("new-flight", "LAX", "2026-12-09")], "run-selection-two"));
  assert.deepEqual(selection.snapshot().draft, { q: "", station: "LAX", date: "2026-12-09", kind: "all" });
  assert.equal(selection.snapshot().flightId, "new-flight");
  assert.equal(selection.snapshot().reservationId, "");
  assert.deepEqual(selection.snapshot().recent, []);
  assert.deepEqual(selection.snapshot().scroll, {});
  selection.setTask("lobby");
  assert.deepEqual(selection.snapshot().selectedLegIds, []);
  assert.equal(selection.snapshot().activeLegId, "");
});

test("recent PNRs keep five exact reservation IDs and move a reopened PNR to the front", () => {
  const selection = new OperatingSelection(), snapshot = frame();
  snapshot.state.reservations = ["pnr-one", "pnr-two", "pnr-three", "pnr-four", "pnr-five", "pnr-six"].map((id, index) => ({ id, locator: `LAB20${index}`, passengerIds: [], synthetic: true, revision: 1 }));
  selection.reconcile(snapshot);
  for (const id of ["pnr-one", "pnr-two", "pnr-three", "pnr-four", "pnr-five", "pnr-six"]) selection.selectReservation(snapshot, id);
  assert.deepEqual(selection.snapshot().recent, ["pnr-six", "pnr-five", "pnr-four", "pnr-three", "pnr-two"]);
  selection.selectReservation(snapshot, "pnr-four");
  assert.deepEqual(selection.snapshot().recent, ["pnr-four", "pnr-six", "pnr-five", "pnr-three", "pnr-two"]);
});

test("flight-level Lobby entry opens the reservation picker even after the same flight had a selected PNR", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  selection.setParty(["leg-jon"], "leg-jon");
  selection.selectFlight(snapshot, "flight-boston", "lobby");
  assert.equal(selection.snapshot().flightId, "flight-boston");
  assert.equal(selection.snapshot().reservationId, "");
  assert.deepEqual(selection.snapshot().selectedLegIds, []);
  assert.equal(selection.snapshot().activeLegId, "");
  assert.deepEqual(selection.snapshot().recent, ["reservation-main"]);
  selection.selectReservation(snapshot, "reservation-main");
  assert.deepEqual(selection.snapshot().selectedLegIds, ["leg-jon"]);
  assert.equal(selection.snapshot().activeLegId, "leg-jon");
});

test("definite operating context retirement withdraws private selection and forgets task intent before explicit readmission", () => {
  const selection = new OperatingSelection(), snapshot = partyFrame();
  selection.reconcile(snapshot);
  selection.selectReservation(snapshot, "reservation-main");
  selection.setParty(["leg-jon"], "leg-jon");
  selection.setTask("gate");
  selection.setParty(["leg-maya"], "leg-maya");
  selection.updateDraft({ q: "Rios", kind: "pnr" });
  selection.rememberScroll("lobby:reservation-main:Seats", { top: 421, left: 83 });
  selection.clearContext();
  assert.deepEqual(selection.snapshot(), { draft: { q: "", station: "", date: "", kind: "all" }, applied: null, results: null, searching: false, error: null, draftRevision: 0, flightId: "", reservationId: "", selectedLegIds: [], activeLegId: "", recent: [], task: "home", scroll: {} });
  selection.reconcile(snapshot);
  assert.deepEqual(selection.snapshot().draft, { q: "", station: "BOS", date: "2026-11-12", kind: "all" });
  selection.selectReservation(snapshot, "reservation-main");
  assert.deepEqual(selection.snapshot().selectedLegIds, ["leg-maya", "leg-jon"]);
  assert.equal(selection.snapshot().activeLegId, "leg-maya");
  selection.setTask("gate");
  assert.deepEqual(selection.snapshot().selectedLegIds, []);
  assert.equal(selection.snapshot().activeLegId, "");
  selection.setParty(["leg-maya"], "leg-maya");
  assert.equal(selection.snapshot().activeLegId, "leg-maya");
  assert.deepEqual(selection.snapshot().scroll, {});
});

test("returned real named search bytes cannot replace a newer Home query or relabel its results", async t => {
  const { client, headers, actorId, workspaceId, tenantId } = await nativeDeskFixture(t);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const snapshot = snapshotSchema.parse(created.body);
  const scope: ClientContext = { realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId, workspaceId, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: 1, moduleId: null };
  const returned = Promise.withResolvers<{ status: number; query: Record<string, string>; locators: string[] }>(), release = Promise.withResolvers<void>();
  t.after(() => { release.resolve(); });
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: async (input, init) => {
    const requestHeaders = new Headers(init?.headers);
    requestHeaders.set("Cookie", client.cookie); requestHeaders.set("Origin", testOrigin);
    const response = await fetch(input, { ...init, headers: requestHeaders });
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith(`/runs/${snapshot.runId}/search`)) {
      const bytes = await response.text(), result = operatingSearchSchema.parse(JSON.parse(bytes));
      returned.resolve({ status: response.status, query: Object.fromEntries(url.searchParams), locators: result.reservations.map(row => row.locator) });
      await release.promise;
      return new Response(bytes, { status: response.status, headers: response.headers });
    }
    return response;
  } });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const current = new OperationalContext(scope);
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => current.capture(), storage });
  const runtime = new OperatingRuntime({ scope, transport, originals, storage });
  runtime.pauseSubscription(true); t.after(() => { runtime.dispose(); current.close(); });
  await runtime.attach(snapshot.runId);
  assert.equal(runtime.snapshot().phase, "ready");
  runtime.selection.updateDraft({ q: "LAB100", kind: "pnr" });
  const pending = runtime.selection.search(runtime);
  assert.equal(runtime.selection.snapshot().searching, true);
  const observed = await returned.promise;
  assert.deepEqual(observed, { status: 200, query: { q: "LAB100", station: "JFK", date: "2026-10-04", type: "pnr" }, locators: ["LAB100"] });
  runtime.selection.updateDraft({ q: "Park" });
  release.resolve(); await pending;
  assert.equal(runtime.selection.snapshot().draft.q, "Park");
  assert.equal(runtime.selection.snapshot().applied, null);
  assert.equal(runtime.selection.snapshot().results, null);
  assert.equal(runtime.selection.snapshot().searching, false);
  assert.equal(originals.snapshot().length, 0);
  const after = snapshotSchema.parse((await client.request(`/api/v1/app/operations/runs/${snapshot.runId}/snapshot`)).body);
  assert.deepEqual(after.state.audit, snapshot.state.audit);
  assert.deepEqual(after.state.passengerLegs, snapshot.state.passengerLegs);
});

test("retiring a Home search resource preserves current intent and its late finally cannot clear a newer identical query", async t => {
  const { client, headers, actorId, workspaceId, tenantId } = await nativeDeskFixture(t);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const snapshot = snapshotSchema.parse(created.body);
  const scope: ClientContext = { realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId, workspaceId, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: 1, moduleId: null };
  const returned = [Promise.withResolvers<{ status: number; locators: string[] }>(), Promise.withResolvers<{ status: number; locators: string[] }>()];
  const release = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let searchIndex = 0;
  t.after(() => { for (const held of release) held.resolve(); });
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: async (input, init) => {
    const requestHeaders = new Headers(init?.headers);
    requestHeaders.set("Cookie", client.cookie); requestHeaders.set("Origin", testOrigin);
    const response = await fetch(input, { ...init, headers: requestHeaders });
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith(`/runs/${snapshot.runId}/search`)) {
      const index = searchIndex++, bytes = await response.text();
      assert.ok(index < returned.length, "Only the original and newer actual search may dispatch.");
      const result = operatingSearchSchema.parse(JSON.parse(bytes));
      returned[index]!.resolve({ status: response.status, locators: result.reservations.map(row => row.locator) });
      await release[index]!.promise;
      return new Response(bytes, { status: response.status, headers: response.headers });
    }
    return response;
  } });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const current = new OperationalContext(scope);
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => current.capture(), storage });
  const runtime = new OperatingRuntime({ scope, transport, originals, storage });
  runtime.pauseSubscription(true); t.after(() => { runtime.dispose(); current.close(); });
  await runtime.attach(snapshot.runId);
  assert.equal(runtime.snapshot().phase, "ready");
  const reservation = snapshot.state.reservations.find(candidate => candidate.locator === "LAB100")!;
  runtime.selection.selectReservation(snapshot, reservation.id);
  runtime.selection.setTask("home");
  runtime.selection.rememberScroll("home", { top: 421, left: 83 });
  runtime.selection.updateDraft({ q: "LAB100", kind: "pnr" });
  const before = runtime.selection.snapshot();
  const original = runtime.selection.search(runtime);
  assert.deepEqual(await returned[0]!.promise, { status: 200, locators: ["LAB100"] });
  assert.equal(runtime.selection.snapshot().searching, true);
  runtime.retireResources("home");
  assert.equal(runtime.selection.snapshot().searching, false, "Retirement ends only the retired attempt's pending state.");
  assert.deepEqual(runtime.selection.snapshot().draft, before.draft);
  assert.deepEqual(runtime.selection.snapshot().recent, before.recent);
  assert.deepEqual(runtime.selection.snapshot().selectedLegIds, before.selectedLegIds);
  assert.deepEqual(runtime.selection.snapshot().scroll, before.scroll);
  const newer = runtime.selection.search(runtime);
  assert.deepEqual(await returned[1]!.promise, { status: 200, locators: ["LAB100"] });
  assert.equal(runtime.selection.snapshot().searching, true);
  release[0]!.resolve(); await original;
  assert.equal(runtime.selection.snapshot().searching, true, "The retired finally cannot end the newer identical query.");
  assert.equal(runtime.selection.snapshot().results, null);
  release[1]!.resolve(); await newer;
  assert.equal(runtime.selection.snapshot().searching, false);
  assert.deepEqual(runtime.selection.snapshot().applied, before.draft);
  assert.deepEqual(runtime.selection.snapshot().results?.reservations.map(row => row.locator), ["LAB100"]);
  assert.equal(searchIndex, 2);
  assert.equal(originals.snapshot().length, 0);
  const after = snapshotSchema.parse((await client.request(`/api/v1/app/operations/runs/${snapshot.runId}/snapshot`)).body);
  assert.deepEqual(after.state.audit, snapshot.state.audit);
  assert.deepEqual(after.state.passengerLegs, snapshot.state.passengerLegs);
  assert.deepEqual(after.state.seats, snapshot.state.seats);
});

test("a newer same-run attachment retires an older real registration reply before projection or stream admission", async t => {
  const { client, headers, actorId, workspaceId, tenantId } = await nativeDeskFixture(t);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const snapshot = snapshotSchema.parse(created.body);
  const scope: ClientContext = { realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId, workspaceId, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: 1, moduleId: null };
  const registrationReturned = Promise.withResolvers<number>(), newerContextReturned = Promise.withResolvers<number>();
  const releaseRegistration = Promise.withResolvers<void>(), releaseContext = Promise.withResolvers<void>();
  let contextReads = 0, registrations = 0, streams = 0;
  // Observe native subscription construction; all admission and registration bytes come from the real service.
  const previousEventSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    onopen = null; onerror = null;
    constructor() { streams++; }
    addEventListener() {}
    close() {}
  } });
  t.after(() => {
    releaseRegistration.resolve(); releaseContext.resolve();
    if (previousEventSource) Object.defineProperty(globalThis, "EventSource", previousEventSource);
    else Reflect.deleteProperty(globalThis, "EventSource");
  });
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: async (input, init) => {
    const requestHeaders = new Headers(init?.headers);
    requestHeaders.set("Cookie", client.cookie); requestHeaders.set("Origin", testOrigin);
    const response = await fetch(input, { ...init, headers: requestHeaders });
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.endsWith(`/runs/${snapshot.runId}/context`) && ++contextReads === 2) {
      const bytes = await response.text(); newerContextReturned.resolve(response.status);
      await releaseContext.promise;
      return new Response(bytes, { status: response.status, headers: response.headers });
    }
    if (url.pathname.endsWith(`/runs/${snapshot.runId}/workstations`) && init?.method === "POST" && ++registrations === 1) {
      const bytes = await response.text(); registrationReturned.resolve(response.status);
      await releaseRegistration.promise;
      return new Response(bytes, { status: response.status, headers: response.headers });
    }
    return response;
  } });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const current = new OperationalContext(scope);
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => current.capture(), storage });
  const runtime = new OperatingRuntime({ scope, transport, originals, storage });
  t.after(() => { runtime.dispose(); current.close(); });
  const older = runtime.attach(snapshot.runId);
  const olderOutcome = older.then(() => null, error => error);
  assert.equal(await registrationReturned.promise, 201);
  const newer = runtime.attach(snapshot.runId);
  const newerOutcome = newer.then(() => null, error => error);
  assert.equal(await newerContextReturned.promise, 200);
  assert.equal(runtime.snapshot().phase, "loading");
  releaseRegistration.resolve();
  assert.ok(await olderOutcome instanceof StaleContextError);
  assert.equal(runtime.snapshot().phase, "loading");
  assert.equal(runtime.snapshot().view, null);
  assert.equal(runtime.snapshot().workstation, null);
  assert.equal([...values.keys()].filter(key => key.startsWith("airline-runtime-workstation-v1:")).length, 0);
  assert.equal(streams, 0, "An older registration cannot open a stream during newer admission.");
  releaseContext.resolve(); assert.equal(await newerOutcome, null);
  assert.equal(runtime.snapshot().phase, "ready");
  assert.equal(runtime.snapshot().view?.snapshot.runId, snapshot.runId);
  assert.ok(runtime.snapshot().workstation);
  assert.equal(streams, 1, "Only the admitted attachment owns the initial stream.");
  assert.equal(contextReads, 2);
  assert.equal(registrations, 2);
  assert.equal(originals.snapshot().length, 0);
});
