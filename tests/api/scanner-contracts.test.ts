import assert from "node:assert/strict";
import test from "node:test";
import { scannerScanFrameSchema, scannerStateSchema, scannerRecoveryReplySchema } from "@airline/contracts/scanner";

const scanId = "44444444-4444-4444-8444-444444444444";
const armId = "55555555-5555-4555-8555-555555555555";

test("scanner transport retains exact raw bytes and rejects hidden passenger authority", () => {
  const input = { type: "scan", scanId, armId, rawPayload: "  malformed bytes  " };
  assert.deepEqual(scannerScanFrameSchema.parse(input), input);
  assert.equal(scannerScanFrameSchema.safeParse({ ...input, passengerLegId: "newest-passenger" }).success, false);
});

test("scanner state and recovery cannot label unconfirmed receipt or absence as safe new admission", () => {
  const state = { gateContextId: scanId, pairing: null, gateOnline: false, emulatorOnline: false, armed: false, armId: null, canScan: false, unresolvedScanId: null, reason: "Pair reader" };
  assert.deepEqual(scannerStateSchema.parse(state), state);
  assert.equal(scannerStateSchema.safeParse({ ...state, canScan: true }).success, false);
  const recovery = { admission: "not-received", scanId, fenced: true };
  assert.deepEqual(scannerRecoveryReplySchema.parse(recovery), recovery);
  assert.equal(scannerRecoveryReplySchema.safeParse({ ...recovery, fenced: false }).success, false);
});
