import { test } from "node:test";
import assert from "node:assert/strict";
import { countdown, gateTimeline, type GateTimelineInput } from "../../apps/platform-ui/src/modules/gate/timeline";

const departure = Date.parse("2026-10-04T18:00:00Z"), minute = 60_000;
const clock = (instant: number) => new Date(instant).toISOString().slice(11, 16);
const at = (minutesBefore: number, patch: Partial<GateTimelineInput> = {}): GateTimelineInput => ({ now: departure - minutesBefore * minute, departure, mode: "preparation", readerBound: true, acknowledged: 0, crewReady: true, toBoard: 4, bagsNotLoaded: 0, clock, ...patch });
const states = (input: GateTimelineInput) => Object.fromEntries(gateTimeline(input).tasks.map(task => [task.id, task.state]));

test("the timeline always lists the six tasks in order", () => {
  assert.deepEqual(gateTimeline(at(60)).tasks.map(task => task.label), ["Prepare gate", "Start boarding", "Board passengers", "Pause boarding", "Reconcile", "Close out flight"]);
});

test("before boarding opens the agent prepares the gate and the clock gates the rest", () => {
  const early = gateTimeline(at(60));
  assert.deepEqual(states(at(60)), { prepare: "current", start: "waiting", board: "upcoming", pause: "upcoming", reconcile: "waiting", closeout: "upcoming" });
  assert.equal(early.current?.id, "prepare");
  assert.match(early.current!.detail, /0 of 3/);
  assert.deepEqual(early.next, { label: "Boarding opens", at: departure - 30 * minute });
  const prepared = gateTimeline(at(60, { acknowledged: 3 }));
  assert.equal(prepared.current?.id, "start");
  assert.equal(prepared.current?.state, "waiting");
  assert.equal(prepared.current?.detail, "Boarding opens at 17:30.");
});

test("a desk without its reader at the gate is blocked with the reason", () => {
  const timeline = gateTimeline(at(60, { readerBound: false }));
  assert.equal(timeline.current?.id, "prepare");
  assert.equal(timeline.current?.state, "blocked");
  assert.match(timeline.current!.detail, /reader is not at this gate/);
});

test("inside the boarding window the next step follows readiness, crew and mode", () => {
  assert.equal(gateTimeline(at(20)).current?.id, "prepare");
  assert.equal(states(at(20)).start, "upcoming");
  assert.equal(gateTimeline(at(20, { acknowledged: 3 })).current?.id, "start");
  assert.equal(states(at(20, { acknowledged: 3 })).start, "current");
  const noCrew = gateTimeline(at(20, { acknowledged: 3, crewReady: false }));
  assert.equal(noCrew.current?.state, "blocked");
  assert.match(noCrew.current!.detail, /Crew readiness/);
  const boarding = gateTimeline(at(20, { acknowledged: 3, mode: "boarding" }));
  assert.equal(boarding.current?.id, "board");
  assert.match(boarding.current!.detail, /4 passengers to board\. Boarding closes at 17:55\./);
  assert.deepEqual(boarding.next, { label: "Boarding closes", at: departure - 5 * minute });
  assert.equal(states(at(20, { acknowledged: 3, mode: "boarding" })).pause, "upcoming");
});

test("a paused flight with passengers left says how to continue", () => {
  const paused = gateTimeline(at(20, { acknowledged: 3, mode: "paused", toBoard: 2 }));
  assert.equal(paused.current?.id, "board");
  assert.equal(paused.current?.state, "blocked");
  assert.match(paused.current!.detail, /Start boarding again/);
});

test("when everyone is on board the next step is to pause, then to wait for closeout time", () => {
  const all = gateTimeline(at(15, { acknowledged: 3, mode: "boarding", toBoard: 0 }));
  assert.equal(all.current?.id, "pause");
  assert.equal(states(at(15, { acknowledged: 3, mode: "boarding", toBoard: 0 })).board, "done");
  const paused = gateTimeline(at(15, { acknowledged: 3, mode: "paused", toBoard: 0 }));
  assert.equal(paused.current?.id, "reconcile");
  assert.equal(paused.current?.state, "waiting");
  assert.equal(paused.current?.detail, "Closeout opens at 17:55.");
});

test("at closeout time outstanding passengers and bags block reconciliation by name", () => {
  const open = gateTimeline(at(4, { acknowledged: 3, mode: "paused", toBoard: 1, bagsNotLoaded: 2 }));
  assert.equal(open.current?.id, "reconcile");
  assert.equal(open.current?.state, "blocked");
  assert.equal(open.current?.detail, "1 passenger not boarded · 2 bags not loaded. Account for each before closeout.");
  assert.equal(states(at(4, { acknowledged: 3, mode: "paused", toBoard: 1 })).closeout, "upcoming");
  assert.equal(open.next, null);
});

test("closeout is the last task and needs boarding paused", () => {
  const stillBoarding = gateTimeline(at(4, { acknowledged: 3, mode: "boarding", toBoard: 0 }));
  assert.equal(stillBoarding.current?.id, "pause");
  assert.equal(states(at(4, { acknowledged: 3, mode: "boarding", toBoard: 0 })).closeout, "blocked");
  const ready = gateTimeline(at(4, { acknowledged: 3, mode: "paused", toBoard: 0 }));
  assert.equal(ready.current?.id, "closeout");
  assert.equal(ready.current?.state, "current");
  const closed = gateTimeline(at(2, { acknowledged: 3, mode: "closed", toBoard: 0 }));
  assert.equal(closed.current, null);
  assert.ok(closed.tasks.every(task => task.state === "done"));
});

test("a flight that never boarded goes to closeout after the window", () => {
  const missed = gateTimeline(at(4, { toBoard: 0 }));
  assert.equal(states(at(4, { toBoard: 0 })).start, "blocked");
  assert.equal(missed.tasks.find(task => task.id === "start")!.detail, "Boarding closed at 17:55. Go to Closeout.");
  // The service checks gate readiness at closeout, so preparing the gate is still the next step.
  assert.equal(missed.current?.id, "prepare");
  assert.equal(states(at(4, { toBoard: 0 })).closeout, "blocked");
  assert.equal(gateTimeline(at(4, { toBoard: 0, acknowledged: 3 })).current?.id, "closeout");
});

test("the countdown rounds up and never reads zero early", () => {
  assert.equal(countdown(0, 12 * minute), "in 12 min");
  assert.equal(countdown(0, 12 * minute + 1), "in 13 min");
  assert.equal(countdown(0, 65 * minute), "in 1 h 05 min");
  assert.equal(countdown(0, 0), "now");
  assert.equal(countdown(5, 0), "now");
});

test("a desk that joins after boarding started prepares before it scans", () => {
  const late = gateTimeline(at(20, { mode: "boarding", acknowledged: 0, readerBound: false }));
  assert.equal(late.current?.id, "prepare");
  assert.equal(late.current?.state, "blocked");
  const bound = gateTimeline(at(20, { mode: "boarding", acknowledged: 1 }));
  assert.equal(bound.current?.id, "prepare");
  assert.match(bound.current!.detail, /at this desk\. 1 of 3 done/);
  assert.equal(bound.tasks.find(task => task.id === "board")!.state, "upcoming");
  assert.deepEqual(gateTimeline(at(20, { acknowledged: 3 })).next, { label: "Boarding closes", at: departure - 5 * minute });
});
