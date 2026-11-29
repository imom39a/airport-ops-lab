import { test } from "node:test";
import assert from "node:assert/strict";
import type { OperationalHistoryEntry } from "@airline/contracts";
import { ssrCodes } from "../../apps/platform-ui/src/modules/passenger-desk/ssr";
import { agentVisible, historyAction, historyActor, historyResult } from "../../apps/platform-ui/src/modules/passenger-desk/history-wording";
import { activityActor } from "../../apps/platform-ui/src/runtime/history-wording";
import { scanNextStep, scanPassengerLine, scanTitle } from "../../apps/platform-ui/src/modules/gate/scan-next-step";
import { outputLabel, resultLabel } from "../../apps/platform-ui/src/modules/passenger-desk/result-wording";

const entry = (patch: Partial<OperationalHistoryEntry>): OperationalHistoryEntry => ({
  operationId: "operation-1", sequence: 1, command: "checkIn", actorId: "actor-1", actorKind: "employee", workstationId: "desk-1",
  simulationTime: "2026-10-04T17:15:00Z", wallTime: "2026-11-23T13:24:36.750Z", outcome: { status: "committed", code: "OK", message: "Operation completed." }, facts: [], ...patch,
});

test("the SSR cell shows each recorded code and never invents a wheelchair request", () => {
  assert.equal(ssrCodes(["BLND", "WCHR"]), "BLND, WCHR");
  assert.equal(ssrCodes([{ code: "DEAF", note: "synthetic" }]), "DEAF");
  assert.equal(ssrCodes([]), "—");
  assert.equal(ssrCodes(undefined), "—");
  // An unrecognized record still shows that a request exists.
  assert.equal(ssrCodes([{ kind: 7 }, "", null]), "SSR, SSR, SSR");
});

test("agent history words each action plainly and keeps identifiers out", () => {
  const facts = [{ label: "Traveller", value: "Maya Rios" }, { label: "PNR", value: "D8RS5C" }];
  assert.equal(historyAction(entry({ command: "checkIn", facts })), "Checked in Maya Rios");
  assert.equal(historyAction(entry({ command: "assignSeat", facts: [...facts, { label: "Seat", value: "14C" }] })), "Seat 14C assigned to Maya Rios");
  assert.equal(historyAction(entry({ command: "acceptBag", facts: [...facts, { label: "Bag tag", value: "9000000002" }, { label: "Bag", value: "bag-pax-002-leg-102" }, { label: "Weight kg", value: "18" }] })), "Bag accepted for Maya Rios · tag 9000000002 · 18 kg");
  assert.equal(historyAction(entry({ command: "reprintDocument", facts: [...facts, { label: "Bag tag", value: "9000000002" }, { label: "Output job", value: "print-a6a395ff" }] })), "Bag tag 9000000002 reprinted for Maya Rios");
  assert.equal(historyAction(entry({ command: "printDocument", facts })), "Boarding pass printed for Maya Rios");
  assert.equal(historyAction(entry({ command: "resolveHold", facts })), "Review hold resolved for Maya Rios");
  // A command with no dedicated wording is still words, not an identifier.
  assert.equal(historyAction(entry({ command: "acknowledgeReadiness" })), "Gate readiness check done");
  assert.equal(historyAction(entry({ command: "bindReader" })), "Reader set to this gate");
  assert.equal(historyAction(entry({ command: "observeFlightMovement" })), "Observe flight movement");
  for (const text of [historyAction(entry({ command: "acceptBag", facts: [...facts, { label: "Bag", value: "bag-pax-002-leg-102" }, { label: "Output job", value: "print-a6a395ff" }] }))]) assert.doesNotMatch(text, /bag-pax|print-a6/);
});

test("device completions fold into the agent's print request unless the print failed", () => {
  const done = entry({ command: "completePrintJob", actorKind: "device", actorId: "internal:work-print-1:0", facts: [{ label: "Output state", value: "succeeded" }] });
  const failed = entry({ command: "completePrintJob", actorKind: "device", actorId: "internal:work-print-1:0", facts: [{ label: "Traveller", value: "Maya Rios" }, { label: "Output state", value: "failed" }] });
  assert.equal(agentVisible(done), false);
  assert.equal(agentVisible(failed), true);
  assert.equal(historyAction(failed), "Boarding pass print failed for Maya Rios");
  assert.equal(agentVisible(entry({ command: "checkIn" })), true);
});

test("history names who acted and the result without identifiers", () => {
  assert.equal(historyActor(entry({ actorId: "actor-1" }), "actor-1"), "You");
  assert.equal(historyActor(entry({ actorId: "actor-2" }), "actor-1"), "Another agent");
  assert.equal(historyActor(entry({ actorId: "agent-9", actorKind: "agent" }), "actor-1"), "AI agent");
  assert.equal(historyActor(entry({ actorId: "internal:x", actorKind: "simulator" }), "actor-1"), "System");
  assert.deepEqual(historyResult(entry({})), { label: "Done", tone: "success", detail: null });
  assert.deepEqual(historyResult(entry({ outcome: { status: "rejected", code: "SEAT_REQUIRED", message: "Assign a compatible seat first." } })), { label: "Not done", tone: "warning", detail: "Assign a compatible seat first." });
  assert.equal(historyResult(entry({ outcome: { status: "pending", code: "PENDING", message: "Pending." } })).label, "Not confirmed");
});

test("a scan that did not board always has a next step", () => {
  assert.equal(scanNextStep(undefined), null);
  assert.equal(scanNextStep("OK"), null);
  assert.match(scanNextStep("WRONG_FLIGHT")!, /gate shown on their pass/);
  assert.match(scanNextStep("DOCUMENT_OUTDATED")!, /new boarding pass/);
  assert.match(scanNextStep("ELIGIBILITY_HOLD")!, /resolve the hold/);
  assert.match(scanNextStep("ALREADY_BOARDED")!, /No action needed/);
  assert.match(scanNextStep("SOME_NEW_CODE")!, /Select the passenger/);
});

test("an agent result names its outcome and never reads Completed or Output required", () => {
  assert.equal(resultLabel("Completed", "checkIn", false), "Checked in");
  assert.equal(resultLabel("Completed", "seat", false), "Seat assigned");
  assert.equal(resultLabel("Completed", "hold", false), "Hold resolved");
  assert.equal(resultLabel("Recording", "checkIn", false), "Checking in");
  assert.equal(resultLabel("Unconfirmed", "seat", false), "Not confirmed");
  assert.equal(resultLabel("Not attempted", "checkIn", false), "Not sent");
  assert.equal(resultLabel("Review required", "hold", false), "Not done");
  // Developer mode keeps the stored status.
  assert.equal(resultLabel("Completed", "checkIn", true), "Completed");
  const states = ["fixture-delivered", "issued", "pending", "failed", "succeeded"] as const;
  assert.deepEqual(states.map(state => outputLabel(state, false)), ["Printed", "Not printed", "Printing", "Print failed", "Printed"]);
  for (const state of states) assert.doesNotMatch(outputLabel(state, false), /Completed|Output/);
  assert.equal(outputLabel("issued", true), "Output required");
});

test("a pass that matches nobody gets one heading, one message and no passenger line", () => {
  assert.equal(scanTitle("INVALID_DOCUMENT"), "Not a valid boarding pass");
  assert.equal(scanTitle("WRONG_FLIGHT"), null);
  assert.match(scanNextStep("INVALID_DOCUMENT")!, /current boarding pass/);
  assert.equal(scanPassengerLine({ name: "Traveller" }, "INVALID_DOCUMENT"), null);
  assert.equal(scanPassengerLine({ name: "Traveller" }, "REJECTED"), null);
  assert.equal(scanPassengerLine(null, "OK"), null);
  assert.equal(scanPassengerLine({ name: "Maya Rios", seat: "14C" }, "OK"), "Maya Rios · seat 14C");
  assert.equal(scanPassengerLine({ name: "Maya Rios", seat: null }, "SEAT_REQUIRED"), "Maya Rios · no seat");
});

test("activity names the operator, another desk, the simulation and AI", () => {
  assert.equal(activityActor(entry({ actorId: "actor-1" }), "actor-1"), "You");
  assert.equal(activityActor(entry({ actorId: "actor-2" }), "actor-1"), "Another desk");
  assert.equal(activityActor(entry({ actorId: "internal:x", actorKind: "simulator" }), "actor-1"), "Simulated agent");
  assert.equal(activityActor(entry({ actorId: "agent-9", actorKind: "agent" }), "actor-1"), "AI");
  assert.equal(activityActor(entry({ actorId: "ramp-1", actorKind: "ramp" }), "actor-1"), "Ramp");
});
