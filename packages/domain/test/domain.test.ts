import { BoardingPassDecoder } from "boarding-pass-kit";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  createInitialState,
  encodeNativeBoardingDocument,
  transition,
  prepareStoredTransition,
  flightCounts,
  windows,
  chooseBackgroundSeat,
  createFlightPreview,
  commitFlightPreview,
  localTimeToInstant,
  assertInvariants,
  type TransitionContext,
} from "../src/index.ts";
import {
  commandEnvelopeSchema,
  snapshotSchema,
  journalEventSchema,
  type Fixture,
  type OperationalState,
  type CommandEnvelope,
  type PassengerLeg,
} from "@airline/contracts";
const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/specifications/fixtures/domestic-departure-v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as Fixture;
const leg = "leg-102-20261004";
const maya = "pax-001-leg-102";
const noah = "pax-002-leg-102";
const lina = "pax-003-leg-102";
function setup(preset: "normal" | "core-recovery" | "empty-lab" = "normal") {
  const s = createInitialState(fixture, { runId: "run-test", preset });
  s.workstations.push(
    {
      id: "lobby",
      mode: "lobby",
      station: "JFK",
      deviceIds: ["lobby-pass-1", "lobby-tag-1"],
    },
    { id: "gate", mode: "gate", station: "JFK", deviceIds: ["gate-reader-1"] },
    { id: "gate2", mode: "gate", station: "JFK", deviceIds: ["reader2"] },
  );
  for (const d of s.devices)
    d.workstationId = d.type === "reader" ? "gate" : "lobby";
  s.devices.push({
    id: "reader2",
    type: "reader",
    state: "online",
    workstationId: "gate2",
    ...(preset === "empty-lab" ? {} : { flightLegId: leg, gate: "B12" }),
    bindingRevision: 1,
  });
  return s;
}
function context(
  s: OperationalState,
  overrides: Partial<TransitionContext> = {},
): TransitionContext {
  return {
    runId: s.runId,
    actorId: "employee-1",
    role: "facilitator",
    actorKind: "employee",
    workstationId: "lobby",
    simulationTime: "2026-10-04T17:15:00Z",
    wallTime: "2026-10-04T16:00:00Z",
    ...overrides,
  };
}
function apply(
  s: OperationalState,
  command: CommandEnvelope["command"],
  payload: unknown,
  expected: unknown,
  ctx: Partial<TransitionContext> = {},
) {
  const input = {
    operationId: randomUUID(), workstationId: ctx.workstationId ?? "lobby",
    command, payload, expected,
  };
  const suppliedContext = context(s, ctx), raw = JSON.stringify(s);
  const jsonInitial: OperationalState = JSON.parse(raw);
  let reference;
  try { reference = transition(jsonInitial, input, suppliedContext); }
  catch (error) {
    assert.throws(() => prepareStoredTransition(raw).evaluate(input, suppliedContext), other =>
      error instanceof Error && other instanceof Error && other.constructor === error.constructor && other.message === error.message);
    throw error;
  }
  const stored = prepareStoredTransition(raw).evaluate(input, suppliedContext);
  assert.deepEqual(stored, reference, `Stored/public JSON-origin parity for ${command}`);
  return transition(s, input, suppliedContext);
}
function success(
  s: OperationalState,
  command: CommandEnvelope["command"],
  payload: unknown,
  expected: unknown,
  ctx: Partial<TransitionContext> = {},
) {
  const r = apply(s, command, payload, expected, ctx);
  assert.equal(r.outcome.code, "OK", JSON.stringify(r.outcome));
  return r.state;
}
const get = (s: OperationalState, id: string) =>
  s.passengerLegs.find((p) => p.id === id)!;
function seat(s: OperationalState, id: string, label: string) {
  return success(
    s,
    "assignSeat",
    { passengerLegId: id, seat: label },
    {
      passengerLegRevision: get(s, id).revision,
      targetSeatRevision: s.seats.find(
        (x) => x.flightLegId === get(s, id).flightLegId && x.label === label,
      )!.revision,
    },
  );
}
function checkin(s: OperationalState, id: string, time?: string) {
  return success(
    s,
    "checkIn",
    { passengerLegId: id },
    { passengerLegRevision: get(s, id).revision },
    time ? { simulationTime: time } : {},
  );
}
function ready(s: OperationalState, ws = "gate", reader = "gate-reader-1") {
  for (const task of [
    "gatePrepared",
    "aircraftAcknowledged",
    "readerAcknowledged",
  ])
    s = success(
      s,
      "acknowledgeReadiness",
      { flightLegId: leg, readerId: reader, task },
      {
        flightRevision: s.flights[0]!.revision,
        readerBindingRevision: s.devices.find((d) => d.id === reader)!
          .bindingRevision,
      },
      { workstationId: ws },
    );
  return s;
}
function board(
  s: OperationalState,
  p: PassengerLeg,
  time = "2026-10-04T17:30:00Z",
  token?: string,
) {
  const d = s.boardingDocuments.find((d) => d.id === p.boardingDocumentId)!;
  return apply(
    s,
    "boardPassenger",
    { flightLegId: leg, readerId: "gate-reader-1", token: token ?? d.token },
    {
      passengerLegRevision: p.revision,
      documentRevision: d.revision,
      readerBindingRevision: s.devices.find((d) => d.id === "gate-reader-1")!
        .bindingRevision,
    },
    { workstationId: "gate", simulationTime: time },
  );
}
function start(s: OperationalState, time = "2026-10-04T17:30:00Z") {
  return success(
    s,
    "startBoarding",
    { flightLegId: leg, readerId: "gate-reader-1" },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: time },
  );
}

test("fixture creates run-scoped tokens, immutable source and revisioned free seats", () => {
  const before = JSON.stringify(fixture);
  const s = setup();
  assert.deepEqual(flightCounts(s, leg), {
    booked: 96,
    seatsAssigned: 80,
    accepted: 56,
    boarded: 0,
    bagsAccepted: 48,
    bagsLoaded: 0,
  });
  assert.equal(s.seats.length, 360);
  assert.equal(
    s.seats.find((s) => s.flightLegId === leg && s.label === "20A")!.revision,
    1,
  );
  assert.ok(
    s.boardingDocuments.every((d) => d.token.startsWith("SIM:run-test:")),
  );
  assert.equal(JSON.stringify(fixture), before);
  assert.equal(setup("empty-lab").flights.length, 0);
});
test("runtime command rejects extra payload, extra envelope, malformed ID and irrelevant preconditions", () => {
  const base = {
    operationId: randomUUID(),
    command: "checkIn",
    workstationId: "lobby",
    expected: { passengerLegRevision: 1 },
    payload: { passengerLegId: maya },
  };
  assert.ok(commandEnvelopeSchema.safeParse(base).success);
  for (const input of [
    { ...base, actorId: "attacker" },
    { ...base, operationId: "not-a-uuid" },
    { ...base, payload: { ...base.payload, override: true } },
    { ...base, expected: { ...base.expected, flightRevision: 1 } },
  ])
    assert.equal(commandEnvelopeSchema.safeParse(input).success, false);
});
test("seat race observes occupant and retained free-seat history; boarded seats stay held", () => {
  let s = setup();
  s = seat(s, maya, "20A");
  const loser = apply(
    s,
    "assignSeat",
    { passengerLegId: noah, seat: "20A" },
    { passengerLegRevision: 1, targetSeatRevision: 1 },
  );
  assert.equal(loser.outcome.code, "STALE_CONTEXT");
  assert.equal(loser.outcome.context!.seats![0]!.passengerLegId, maya);
  s = seat(s, maya, "20B");
  assert.equal(
    s.seats.find((s) => s.flightLegId === leg && s.label === "20A")!.revision,
    3,
  );
  s = seat(s, noah, "20A");
  s = checkin(s, maya);
  s = start(ready(s));
  const r = board(s, get(s, maya));
  assert.equal(r.outcome.code, "OK");
  assert.equal(
    apply(
      r.state,
      "assignSeat",
      { passengerLegId: maya, seat: "20C" },
      {
        passengerLegRevision: get(r.state, maya).revision,
        targetSeatRevision: 1,
      },
    ).outcome.code,
    "ALREADY_BOARDED",
  );
  assert.equal(
    r.state.seats.find((x) => x.flightLegId === leg && x.label === "20B")!
      .passengerLegId,
    maya,
  );
});
test("check-in window includes T240 and excludes T30; cabin and hold stay independent", () => {
  let s = seat(setup(), maya, "20A");
  assert.equal(
    apply(
      s,
      "checkIn",
      { passengerLegId: maya },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: "2026-10-04T13:59:59Z" },
    ).outcome.code,
    "CHECK_IN_WINDOW_CLOSED",
  );
  assert.equal(
    apply(
      s,
      "checkIn",
      { passengerLegId: maya },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: "2026-10-04T14:00:00Z" },
    ).outcome.code,
    "OK",
  );
  assert.equal(
    apply(
      s,
      "checkIn",
      { passengerLegId: maya },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: "2026-10-04T17:30:00Z" },
    ).outcome.code,
    "CHECK_IN_WINDOW_CLOSED",
  );
  assert.equal(
    apply(
      s,
      "assignSeat",
      { passengerLegId: noah, seat: "3F" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
    ).outcome.code,
    "CABIN_MISMATCH",
  );
  assert.equal(
    apply(s, "checkIn", { passengerLegId: lina }, { passengerLegRevision: 1 })
      .outcome.code,
    "ELIGIBILITY_HOLD",
  );
  s = checkin(s, "pax-004-leg-102");
  s = success(
    s,
    "resolveHold",
    { passengerLegId: lina, reason: "Reviewed synthetic eligibility record." },
    { passengerLegRevision: 1 },
  );
  assert.equal(s.audit.at(-1)!.priorHold!.code, "REVIEW_REQUIRED");
  s = checkin(s, lina);
  assert.equal(get(s, lina).accepted, true);
});
test("accepted seat change revises same document; old token cannot board; wrong-flight and duplicate scans do not mutate", () => {
  let s = checkin(seat(setup(), maya, "20A"), maya);
  const old = s.boardingDocuments.find(
    (d) => d.id === get(s, maya).boardingDocumentId,
  )!;
  const oldToken = old.token;
  s = seat(s, maya, "20B");
  const doc = s.boardingDocuments.find((d) => d.id === old.id)!;
  assert.equal(doc.revision, 2);
  assert.equal(doc.outputState, "issued");
  s = start(ready(s));
  assert.equal(
    board(s, get(s, maya), "2026-10-04T17:30:00Z", oldToken).outcome.code,
    "DOCUMENT_OUTDATED",
  );
  const wrong = s.boardingDocuments.find(
    (d) => get(s, d.passengerLegId).flightLegId === "leg-204-20261004",
  )!;
  assert.equal(
    board(s, get(s, maya), "2026-10-04T17:30:00Z", wrong.token).outcome.code,
    "WRONG_FLIGHT",
  );
  const r = board(s, get(s, maya));
  assert.equal(r.outcome.code, "OK");
  assert.equal(
    r.state.boardingDocuments.find((d) => d.id === doc.id)!.outputState,
    "issued",
    "Presenting the revised current credential can board without a print job",
  );
  assert.equal(
    board(r.state, get(r.state, maya)).outcome.code,
    "ALREADY_BOARDED",
  );
  assert.equal(flightCounts(r.state, leg).boarded, 1);
});
test("bags enforce acceptance, one bag, 23kg and cutoff while print failure retains identities", () => {
  let s = seat(setup("core-recovery"), maya, "20A");
  assert.equal(
    apply(
      s,
      "acceptBag",
      { passengerLegId: maya, weightKg: 23, deviceId: "lobby-tag-1" },
      { passengerLegRevision: get(s, maya).revision },
    ).outcome.code,
    "PASSENGER_NOT_ACCEPTED",
  );
  s = checkin(s, maya);
  assert.equal(
    apply(
      s,
      "acceptBag",
      { passengerLegId: maya, weightKg: 23.01, deviceId: "lobby-tag-1" },
      { passengerLegRevision: get(s, maya).revision },
    ).outcome.code,
    "BAG_OVERWEIGHT",
  );
  assert.equal(
    apply(
      s,
      "acceptBag",
      { passengerLegId: maya, weightKg: 23, deviceId: "lobby-tag-1" },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: "2026-10-04T17:30:00Z" },
    ).outcome.code,
    "BAG_WINDOW_CLOSED",
  );
  let r = apply(
    s,
    "acceptBag",
    { passengerLegId: maya, weightKg: 23, deviceId: "lobby-tag-1" },
    { passengerLegRevision: get(s, maya).revision },
  );
  assert.equal(r.outcome.code, "OK");
  s = r.state;
  assert.equal(r.workIntents[0]!.timeBasis, "wall");
  assert.equal(
    apply(
      s,
      "acceptBag",
      { passengerLegId: maya, weightKg: 18, deviceId: "lobby-tag-1" },
      { passengerLegRevision: get(s, maya).revision },
    ).outcome.code,
    "BAG_LIMIT_REACHED",
  );
  const d = s.boardingDocuments.find(
    (d) => d.id === get(s, maya).boardingDocumentId,
  )!;
  s = success(
    s,
    "printDocument",
    { documentId: d.id, documentKind: "pass", deviceId: "lobby-pass-1" },
    { documentRevision: d.revision },
  );
  const j = s.printJobs.at(-1)!;
  assert.equal(j.failurePlanned, true);
  s = success(
    s,
    "completePrintJob",
    { printJobId: j.id, success: false, reason: "Injected failure" },
    { printJobRevision: 1 },
    { actorKind: "device", wallTime: "2026-10-04T16:00:00.500Z" },
  );
  assert.equal(get(s, maya).accepted, true);
  assert.equal(
    s.boardingDocuments.find((x) => x.id === d.id)!.outputState,
    "failed",
  );
  s = success(
    s,
    "reprintDocument",
    { documentId: d.id, documentKind: "pass", deviceId: "lobby-pass-1" },
    { documentRevision: d.revision },
  );
  const retry = s.printJobs.at(-1)!;
  assert.equal(retry.failurePlanned, false);
  s = success(
    s,
    "completePrintJob",
    { printJobId: retry.id, success: true },
    { printJobRevision: 1 },
    { actorKind: "device" },
  );
  assert.equal(s.boardingDocuments.find((x) => x.id === d.id)!.revision, 1);
  assert.equal(
    apply(
      s,
      "completePrintJob",
      { printJobId: retry.id, success: true },
      { printJobRevision: 2 },
      { actorKind: "device" },
    ).outcome.code,
    "PRINT_JOB_COMPLETED",
  );
});
test("reader acknowledgement is per workstation; policy closes at T5 while pause remains permitted", () => {
  let s = ready(setup());
  assert.equal(
    apply(
      s,
      "startBoarding",
      { flightLegId: leg, readerId: "reader2" },
      { flightRevision: 1 },
      { workstationId: "gate2", simulationTime: "2026-10-04T17:30:00Z" },
    ).outcome.code,
    "READINESS_REQUIRED",
  );
  assert.equal(
    apply(
      s,
      "startBoarding",
      { flightLegId: leg, readerId: "gate-reader-1" },
      { flightRevision: 1 },
      { workstationId: "gate", simulationTime: "2026-10-04T17:29:59Z" },
    ).outcome.code,
    "BOARDING_WINDOW_CLOSED",
  );
  s = start(s);
  assert.equal(
    board(s, get(s, "pax-005-leg-102"), "2026-10-04T17:55:00Z").outcome.code,
    "BOARDING_WINDOW_CLOSED",
  );
  s = success(
    s,
    "pauseBoarding",
    { flightLegId: leg },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: "2026-10-04T18:00:00Z" },
  );
  assert.equal(s.flights[0]!.mode, "paused");
});
test("gate and delay preserve immutable identity, invalidate readiness and require explicit binding", () => {
  let s = start(ready(setup()));
  const original = s.flights[0]!.originDate;
  s = success(
    s,
    "changeGateAndDelay",
    { flightLegId: leg, gate: "B18", delayMinutes: 15 },
    { flightRevision: s.flights[0]!.revision },
    { simulationTime: "2026-10-04T17:32:00Z" },
  );
  assert.equal(s.flights[0]!.originDate, original);
  assert.equal(s.flights[0]!.mode, "paused");
  assert.equal(s.devices.find((d) => d.id === "gate-reader-1")!.gate, "B12");
  assert.equal(
    apply(
      s,
      "acknowledgeReadiness",
      {
        flightLegId: leg,
        readerId: "gate-reader-1",
        task: "readerAcknowledged",
      },
      { flightRevision: s.flights[0]!.revision, readerBindingRevision: 1 },
      { workstationId: "gate" },
    ).outcome.code,
    "READER_NOT_BOUND",
  );
  s = success(
    s,
    "bindReader",
    { flightLegId: leg, readerId: "gate-reader-1" },
    { flightRevision: s.flights[0]!.revision, readerBindingRevision: 1 },
    { workstationId: "gate" },
  );
  s = ready(s);
  assert.equal(
    apply(
      s,
      "startBoarding",
      { flightLegId: leg, readerId: "gate-reader-1" },
      { flightRevision: s.flights[0]!.revision },
      { workstationId: "gate", simulationTime: "2026-10-04T17:32:00Z" },
    ).outcome.code,
    "BOARDING_WINDOW_CLOSED",
  );
  s = start(s, "2026-10-04T17:45:00Z");
  assert.equal(
    board(s, get(s, "pax-005-leg-102"), "2026-10-04T17:45:00Z").outcome.code,
    "OK",
  );
});
test("full pure-domain departure reaches 96 accepted/boarded and 50 separately loaded bags", () => {
  let s = setup();
  s = checkin(seat(s, maya, "20A"), maya);
  s = checkin(seat(s, noah, "20B"), noah);
  s = success(
    s,
    "resolveHold",
    { passengerLegId: lina, reason: "Synthetic review completed." },
    { passengerLegRevision: 1 },
  );
  s = checkin(s, lina);
  for (const id of [maya, noah])
    s = success(
      s,
      "acceptBag",
      { passengerLegId: id, weightKg: 18, deviceId: "lobby-tag-1" },
      { passengerLegRevision: get(s, id).revision },
    );
  for (const id of s.passengerLegs
    .filter((p) => p.flightLegId === leg && !p.accepted)
    .map((p) => p.id)) {
    let p = get(s, id);
    if (!p.seat) {
      const label = chooseBackgroundSeat(s, p)!;
      s = success(
        s,
        "assignSeat",
        { passengerLegId: p.id, seat: label },
        {
          passengerLegRevision: p.revision,
          targetSeatRevision: s.seats.find(
            (x) => x.flightLegId === leg && x.label === label,
          )!.revision,
        },
        { workstationId: "simulator", actorKind: "simulator" },
      );
    }
    p = get(s, id);
    s = success(
      s,
      "checkIn",
      { passengerLegId: id },
      { passengerLegRevision: p.revision },
      { workstationId: "simulator", actorKind: "simulator" },
    );
  }
  s = start(ready(s));
  const bagIntents = [];
  for (const id of s.passengerLegs
    .filter((p) => p.flightLegId === leg)
    .map((p) => p.id)) {
    const r = board(s, get(s, id));
    assert.equal(r.outcome.code, "OK");
    bagIntents.push(...r.workIntents);
    s = r.state;
  }
  assert.equal(bagIntents.length, 50);
  assert.equal(flightCounts(s, leg).bagsLoaded, 0);
  s = success(
    s,
    "pauseBoarding",
    { flightLegId: leg },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: "2026-10-04T17:55:00Z" },
  );
  const blocked = apply(
    s,
    "closeoutFlight",
    { flightLegId: leg, readerId: "gate-reader-1" },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: "2026-10-04T17:55:00Z" },
  );
  assert.equal(blocked.outcome.code, "RECONCILIATION_REQUIRED");
  assert.equal(blocked.outcome.context!.bags!.length, 50);
  for (const b of s.bags.filter(
    (b) => get(s, b.passengerLegId).flightLegId === leg,
  ))
    s = success(
      s,
      "observeBagLoaded",
      { bagId: b.id },
      { bagRevision: b.revision },
      {
        actorKind: "ramp",
        workstationId: "simulator",
        simulationTime: "2026-10-04T17:55:00Z",
      },
    );
  s = success(
    s,
    "closeoutFlight",
    { flightLegId: leg, readerId: "gate-reader-1" },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: "2026-10-04T17:55:00Z" },
  );
  assert.deepEqual(flightCounts(s, leg), {
    booked: 96,
    seatsAssigned: 96,
    accepted: 96,
    boarded: 96,
    bagsAccepted: 50,
    bagsLoaded: 50,
  });
  assert.equal(s.flights[0]!.mode, "closed");
  assert.deepEqual(s.coupons, fixture.coupons);
  assert.deepEqual(s.reservations, fixture.reservations);
  assert.equal(
    new Set(
      s.passengerLegs.filter((p) => p.flightLegId === leg).map((p) => p.seat),
    ).size,
    96,
  );
});
test("no-show is an observation, not a cancellation; accepted passengers remain closeout blockers", () => {
  let s = ready(setup());
  s = success(
    s,
    "pauseBoarding",
    { flightLegId: leg },
    { flightRevision: 1 },
    { workstationId: "gate", simulationTime: "2026-10-04T17:55:00Z" },
  );
  let r = apply(
    s,
    "closeoutFlight",
    { flightLegId: leg, readerId: "gate-reader-1" },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: "2026-10-04T17:55:00Z" },
  );
  assert.equal(r.outcome.context!.passengerLegs!.length, 56);
  s = start(s);
  for (const p of s.passengerLegs.filter(
    (p) => p.flightLegId === leg && p.accepted,
  )) {
    r = board(s, get(s, p.id));
    s = r.state;
  }
  for (const b of s.bags.filter(
    (b) => get(s, b.passengerLegId).flightLegId === leg,
  ))
    s = success(
      s,
      "observeBagLoaded",
      { bagId: b.id },
      { bagRevision: b.revision },
      { actorKind: "ramp", workstationId: "simulator" },
    );
  s = success(
    s,
    "pauseBoarding",
    { flightLegId: leg },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate" },
  );
  s = success(
    s,
    "closeoutFlight",
    { flightLegId: leg, readerId: "gate-reader-1" },
    { flightRevision: s.flights[0]!.revision },
    { workstationId: "gate", simulationTime: "2026-10-04T17:55:00Z" },
  );
  assert.equal(
    s.passengerLegs.filter((p) => p.flightLegId === leg && p.noShowObservedAt)
      .length,
    40,
  );
  assert.deepEqual(s.coupons, fixture.coupons);
});
test("separate ramp/device actors cannot be replaced by employee commands; observer stays read-only", () => {
  const s = setup();
  assert.equal(
    apply(
      s,
      "completePrintJob",
      { printJobId: "fake", success: true },
      { printJobRevision: 1 },
    ).outcome.code,
    "FORBIDDEN",
  );
  assert.equal(
    apply(s, "observeBagLoaded", { bagId: s.bags[0]!.id }, { bagRevision: 1 })
      .outcome.code,
    "FORBIDDEN",
  );
  assert.equal(
    apply(
      s,
      "assignSeat",
      { passengerLegId: maya, seat: "20A" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
      { role: "observer" },
    ).outcome.code,
    "FORBIDDEN",
  );
  assert.equal(
    apply(
      s,
      "observeBagLoaded",
      { bagId: s.bags[0]!.id },
      { bagRevision: 1 },
      { actorKind: "ramp", workstationId: "simulator" },
    ).outcome.code,
    "BAG_LOAD_NOT_READY",
  );
});
test("versioned snapshots/events reject foreign identity, unsupported schema and invalid revisions", () => {
  const s = setup();
  const snapshot = {
    schemaVersion: 1,
    runId: s.runId,
    cursor: { runId: s.runId, sequence: 0 },
    clock: { state: "paused", simulationTime: fixture.referenceTime, speed: 4 },
    state: s,
    run: { id: s.runId, preset: "normal", kind: "visitor", status: "active" },
  };
  const valid = snapshotSchema.safeParse(snapshot);
  assert.equal(
    valid.success,
    true,
    valid.success ? "" : JSON.stringify(valid.error),
  );
  assert.equal(
    snapshotSchema.safeParse({
      ...snapshot,
      cursor: { runId: "foreign", sequence: 0 },
    }).success,
    false,
  );
  assert.equal(
    snapshotSchema.safeParse({ ...snapshot, schemaVersion: 2 }).success,
    false,
  );
  const event = {
    schemaVersion: 1,
    runId: s.runId,
    sequence: 1,
    simulationTime: fixture.referenceTime,
    wallTime: fixture.referenceTime,
    operationId: randomUUID(),
    type: "operation.committed",
    changes: {
      updates: [{ collection: "seats", entity: s.seats[0] }],
      tombstones: [],
    },
  };
  assert.equal(journalEventSchema.safeParse(event).success, true);
  assert.equal(
    journalEventSchema.safeParse({
      ...event,
      changes: {
        ...event.changes,
        updates: [
          { collection: "seats", entity: { ...s.seats[0], revision: 0 } },
        ],
      },
    }).success,
    false,
  );
});
test("Add Flight rejects DST ambiguity/gaps, bounds and expired/stale previews; commit keeps exact generated records", () => {
  const s = setup("empty-lab");
  const input = {
    flightNumber: "512",
    departureStation: "JFK",
    arrivalStation: "BOS",
    departureLocalDate: "2026-10-04",
    departureLocalTime: "15:00",
    durationMinutes: 75,
    gate: "B20",
    layoutId: "demo-narrowbody-120",
    profile: "standard" as const,
  };
  assert.throws(
    () => localTimeToInstant("2026-03-08", "02:30", "America/New_York"),
    /NONEXISTENT/,
  );
  assert.throws(
    () => localTimeToInstant("2026-11-01", "01:30", "America/New_York"),
    /AMBIGUOUS/,
  );
  assert.throws(
    () => localTimeToInstant("2026-02-30", "12:00", "America/New_York"),
    /INVALID/,
  );
  assert.throws(
    () =>
      createFlightPreview(input, setup(), fixture.referenceTime, {
        previewId: randomUUID(),
        wallTime: fixture.referenceTime,
      }),
    /FLIGHT_LIMIT/,
  );
  const preview = createFlightPreview(input, s, fixture.referenceTime, {
    previewId: randomUUID(),
    wallTime: fixture.referenceTime,
  });
  assert.equal(preview.departureUtc, "2026-10-04T19:00:00.000Z");
  assert.deepEqual(preview.counts, {
    booked: 96,
    seatsAssigned: 80,
    accepted: 56,
    boarded: 0,
    bagsAccepted: 48,
    bagsLoaded: 0,
  });
  assert.equal(
    commitFlightPreview(s, preview, fixture.referenceTime, preview.expiresAt)
      .outcome.code,
    "PREVIEW_EXPIRED",
  );
  assert.equal(
    commitFlightPreview(
      s,
      preview,
      "2026-10-04T18:16:00Z",
      fixture.referenceTime,
    ).outcome.code,
    "DEPARTURE_TOO_SOON",
  );
  const added = commitFlightPreview(
    s,
    preview,
    fixture.referenceTime,
    fixture.referenceTime,
  );
  assert.equal(added.outcome.code, "OK");
  assert.deepEqual(added.state.passengerLegs, preview.records.passengerLegs);
  assert.deepEqual(
    flightCounts(added.state, preview.records.flights[0]!.id),
    preview.counts,
  );
  assert.equal(
    commitFlightPreview(
      added.state,
      preview,
      fixture.referenceTime,
      fixture.referenceTime,
    ).outcome.code,
    "DUPLICATE_FLIGHT",
  );
  assert.equal(
    snapshotSchema.safeParse({
      schemaVersion: 1,
      runId: s.runId,
      cursor: { runId: s.runId, sequence: 0 },
      clock: {
        state: "paused",
        simulationTime: fixture.referenceTime,
        speed: 4,
      },
      state: added.state,
      run: {
        id: s.runId,
        preset: "empty-lab",
        kind: "staff",
        status: "active",
      },
    }).success,
    true,
  );
});
test("concurrent Add Flight previews keep distinct public identities and commit their exact records", () => {
  const s = setup("empty-lab");
  const input = {
    flightNumber: "410",
    departureStation: "JFK",
    arrivalStation: "BOS",
    departureLocalDate: "2026-10-04",
    departureLocalTime: "15:00",
    durationMinutes: 75,
    gate: "B20",
    layoutId: "demo-narrowbody-120",
    profile: "small" as const,
  };
  // These different previews share the prefix previously used for PNR locators.
  const previews = [
    "abcd0000-0000-4000-8000-000000000001",
    "abcd0000-0000-4000-8000-000000000002",
  ].map((previewId, i) =>
    createFlightPreview({ ...input, flightNumber: String(410 + i) }, s,
      fixture.referenceTime, { previewId, wallTime: fixture.referenceTime }),
  );
  const originals = structuredClone(previews);
  let current = s;
  for (const preview of previews) {
    const result = commitFlightPreview(current, preview, fixture.referenceTime, fixture.referenceTime);
    assert.equal(result.outcome.status, "committed", result.outcome.code);
    current = result.state;
  }
  assert.equal(new Set(current.bags.map(b => b.licensePlate)).size, 12);
  assert.equal(new Set(current.reservations.map(r => r.locator)).size, 18);
  assert.equal(new Set(current.coupons.map(c => c.displayTicketNumber)).size, 36);
  assert.ok(current.bags.every(b => /^\d{10}$/.test(b.licensePlate)));
  assert.ok(current.coupons.every(c => /^\d{13}$/.test(c.displayTicketNumber)));
  for (const key of Object.keys(previews[0]!.records) as (keyof (typeof previews)[number]["records"])[])
    assert.deepEqual(current[key], previews.flatMap(p => p.records[key] as unknown[]), key);
  assert.deepEqual(previews, originals, "Commit must not rewrite immutable previews");
  assert.equal(previews[0]!.versions.generatorVersion, "curated-lab-add-flight-v3");
  assert.deepEqual(current.versions, s.versions, "Fixture metadata retains its original meaning");
});

test("Add Flight rejects colliding immutable preview identities without changing the operation", () => {
  const s = setup("empty-lab");
  const input = {
    flightNumber: "510", departureStation: "JFK", arrivalStation: "BOS",
    departureLocalDate: "2026-10-04", departureLocalTime: "15:00",
    durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" as const,
  };
  // Distinct UUIDs can collide in the bounded numeric display namespace.
  const previews = [
    "abcd0000-0000-4000-8000-00000000052f",
    "abcd0000-0000-4000-8000-000000000d6b",
  ].map((previewId, i) => createFlightPreview({ ...input, flightNumber: String(510 + i) }, s,
    fixture.referenceTime, { previewId, wallTime: fixture.referenceTime }));
  const first = commitFlightPreview(s, previews[0]!, fixture.referenceTime, fixture.referenceTime);
  assert.equal(first.outcome.status, "committed");
  const before = structuredClone(first.state), previewBefore = structuredClone(previews[1]);
  const rejected = commitFlightPreview(first.state, previews[1]!, fixture.referenceTime, fixture.referenceTime);
  assert.equal(rejected.outcome.code, "PREVIEW_IDENTITY_COLLISION");
  assert.equal(rejected.outcome.status, "rejected");
  assert.deepEqual(rejected.state, before);
  assert.deepEqual(rejected.changes, { updates: [], tombstones: [] });
  assert.deepEqual(previews[1], previewBefore);
  assert.throws(() => createFlightPreview({ ...input, flightNumber: "511" }, first.state,
    fixture.referenceTime, { previewId: previews[1]!.id, wallTime: fixture.referenceTime }),
    /PREVIEW_IDENTITY_COLLISION/);
});

test("public identity invariants reject duplicate bag and PNR identities and tickets owned by different passengers", () => {
  const s = setup();
  const bags = structuredClone(s);
  bags.bags[1]!.licensePlate = bags.bags[0]!.licensePlate;
  assert.throws(() => assertInvariants(bags), /Duplicate bag license plate/);
  const reservations = structuredClone(s);
  reservations.reservations[1]!.locator = reservations.reservations[0]!.locator;
  assert.throws(() => assertInvariants(reservations), /Duplicate reservation locator/);
  const tickets = structuredClone(s);
  tickets.coupons[1]!.displayTicketNumber = tickets.coupons[0]!.displayTicketNumber;
  assert.throws(() => assertInvariants(tickets), /Ticket identity shared by different passengers/);
  // One traveller may legitimately hold coupons for multiple segments on one ticket.
  const samePassenger = structuredClone(s);
  const segment = { ...samePassenger.segments[0]!, id: "same-passenger-second-segment" };
  samePassenger.segments.push(segment);
  samePassenger.coupons.push({ ...samePassenger.coupons[0]!, id: "same-passenger-second-coupon", segmentId: segment.id });
  assert.doesNotThrow(() => assertInvariants(samePassenger));
});

test("operational graph rejects corrupted relationships and duplicate participation", async (t) => {
  let baseline = ready(setup());
  const document = baseline.boardingDocuments[0]!;
  baseline = success(
    baseline,
    "printDocument",
    { documentId: document.id, documentKind: "pass", deviceId: "lobby-pass-1" },
    { documentRevision: document.revision },
  );
  assert.doesNotThrow(() => assertInvariants(baseline));
  const cases: {
    name: string;
    corrupt: (state: OperationalState) => void;
    error: RegExp;
  }[] = [
    {
      name: "reservation lists a missing traveller",
      corrupt: (s) => { s.reservations[0]!.passengerIds.push("missing-person"); },
      error: /Reservation passenger identity mismatch/,
    },
    {
      name: "reservation lists another reservation's traveller",
      corrupt: (s) => { s.reservations[0]!.passengerIds.push(s.passengers[2]!.id); },
      error: /Reservation passenger identity mismatch/,
    },
    {
      name: "reservation lists the same traveller twice",
      corrupt: (s) => { s.reservations[0]!.passengerIds.push(s.passengers[0]!.id); },
      error: /Reservation passenger identity mismatch/,
    },
    {
      name: "traveller refers to a missing reservation",
      corrupt: (s) => { s.passengers[0]!.reservationId = "missing-reservation"; },
      error: /Reservation passenger identity mismatch/,
    },
    {
      name: "segment belongs to a different reservation",
      corrupt: (s) => { s.segments[0]!.reservationId = s.reservations[1]!.id; },
      error: /Segment journey identity mismatch/,
    },
    {
      name: "segment and participation agree on a missing traveller",
      corrupt: (s) => {
        s.segments[0]!.passengerId = "missing-person";
        s.passengerLegs[0]!.passengerId = "missing-person";
      },
      error: /Segment journey identity mismatch/,
    },
    {
      name: "segment refers to a missing departure",
      corrupt: (s) => { s.segments[0]!.flightLegId = "missing-flight"; },
      error: /Segment journey identity mismatch/,
    },
    {
      name: "coupon refers to a missing segment",
      corrupt: (s) => { s.coupons[0]!.segmentId = "missing-segment"; },
      error: /Coupon segment identity mismatch/,
    },
    {
      name: "passenger leg refers to a missing segment",
      corrupt: (s) => { s.passengerLegs[0]!.segmentId = "missing-segment"; },
      error: /Passenger segment identity mismatch/,
    },
    {
      name: "passenger leg refers to another traveller",
      corrupt: (s) => { s.passengerLegs[0]!.passengerId = s.passengers[1]!.id; },
      error: /Passenger segment identity mismatch/,
    },
    {
      name: "passenger leg refers to a different departure",
      corrupt: (s) => { s.passengerLegs[0]!.flightLegId = s.flights[1]!.id; },
      error: /Passenger segment identity mismatch/,
    },
    {
      name: "passenger leg refers to a missing coupon",
      corrupt: (s) => { s.passengerLegs[0]!.couponId = "missing-coupon"; },
      error: /Passenger coupon identity mismatch/,
    },
    {
      name: "passenger leg uses another segment's coupon",
      corrupt: (s) => { s.passengerLegs[0]!.couponId = s.coupons[1]!.id; },
      error: /Passenger coupon identity mismatch/,
    },
    {
      name: "two operational legs represent one traveller on one departure",
      corrupt: (s) => {
        s.passengerLegs.push({ ...s.passengerLegs[0]!, id: "duplicate-participation" });
      },
      error: /Duplicate passenger flight participation/,
    },
    {
      name: "passenger leg points to another traveller's document",
      corrupt: (s) => { s.passengerLegs[0]!.boardingDocumentId = s.boardingDocuments[0]!.id; },
      error: /Passenger boarding document identity mismatch/,
    },
    {
      name: "document refers to a missing passenger leg",
      corrupt: (s) => {
        s.boardingDocuments.push({
          ...s.boardingDocuments[0]!, id: "orphan-document",
          passengerLegId: "missing-leg", token: `SIM:${s.runId}:orphan-document:1`,
        });
      },
      error: /Boarding document passenger identity mismatch/,
    },
    {
      name: "document token claims a different identity",
      corrupt: (s) => { s.boardingDocuments[0]!.token = `SIM:${s.runId}:wrong-document:1`; },
      error: /Boarding document token identity mismatch/,
    },
    {
      name: "accepted bag refers to a missing passenger leg",
      corrupt: (s) => { s.bags[0]!.passengerLegId = "missing-leg"; },
      error: /Bag passenger acceptance identity mismatch/,
    },
    {
      name: "accepted bag refers to an unaccepted passenger leg",
      corrupt: (s) => { s.bags[0]!.passengerLegId = maya; },
      error: /Bag passenger acceptance identity mismatch/,
    },
    {
      name: "workstation refers to a missing station",
      corrupt: (s) => { s.workstations[0]!.station = "missing-station"; },
      error: /Workstation station identity mismatch/,
    },
    {
      name: "workstation refers to a missing device",
      corrupt: (s) => { s.workstations[0]!.deviceIds.push("missing-device"); },
      error: /Workstation device identity mismatch/,
    },
    {
      name: "workstation repeats a device assignment",
      corrupt: (s) => { s.workstations[0]!.deviceIds.push("lobby-pass-1"); },
      error: /Workstation device identity mismatch/,
    },
    {
      name: "workstation claims another workstation's reader",
      corrupt: (s) => { s.workstations[0]!.deviceIds.push("gate-reader-1"); },
      error: /Workstation device identity mismatch/,
    },
    {
      name: "device refers to a missing departure",
      corrupt: (s) => { s.devices[0]!.flightLegId = "missing-flight"; },
      error: /Device flight identity mismatch/,
    },
    {
      name: "device owner has no matching assignment",
      corrupt: (s) => {
        s.devices.push({ id: "orphan-device", type: "reader", state: "online", workstationId: "missing-workstation" });
      },
      error: /Device workstation identity mismatch/,
    },
    {
      name: "print job refers to a missing document",
      corrupt: (s) => { s.printJobs[0]!.documentId = "missing-document"; },
      error: /Print job output identity mismatch/,
    },
    {
      name: "print job claims an unissued document revision",
      corrupt: (s) => { s.printJobs[0]!.documentRevision++; },
      error: /Print job output identity mismatch/,
    },
    {
      name: "print job uses the wrong printer type",
      corrupt: (s) => { s.printJobs[0]!.deviceId = "lobby-tag-1"; },
      error: /Print job output identity mismatch/,
    },
    {
      name: "print job refers to a missing workstation",
      corrupt: (s) => { s.printJobs[0]!.workstationId = "missing-workstation"; },
      error: /Print job output identity mismatch/,
    },
    {
      name: "readiness refers to a missing departure",
      corrupt: (s) => { s.readiness[0]!.flightLegId = "missing-flight"; },
      error: /Readiness context identity mismatch/,
    },
    {
      name: "readiness refers to a missing workstation",
      corrupt: (s) => { s.readiness[0]!.workstationId = "missing-workstation"; },
      error: /Readiness context identity mismatch/,
    },
    {
      name: "readiness uses a printer as a reader",
      corrupt: (s) => { s.readiness[0]!.readerId = "lobby-pass-1"; },
      error: /Readiness context identity mismatch/,
    },
    {
      name: "readiness claims another workstation's reader",
      corrupt: (s) => { s.readiness[0]!.readerId = "reader2"; },
      error: /Readiness context identity mismatch/,
    },
    {
      name: "two readiness records represent one workstation and departure",
      corrupt: (s) => { s.readiness.push({ ...s.readiness[0]!, id: "duplicate-readiness" }); },
      error: /Readiness context identity mismatch/,
    },
  ];
  for (const { name, corrupt, error } of cases)
    await t.test(name, () => {
      const state = structuredClone(baseline);
      corrupt(state);
      assert.throws(() => assertInvariants(state), error);
    });
});

test("seat inventory must match a unique layout and departure identity", async (t) => {
  const baseline = setup();
  const cases: {
    name: string;
    corrupt: (state: OperationalState) => void;
    error: RegExp;
  }[] = [
    {
      name: "duplicate station code",
      corrupt: (s) => { s.stations.push({ ...s.stations[0]! }); },
      error: /Duplicate station identity/,
    },
    {
      name: "duplicate layout identity",
      corrupt: (s) => { s.layouts.push(structuredClone(s.layouts[0]!)); },
      error: /Duplicate layouts identity/,
    },
    {
      name: "duplicate layout seat label",
      corrupt: (s) => { s.layouts[0]!.seats[1]!.label = s.layouts[0]!.seats[0]!.label; },
      error: /Duplicate layout seat identity/,
    },
    {
      name: "duplicate layout coordinate",
      corrupt: (s) => { s.layouts[0]!.seats[1]!.column = s.layouts[0]!.seats[0]!.column; },
      error: /Duplicate layout seat identity/,
    },
    {
      name: "layout capacity differs from its seats",
      corrupt: (s) => { s.layouts[0]!.capacity++; },
      error: /Layout capacity differs from seat inventory/,
    },
    {
      name: "seat refers to a missing departure",
      corrupt: (s) => { s.seats[0]!.flightLegId = "missing-flight"; },
      error: /Seat layout identity mismatch/,
    },
    {
      name: "vacant seat label does not exist in the layout",
      corrupt: (s) => { s.seats.find((x) => !x.passengerLegId)!.label = "99Z"; },
      error: /Seat layout identity mismatch/,
    },
    {
      name: "vacant seat cabin differs from the layout",
      corrupt: (s) => {
        const seat = s.seats.find((x) => !x.passengerLegId)!;
        seat.cabin = seat.cabin === "Premium" ? "Main" : "Premium";
      },
      error: /Seat layout identity mismatch/,
    },
    {
      name: "two vacant seats share a label while count stays unchanged",
      corrupt: (s) => {
        const vacant = s.seats.filter((x) => !x.passengerLegId);
        vacant[1]!.label = vacant[0]!.label;
        vacant[1]!.cabin = vacant[0]!.cabin;
      },
      error: /Duplicate flight seat identity/,
    },
    {
      name: "departure has an incomplete seat inventory",
      corrupt: (s) => { s.seats.splice(s.seats.findIndex((x) => !x.passengerLegId), 1); },
      error: /Flight seat inventory incomplete/,
    },
  ];
  for (const { name, corrupt, error } of cases)
    await t.test(name, () => {
      const state = structuredClone(baseline);
      corrupt(state);
      assert.throws(() => assertInvariants(state), error);
    });
});

test("every identified operational collection rejects duplicate entity IDs", async (t) => {
  let baseline = ready(setup());
  const document = baseline.boardingDocuments[0]!;
  baseline = success(
    baseline,
    "printDocument",
    { documentId: document.id, documentKind: "pass", deviceId: "lobby-pass-1" },
    { documentRevision: document.revision },
  );
  for (const collection of [
    "layouts", "flights", "reservations", "passengers", "segments", "coupons",
    "passengerLegs", "boardingDocuments", "bags", "devices", "seats", "printJobs",
    "readiness", "workstations", "audit",
  ] as const)
    await t.test(collection, () => {
      const state = structuredClone(baseline);
      const entities: { id: string }[] = state[collection];
      entities.push(structuredClone(entities[0]!));
      assert.throws(() => assertInvariants(state), /Duplicate.*identity/);
    });
});

test("one traveller can participate in distinct departures on one ticket", () => {
  const state = setup();
  const original = state.passengerLegs[0]!;
  const segment = {
    ...state.segments.find((x) => x.id === original.segmentId)!,
    id: "connection-segment", flightLegId: state.flights[1]!.id,
  };
  const coupon = {
    ...state.coupons.find((x) => x.id === original.couponId)!,
    id: "connection-coupon", segmentId: segment.id,
  };
  state.segments.push(segment);
  state.coupons.push(coupon);
  state.passengerLegs.push({
    ...original, id: "connection-passenger-leg", segmentId: segment.id,
    couponId: coupon.id, flightLegId: segment.flightLegId,
  });
  assert.doesNotThrow(() => assertInvariants(state));
});

test("pending output completion cannot mark a revised pass delivered; loading does not invalidate bag tag output", () => {
  let s = checkin(seat(setup(), maya, "20A"), maya);
  const d = s.boardingDocuments.find(
    (d) => d.id === get(s, maya).boardingDocumentId,
  )!;
  s = success(
    s,
    "printDocument",
    { documentId: d.id, documentKind: "pass", deviceId: "lobby-pass-1" },
    { documentRevision: 1 },
  );
  const oldJob = s.printJobs.at(-1)!;
  s = seat(s, maya, "20B");
  s = success(
    s,
    "completePrintJob",
    { printJobId: oldJob.id, success: true },
    { printJobRevision: 1 },
    { actorKind: "device" },
  );
  assert.equal(
    s.boardingDocuments.find((x) => x.id === d.id)!.outputState,
    "issued",
  );
  s = success(
    s,
    "acceptBag",
    { passengerLegId: maya, weightKg: 18, deviceId: "lobby-tag-1" },
    { passengerLegRevision: get(s, maya).revision },
  );
  const tagJob = s.printJobs.at(-1)!;
  s = start(ready(s));
  s = board(s, get(s, maya)).state;
  const bag = s.bags.find((b) => b.passengerLegId === maya)!;
  s = success(
    s,
    "observeBagLoaded",
    { bagId: bag.id },
    { bagRevision: 1 },
    {
      actorKind: "ramp",
      workstationId: "simulator",
      simulationTime: "2026-10-04T17:30:30Z",
    },
  );
  s = success(
    s,
    "completePrintJob",
    { printJobId: tagJob.id, success: true },
    { printJobRevision: 1 },
    { actorKind: "device" },
  );
  assert.equal(
    s.bags.find((b) => b.id === bag.id)!.tagOutputState,
    "succeeded",
  );
  assert.equal(s.bags.find((b) => b.id === bag.id)!.loaded, true);
});

test("source fixture, policy, and scenario identities agree with observable domain behavior", () => {
  const load = (name: string) =>
    JSON.parse(
      readFileSync(
        new URL(
          `../../../docs/specifications/fixtures/${name}.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
  const sourceFixture = load("domestic-departure-v1");
  const policy = load("demo-domestic-v1");
  const program = load("departure-program-v1");
  const initial = setup();
  assert.equal(initial.seed, sourceFixture.seed);
  assert.equal(setup("empty-lab").seed, sourceFixture.seed);
  assert.equal(initial.versions.fixtureId, sourceFixture.fixtureId);
  assert.equal(
    initial.versions.generatorVersion,
    sourceFixture.generatorVersion,
  );
  assert.equal(initial.versions.policyId, policy.policyId);
  assert.equal(initial.versions.programId, program.programId);
  for (const [preset, definition] of Object.entries(program.presets) as [
    string,
    any,
  ][]) {
    assert.equal(
      definition.fixtureId ?? definition.fixtureTemplate,
      initial.versions.fixtureId,
      `${preset} fixture identity`,
    );
    if (definition.policyId)
      assert.equal(definition.policyId, initial.versions.policyId);
  }
  for (const flight of initial.flights) {
    assert.deepEqual(
      flightCounts(initial, flight.id),
      sourceFixture.expectedCounts[flight.id],
    );
    const departure = Date.parse(flight.estimatedDeparture);
    const at = (minutes: number) =>
      new Date(departure - minutes * 60_000).toISOString();
    assert.deepEqual(windows(flight), {
      checkInOpen: at(policy.checkIn.opensMinutesBeforeEstimatedDeparture),
      checkInClose: at(policy.checkIn.closesMinutesBeforeEstimatedDeparture),
      boardingOpen: at(policy.boarding.opensMinutesBeforeEstimatedDeparture),
      boardingClose: at(policy.boarding.closesMinutesBeforeEstimatedDeparture),
      closeout: at(policy.closeout.earliestMinutesBeforeEstimatedDeparture),
    });
  }
  const flight = initial.flights[0]!;
  const departure = Date.parse(flight.estimatedDeparture);
  const instant = (minutes: number) =>
    new Date(departure - minutes * 60_000).toISOString();
  let s = seat(initial, maya, "20A");
  const open = instant(policy.checkIn.opensMinutesBeforeEstimatedDeparture);
  assert.equal(
    apply(
      s,
      "checkIn",
      { passengerLegId: maya },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: new Date(Date.parse(open) - 1).toISOString() },
    ).outcome.code,
    "CHECK_IN_WINDOW_CLOSED",
  );
  assert.equal(
    apply(
      s,
      "checkIn",
      { passengerLegId: maya },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: open },
    ).outcome.code,
    "OK",
  );
  const checkInClose = instant(
    policy.checkIn.closesMinutesBeforeEstimatedDeparture,
  );
  assert.equal(policy.checkIn.closeBoundaryExclusive, true);
  assert.equal(
    apply(
      s,
      "checkIn",
      { passengerLegId: maya },
      { passengerLegRevision: get(s, maya).revision },
      { simulationTime: checkInClose },
    ).outcome.code,
    "CHECK_IN_WINDOW_CLOSED",
  );
  s = checkin(s, maya);
  assert.equal(policy.bags.closeBoundaryExclusive, true);
  assert.equal(
    apply(
      s,
      "acceptBag",
      {
        passengerLegId: maya,
        weightKg: policy.bags.maxWeightKg,
        deviceId: "lobby-tag-1",
      },
      { passengerLegRevision: get(s, maya).revision },
      {
        simulationTime: instant(
          policy.bags.closesMinutesBeforeEstimatedDeparture,
        ),
      },
    ).outcome.code,
    "BAG_WINDOW_CLOSED",
  );
  assert.equal(
    apply(
      s,
      "acceptBag",
      {
        passengerLegId: maya,
        weightKg: policy.bags.maxWeightKg + 0.01,
        deviceId: "lobby-tag-1",
      },
      { passengerLegRevision: get(s, maya).revision },
    ).outcome.code,
    "BAG_OVERWEIGHT",
  );
  for (let i = 0; i < policy.bags.maxPerPassenger; i++) {
    const accepted = apply(
      s,
      "acceptBag",
      {
        passengerLegId: maya,
        weightKg: policy.bags.maxWeightKg,
        deviceId: "lobby-tag-1",
      },
      { passengerLegRevision: get(s, maya).revision },
    );
    assert.equal(accepted.outcome.code, "OK");
    assert.equal(
      Date.parse(accepted.workIntents[0]!.dueTime) -
        Date.parse(context(s).wallTime),
      policy.virtualDevices.completionDelayWallClockMs,
    );
    s = accepted.state;
  }
  assert.equal(
    apply(
      s,
      "acceptBag",
      {
        passengerLegId: maya,
        weightKg: policy.bags.maxWeightKg,
        deviceId: "lobby-tag-1",
      },
      { passengerLegRevision: get(s, maya).revision },
    ).outcome.code,
    "BAG_LIMIT_REACHED",
  );
  const background = chooseBackgroundSeat(s, get(s, noah));
  assert.ok(
    background &&
      !program.backgroundCheckIn.reservedPresentationSeats.includes(background),
  );
  const fault = program.presets["core-recovery"].faults.find(
    (f: any) => f.kind === "fail-next-output",
  );
  assert.equal(
    setup("core-recovery").devices.find((d) => d.id === fault.deviceId)!
      .failNext,
    true,
  );
  s = start(
    ready(s),
    instant(policy.boarding.opensMinutesBeforeEstimatedDeparture),
  );
  const boarded = board(
    s,
    get(s, maya),
    instant(policy.boarding.opensMinutesBeforeEstimatedDeparture),
  );
  assert.equal(boarded.outcome.code, "OK");
  assert.equal(
    Date.parse(boarded.workIntents[0]!.dueTime) -
      Date.parse(get(boarded.state, maya).boardedAt!),
    policy.virtualDevices.bagLoadDelaySimulationSeconds * 1000,
  );
  assert.equal(
    policy.virtualDevices.bagLoadDelaySimulationSeconds,
    program.virtualRamp.loadDelayAfterPassengerBoardsSimulationSeconds,
  );
  assert.equal(policy.boarding.closeBoundaryExclusive, true);
  assert.equal(
    board(
      s,
      get(s, maya),
      instant(policy.boarding.closesMinutesBeforeEstimatedDeparture),
    ).outcome.code,
    "BOARDING_WINDOW_CLOSED",
  );
  const customSeed = createInitialState(
    { ...fixture, seed: sourceFixture.seed + 1 },
    { runId: "custom-seed", preset: "empty-lab" },
  );
  const preview = createFlightPreview(
    {
      flightNumber: "777",
      departureStation: "JFK",
      arrivalStation: "BOS",
      departureLocalDate: "2026-10-04",
      departureLocalTime: "15:00",
      durationMinutes: 75,
      gate: "B20",
      layoutId: "demo-narrowbody-120",
      profile: "small",
    },
    customSeed,
    fixture.referenceTime,
    { previewId: randomUUID(), wallTime: fixture.referenceTime },
  );
  assert.equal(
    preview.seed,
    customSeed.seed,
    "Add Flight retains the run's stored seed by default",
  );
});


test("canonical LTM initialization preserves independent manifest counts and produces coherent synthetic carrier output", () => {
  const state = createInitialState(fixture, { runId: "canonical-ltm", preset: "normal", operatingCarrier: "LTM" });
  assert.deepEqual([state.flights.length, state.reservations.length, state.passengers.length, state.segments.length, state.coupons.length, state.passengerLegs.length, state.boardingDocuments.length, state.bags.length], [3, 66, 132, 132, 132, 132, 68, 60]);
  assert.deepEqual(flightCounts(state, "leg-102-20261004"), { booked: 96, seatsAssigned: 80, accepted: 56, boarded: 0, bagsAccepted: 48, bagsLoaded: 0 });
  assert.ok(state.flights.every(f => f.operatingCarrier === "LTM"));
  assert.deepEqual(state.flights.map(f => f.displayFlight), ["LTM102", "LTM204", "LTM308"]);
  const encoded = encodeNativeBoardingDocument(state, state.boardingDocuments[0]!, fixture.referenceTime, "A00102030405060708090A0B0C0D0E0F");
  assert.equal(encoded.profile, "ltm-bcbp-v1"); assert.equal(encoded.rawPayload.slice(36, 39), "LTM");
  const decoder = new BoardingPassDecoder(); decoder.debug = false;
  const decoded = decoder.decode(encoded.rawPayload);
  assert.equal(decoded.boardingPassLegs[0]!.operatingCarrier, "LTM");
  assert.equal(decoded.boardingPassLegs[0]!.conditionalData!.airlineUse, "LTM1:A00102030405060708090A0B0C0D0E0F");
});


test("canonical LTM initialization rejects invalid carrier, locator and unencodable passenger facts before returning a candidate", () => {
  const valid = createInitialState(fixture, { runId: "retained-canonical", preset: "normal", operatingCarrier: "LTM" });
  const before = structuredClone(valid);
  assert.throws(() => createInitialState(fixture, { runId: "invalid-carrier", operatingCarrier: "L-TM" }), /INVALID_OPERATING_CARRIER/);
  const badLocator = structuredClone(fixture); badLocator.reservations[0]!.locator = "INVALID8";
  assert.throws(() => createInitialState(badLocator, { runId: "invalid-locator", operatingCarrier: "LTM" }), /PREVIEW_LOCATOR_INVALID/);
  const badPassenger = structuredClone(fixture); badPassenger.passengers[0]!.familyName = "Unencodable synthetic passenger name";
  assert.throws(() => createInitialState(badPassenger, { runId: "invalid-output", operatingCarrier: "LTM" }), /BCBP_FIELD_INVALID/);
  assert.deepEqual(valid, before);
});
