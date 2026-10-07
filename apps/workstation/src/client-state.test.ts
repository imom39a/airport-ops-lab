import { test } from "node:test";
import assert from "node:assert/strict";
import {
  installSnapshot,
  applyTransaction,
  mergeReceipt,
} from "@airline/operational-client";
import type { Snapshot, Receipt, JournalEvent } from "@airline/contracts";
const leg = {
  id: "p",
  passengerId: "passenger",
  segmentId: "segment",
  couponId: "coupon",
  flightLegId: "flight",
  seat: null,
  accepted: false,
  boarded: false,
  hold: null,
  boardingDocumentId: null,
  revision: 1,
};
const document = {
  id: "doc",
  passengerLegId: "p",
  revision: 1,
  seat: "20A",
  token: "SIM:r:doc:1",
  outputState: "issued",
  synthetic: true,
};
const base = {
  schemaVersion: 1,
  runId: "r",
  cursor: { runId: "r", sequence: 2 },
  clock: { state: "paused", simulationTime: "2026-10-04T17:15:00Z", speed: 4 },
  run: { id: "r", status: "active", kind: "visitor", preset: "normal" },
  state: {
    runId: "r",
    seed: 246104,
    versions: {
      fixtureId: "v",
      policyId: "v",
      generatorVersion: "v",
      programId: "v",
    },
    stations: [],
    layouts: [],
    flights: [],
    reservations: [],
    passengers: [],
    segments: [],
    coupons: [],
    passengerLegs: [leg],
    boardingDocuments: [document],
    bags: [],
    devices: [],
    seats: [],
    printJobs: [],
    readiness: [],
    workstations: [],
    audit: [],
  },
} as unknown as Snapshot;
const event = (
  sequence: number,
  entity: any,
  collection = "boardingDocuments",
) =>
  ({
    schemaVersion: 1,
    runId: "r",
    sequence,
    simulationTime: base.clock.simulationTime,
    wallTime: base.clock.simulationTime,
    operationId: "op",
    type: "operation.committed",
    changes: {
      updates: [
        {
          collection,
          entity:
            collection === "passengerLegs"
              ? { ...leg, ...entity }
              : { ...document, ...entity },
        },
      ],
      tombstones: [],
    },
  }) as unknown as JournalEvent;
const receipt = (sequence: number, entity: any) =>
  ({
    schemaVersion: 1,
    runId: "r",
    operationId: "bcdf11bf-80c4-48fe-8b1b-4f91c78c1df0",
    command: "printDocument",
    outcome: { status: "committed", code: "COMPLETED", message: "Completed" },
    simulationTime: base.clock.simulationTime,
    wallTime: base.clock.simulationTime,
    committedCursor: { runId: "r", sequence },
    changes: {
      updates: [
        { collection: "boardingDocuments", entity: { ...document, ...entity } },
      ],
      tombstones: [],
    },
  }) as unknown as Receipt;
test("a fast receipt cannot skip another desk or regress same-revision output", () => {
  const reply = receipt(5, { outputState: "succeeded" });
  let view = mergeReceipt(installSnapshot(base), reply);
  assert.equal(view.appliedSequence, 2);
  view = applyTransaction(
    view,
    event(3, { id: "doc", revision: 1, outputState: "pending" }),
  ).view;
  assert.equal(
    view.snapshot.state.boardingDocuments[0].outputState,
    "succeeded",
  );
  view = applyTransaction(
    view,
    event(4, { id: "other", revision: 2, accepted: true }, "passengerLegs"),
  ).view;
  assert.equal(view.snapshot.state.passengerLegs.length, 2);
  assert.equal(
    view.snapshot.state.boardingDocuments[0].outputState,
    "succeeded",
  );
  view = applyTransaction(
    view,
    event(5, { id: "doc", revision: 1, outputState: "succeeded" }),
  ).view;
  assert.equal(view.appliedSequence, 5);
  assert.equal(
    view.snapshot.state.boardingDocuments[0].outputState,
    "succeeded",
  );
});
test("duplicates cannot inflate records; gaps, bad revisions and changed generations resync", () => {
  const view = installSnapshot(base);
  assert.equal(
    applyTransaction(view, event(2, { id: "other", revision: 1 })).resync,
    false,
  );
  for (const e of [
    event(4, { id: "doc", revision: 1 }),
    { ...event(3, { id: "doc", revision: 1 }), schemaVersion: 2 },
    { ...event(3, { id: "doc", revision: 1 }), runId: "new" },
    event(3, { id: "doc", revision: 0 }),
  ])
    assert.equal(applyTransaction(view, e as JournalEvent).resync, true);
});
test("tombstones from older delivery cannot remove a newer receipt entity", () => {
  const r = receipt(4, { revision: 2, outputState: "issued" });
  const view = mergeReceipt(installSnapshot(base), r);
  const next = applyTransaction(view, {
    ...event(3, { id: "other", revision: 1 }),
    changes: {
      updates: [],
      tombstones: [{ collection: "boardingDocuments", id: "doc" }],
    },
  });
  assert.equal(next.view.snapshot.state.boardingDocuments.length, 1);
});

test("a new transaction cannot move an entity revision or simulation clock backwards", () => {
  let view = installSnapshot(base);
  view = applyTransaction(view, event(3, { revision: 2 })).view;
  assert.equal(applyTransaction(view, event(4, { revision: 1 })).resync, true);
  assert.equal(
    applyTransaction(view, {
      ...event(4, { revision: 2 }),
      clock: { ...base.clock, simulationTime: "2026-10-04T17:14:00Z" },
    }).resync,
    true,
  );
});
test("a rejected seat race refreshes affected context while retaining the delivery cursor", () => {
  const rejected = {
    ...receipt(5, {}),
    outcome: {
      status: "rejected" as const,
      code: "STALE_CONTEXT",
      message: "Choose another seat.",
      context: { passengerLegs: [{ ...leg, revision: 2, seat: "20B" }] },
    },
    changes: { updates: [], tombstones: [] },
  };
  const view = mergeReceipt(installSnapshot(base), rejected);
  assert.equal(view.appliedSequence, 2);
  assert.equal(view.snapshot.state.passengerLegs[0].seat, "20B");
});

import { connectionFreshness } from "@airline/operational-client";
import {
  reconcilePartyReceipt,
  boardingFeedback,
  type PartyResult,
} from "@airline/operational-client";
test("a new connection cannot reuse the previous head to claim current state", () => {
  assert.equal(connectionFreshness(false, 5, 5), "Reconnecting");
  assert.equal(connectionFreshness(true, 5, 7), "Catching up");
  assert.equal(connectionFreshness(true, 7, 7), "Current");
});
test("resolving an original party operation updates only its row and retains unattempted travellers", () => {
  const rows: PartyResult[] = [
    {
      passengerLegId: "p",
      name: "Maya",
      operationId: "original",
      status: "Unconfirmed",
      message: "Resolve original",
    },
    {
      passengerLegId: "second",
      name: "Noah",
      status: "Not attempted",
      message: "Not yet attempted",
    },
  ];
  const resolved = {
    ...receipt(5, leg),
    command: "checkIn",
    operationId: "original",
  } as Receipt;
  const updated = reconcilePartyReceipt(rows, resolved);
  assert.equal(updated[0]!.status, "Completed");
  assert.deepEqual(updated[1], rows[1]);
  assert.deepEqual(reconcilePartyReceipt(updated, resolved), updated);
  assert.deepEqual(
    reconcilePartyReceipt(rows, { ...resolved, operationId: "other" }),
    rows,
  );
});
test("recovered boarding feedback uses original identity and cannot cross run generations", () => {
  const state = structuredClone(base.state);
  state.passengerLegs[0]!.seat = "20A";
  state.passengers = [
    {
      id: "passenger",
      reservationId: "pnr",
      givenName: "Maya",
      familyName: "Rios",
      type: "adult",
      synthetic: true,
      ssrs: [],
    },
  ];
  const resolved = {
    ...receipt(5, leg),
    command: "boardPassenger",
    operationId: "original-scan",
  } as Receipt;
  const operation = {
    envelope: {
      operationId: "original-scan",
      command: "boardPassenger",
      workstationId: "desk",
      expected: {},
      payload: { flightLegId: "f", token: "SIM:r:doc:1" },
    },
    receipt: resolved,
  } as Parameters<typeof boardingFeedback>[0];
  const feedback = boardingFeedback(operation, state);
  assert.equal(feedback?.operationId, "original-scan");
  assert.equal(feedback?.name, "Maya Rios");
  assert.equal(feedback?.seat, "20A");
  assert.equal(
    boardingFeedback(operation, { ...state, runId: "replacement" }),
    null,
  );
});

import {
  refreshHistory,
  appendHistory,
  HistoryLifetime,
  type HistoryPage,
} from "@airline/operational-client";
import type { OperationalHistoryEntry } from "@airline/contracts";
const historyEntry = (sequence: number): OperationalHistoryEntry => ({
  operationId: `op-${sequence}`,
  sequence,
  command: "checkIn",
  actorId: "agent",
  actorKind: "employee",
  workstationId: "desk",
  simulationTime: base.clock.simulationTime,
  wallTime: base.clock.simulationTime,
  outcome: { status: "committed", code: "OK", message: "Completed" },
  facts: [],
});
test("a disjoint history head keeps loaded rows and restores the paging boundary across the missing middle", () => {
  const previous: HistoryPage = {
    entries: [historyEntry(100), historyEntry(99), historyEntry(20)],
    nextBefore: 20,
  };
  const head: HistoryPage = {
    entries: [historyEntry(300), historyEntry(299)],
    nextBefore: 299,
  };
  const refreshed = refreshHistory(previous, head);
  assert.deepEqual(
    refreshed.entries.map((e) => e.sequence),
    [300, 299, 100, 99, 20],
  );
  assert.equal(refreshed.nextBefore, 299);
  const bridging = appendHistory(
    refreshed,
    { entries: [historyEntry(100), historyEntry(200)], nextBefore: 100 },
    299,
  );
  assert.deepEqual(
    bridging.entries.map((e) => e.sequence),
    [300, 299, 200, 100, 99, 20],
  );
  assert.equal(bridging.nextBefore, 100);
  const overlapping = refreshHistory(bridging, {
    entries: [historyEntry(301), historyEntry(300)],
    nextBefore: 300,
  });
  assert.equal(overlapping.nextBefore, 100);
  // A delayed older page cannot overwrite a newer head's gap boundary.
  const late = appendHistory(
    refreshed,
    { entries: [historyEntry(19)], nextBefore: 19 },
    20,
  );
  assert.equal(late.nextBefore, 299);
});
test("history request lifetimes reject success, error and completion after scope change or unmount", () => {
  const old = new HistoryLifetime("run:pnr-a");
  const next = new HistoryLifetime("run:pnr-b");
  assert.equal(old.accepts(old, "run:pnr-a"), true);
  assert.equal(old.accepts(old, "run:pnr-b"), false);
  assert.equal(old.accepts(next, "run:pnr-b"), false);
  old.close();
  assert.equal(old.accepts(old, "run:pnr-a"), false);
  next.close();
  assert.equal(next.accepts(next, "run:pnr-b"), false);
});
test("foreign-run and forged scan tokens do not identify a local fixture passenger", () => {
  const state = structuredClone(base.state);
  state.passengerLegs[0]!.seat = "20A";
  state.passengers = [
    {
      id: "passenger",
      reservationId: "pnr",
      givenName: "Maya",
      familyName: "Rios",
      type: "adult",
      synthetic: true,
      ssrs: [],
    },
  ];
  for (const token of [
    "SIM:foreign:doc:1",
    "FORGED:r:doc:1",
    "SIM:r:doc",
    "SIM:r:doc:invalid",
    "SIM:r:doc:999",
    "SIM:r:doc:0",
    "SIM:r:doc:01",
    "SIM:r:doc:9007199254740993",
  ]) {
    const operation = {
      envelope: {
        operationId: "bad-scan",
        command: "boardPassenger",
        workstationId: "desk",
        expected: {},
        payload: { flightLegId: "f", token },
      },
      receipt: {
        ...receipt(5, leg),
        command: "boardPassenger",
        outcome: {
          status: "rejected",
          code: "INVALID_DOCUMENT",
          message: "Use a current pass.",
        },
      },
    } as Parameters<typeof boardingFeedback>[0];
    const feedback = boardingFeedback(operation, state);
    assert.equal(feedback?.name, "Traveller");
    assert.equal(feedback?.seat, undefined);
    assert.equal(feedback?.code, "INVALID_DOCUMENT");
  }
});

test("a real older issued pass remains attributable while its revision is outdated", () => {
  const state = structuredClone(base.state);
  state.passengerLegs[0]!.seat = "20B";
  state.boardingDocuments[0] = {
    ...state.boardingDocuments[0]!,
    revision: 2,
    seat: "20B",
    token: "SIM:r:doc:2",
  };
  state.passengers = [
    {
      id: "passenger",
      reservationId: "pnr",
      givenName: "Maya",
      familyName: "Rios",
      type: "adult",
      synthetic: true,
      ssrs: [],
    },
  ];
  const operation = {
    envelope: {
      operationId: "old-scan",
      command: "boardPassenger",
      workstationId: "desk",
      expected: {},
      payload: { flightLegId: "f", token: "SIM:r:doc:1" },
    },
    receipt: {
      ...receipt(5, leg),
      operationId: "old-scan",
      command: "boardPassenger",
      outcome: {
        status: "rejected",
        code: "DOCUMENT_OUTDATED",
        message: "Output the revised pass.",
      },
    },
  } as Parameters<typeof boardingFeedback>[0];
  const feedback = boardingFeedback(operation, state);
  assert.equal(feedback?.name, "Maya Rios");
  assert.equal(feedback?.code, "DOCUMENT_OUTDATED");
  assert.equal(feedback?.operationId, "old-scan");
});
