import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { scannerScanFrameSchema, scannerStateSchema, scannerRecoveryReplySchema, issuedPassSchema, scannerAttemptSchema } from "@airline/contracts/scanner";

const scanId = "44444444-4444-4444-8444-444444444444";
const armId = "55555555-5555-4555-8555-555555555555";
const operationId = "66666666-6666-4666-8666-666666666666";
const golden = JSON.parse(readFileSync(new URL("../fixtures/scanner/bcbp-golden.json", import.meta.url), "utf8"));
const issuedPass = {
  issuedReference: golden.lab[0].input.issuanceReference, profile: "lab-bcbp-v1",
  runId: "run-golden", passengerLegId: "pax-leg-golden", documentId: "pass-golden",
  documentRevision: 1, passenger: { id: "pax-golden", givenName: "Alpha", familyName: "DemoPax" },
  reservationLocator: "DEMO01", seat: "1A", issuedAt: "2024-02-28T00:00:00Z", rawPayload: golden.lab[0].rawPayload,
  flight: { id: "flight-golden", flightNumber: "0071", displayFlight: "LAB0071", originDate: "2024-02-29",
    departureStation: "JFK", arrivalStation: "LAX", scheduledDeparture: "2024-02-29T18:00:00Z", scheduledArrival: "2024-02-29T22:00:00Z",
    estimatedDeparture: "2024-02-29T18:00:00Z", estimatedArrival: "2024-02-29T22:00:00Z", gate: "G1", layoutId: "layout-golden", aircraftId: "aircraft-golden",
    mode: "boarding", revision: 1, readiness: { crewReady: true, gatePrepared: true, readerAcknowledged: true, aircraftAcknowledged: true } },
};

test("scanner transport retains exact raw bytes and rejects hidden passenger authority", () => {
  const input = { type: "scan", scanId, armId, rawPayload: "  malformed bytes  " };
  assert.deepEqual(scannerScanFrameSchema.parse(input), input);
  assert.equal(scannerScanFrameSchema.safeParse({ ...input, passengerLegId: "newest-passenger" }).success, false);
});

test("empty decoded input remains recordable as an admitted parsing rejection", () => {
  const frame = { type: "scan", scanId, armId, rawPayload: "" };
  assert.deepEqual(scannerScanFrameSchema.parse(frame), frame);
});

test("scanner state and recovery cannot label unconfirmed receipt or absence as safe new admission", () => {
  const state = { gateContextId: scanId, pairing: null, armVersion: 0, gateOnline: false, emulatorOnline: false, armed: false, armId: null, canScan: false, unresolvedScanId: null, reason: "Pair reader" };
  assert.deepEqual(scannerStateSchema.parse(state), state);
  assert.equal(scannerStateSchema.safeParse({ ...state, canScan: true }).success, false);
  const recovery = { admission: "not-received", scanId, fenced: true };
  assert.deepEqual(scannerRecoveryReplySchema.parse(recovery), recovery);
  assert.equal(scannerRecoveryReplySchema.safeParse({ ...recovery, fenced: false }).success, false);
});

test("an issued pass view must retain the reference encoded in its exact barcode payload", () => {
  assert.equal(issuedPassSchema.parse(issuedPass).rawPayload, golden.lab[0].rawPayload);
  assert.equal(issuedPassSchema.safeParse({ ...issuedPass, issuedReference: golden.lab[1].input.issuanceReference }).success, false);
});

test("Boarded requires the exact presented payload and original operation receipt", () => {
  const receipt = { schemaVersion: 1, runId: "run-golden", operationId, command: "boardPassenger", outcome: { status: "committed", code: "BOARDED", message: "Passenger boarded." }, committedCursor: { runId: "run-golden", sequence: 42 }, changes: { updates: [], tombstones: [] }, simulationTime: "2024-02-29T18:00:00Z", wallTime: "2024-02-29T18:00:00Z" };
  const attempt = { scanId, pairingId: scanId, armId, runId: "run-golden", tenantId: "tenant-golden", workspaceId: "workspace-golden", actorId: "actor-golden", workstationId: "gate-golden", readerId: "reader-golden", flightLegId: "flight-golden", readerBindingRevision: 1, rawPayload: golden.lab[0].rawPayload, admittedAt: "2024-02-29T18:00:00Z", status: "boarded", issuedPass, operationId, receipt, error: null };
  assert.deepEqual(scannerAttemptSchema.parse(attempt), attempt);
  assert.equal(scannerAttemptSchema.safeParse({ ...attempt, receipt: null }).success, false);
  assert.equal(scannerAttemptSchema.safeParse({ ...attempt, operationId: scanId }).success, false);
  assert.equal(scannerAttemptSchema.safeParse({ ...attempt, rawPayload: golden.lab[1].rawPayload }).success, false);
});
