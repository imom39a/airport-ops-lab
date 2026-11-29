/**
 * Gate work as one ordered, timed sequence that ends in closeout.
 * It holds only work the platform implements. The service still decides every command.
 */
export type GateTaskId = "prepare" | "start" | "board" | "pause" | "reconcile" | "closeout";
/** done: finished. current: do this now. waiting: opens at a time. blocked: cannot proceed, with a reason. upcoming: not yet reachable. */
export type GateTaskState = "done" | "current" | "waiting" | "blocked" | "upcoming";
export interface GateTimelineTask { id: GateTaskId; label: string; state: GateTaskState; /** One plain sentence: what to do, what it waits for, or why it is blocked. */ detail: string; /** The instant this task opens, when it is time-gated. */ opensAt?: number }
export interface GateTimelineInput {
  /** Simulation time now, in milliseconds. */
  now: number;
  /** Estimated departure, in milliseconds. */
  departure: number;
  mode: "preparation" | "boarding" | "paused" | "closed";
  readerBound: boolean;
  /** Readiness acknowledgements made at this desk, 0 to 3. */
  acknowledged: number;
  crewReady: boolean;
  /** Checked-in passengers who are not boarded. */
  toBoard: number;
  /** Checked bags that are not loaded. */
  bagsNotLoaded: number;
  /** Formats an instant as station time, for example "13:30". */
  clock: (instant: number) => string;
}
export interface GateTimeline { tasks: GateTimelineTask[]; /** The task the band names. Null when the flight is closed. */ current: GateTimelineTask | null; /** The next time gate, for the countdown. */ next: { label: string; at: number } | null }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function gateTimeline(input: GateTimelineInput): GateTimeline {
  const { now, departure, mode, readerBound, acknowledged, crewReady, toBoard, bagsNotLoaded, clock } = input;
  const opens = departure - 30 * 60_000, closes = departure - 5 * 60_000;
  const closed = mode === "closed", started = mode === "boarding" || mode === "paused" || closed;
  const prepared = readerBound && acknowledged >= 3;
  const outstanding = [toBoard ? plural(toBoard, "passenger not boarded", "passengers not boarded") : null, bagsNotLoaded ? plural(bagsNotLoaded, "bag not loaded", "bags not loaded") : null].filter(Boolean).join(" · ");
  const reconciled = closed || now >= closes && !toBoard && !bagsNotLoaded;
  const tasks: GateTimelineTask[] = [];

  // Readiness belongs to each desk. A desk that joins after boarding started still prepares before it scans.
  tasks.push(prepared || closed
    ? { id: "prepare", label: "Prepare gate", state: "done", detail: "Gate, aircraft and reader are acknowledged." }
    : !readerBound
      ? { id: "prepare", label: "Prepare gate", state: "blocked", detail: "This desk's reader is not at this gate." }
      : { id: "prepare", label: "Prepare gate", state: "current", detail: `Acknowledge the gate, aircraft and reader${started ? " at this desk" : ""}. ${acknowledged} of 3 done.` });

  tasks.push(started
    ? { id: "start", label: "Start boarding", state: "done", detail: "Boarding was started." }
    : now >= closes
      ? { id: "start", label: "Start boarding", state: "blocked", detail: `Boarding closed at ${clock(closes)}. Go to Closeout.`, opensAt: opens }
      : now < opens
        ? { id: "start", label: "Start boarding", state: "waiting", detail: `Boarding opens at ${clock(opens)}.`, opensAt: opens }
        : !prepared
          ? { id: "start", label: "Start boarding", state: "upcoming", detail: "Prepare the gate first.", opensAt: opens }
          : !crewReady
            ? { id: "start", label: "Start boarding", state: "blocked", detail: "Crew readiness is not confirmed.", opensAt: opens }
            : { id: "start", label: "Start boarding", state: "current", detail: "Start boarding when the gate is ready.", opensAt: opens });

  const boardingOver = closed || now >= closes || started && !toBoard;
  tasks.push(started && boardingOver
    ? { id: "board", label: "Board passengers", state: "done", detail: toBoard ? `Boarding closed at ${clock(closes)}. ${plural(toBoard, "passenger", "passengers")} did not board.` : "Every checked-in passenger is on board." }
    : mode === "boarding" && !prepared
      ? { id: "board", label: "Board passengers", state: "upcoming", detail: `Boarding is open. Prepare this desk before you scan. ${plural(toBoard, "passenger", "passengers")} to board.` }
    : mode === "boarding"
      ? { id: "board", label: "Board passengers", state: "current", detail: `Scan each boarding pass. ${plural(toBoard, "passenger", "passengers")} to board. Boarding closes at ${clock(closes)}.` }
      : mode === "paused"
        ? { id: "board", label: "Board passengers", state: "blocked", detail: `Boarding is paused. Start boarding again to continue. ${plural(toBoard, "passenger", "passengers")} to board.` }
        : { id: "board", label: "Board passengers", state: "upcoming", detail: "Opens when boarding starts." });

  tasks.push(mode === "paused" || closed
    ? { id: "pause", label: "Pause boarding", state: "done", detail: "Boarding is paused." }
    : mode === "boarding"
      ? { id: "pause", label: "Pause boarding", state: boardingOver ? "current" : "upcoming", detail: boardingOver ? "Pause boarding before closeout." : "Available at any time during boarding." }
      : { id: "pause", label: "Pause boarding", state: "upcoming", detail: now >= closes ? "Boarding was not started." : "Available at any time during boarding." });
  // A flight that never boarded has nothing to pause. Closeout does not wait for it.
  const pauseSettled = mode !== "boarding";

  tasks.push(reconciled
    ? { id: "reconcile", label: "Reconcile", state: "done", detail: "Every checked-in passenger and checked bag is accounted for." }
    : now < closes
      ? { id: "reconcile", label: "Reconcile", state: "waiting", detail: `Closeout opens at ${clock(closes)}.`, opensAt: closes }
      : { id: "reconcile", label: "Reconcile", state: "blocked", detail: `${outstanding}. Account for each before closeout.`, opensAt: closes });

  tasks.push(closed
    ? { id: "closeout", label: "Close out flight", state: "done", detail: "The flight is closed." }
    : !reconciled
      ? { id: "closeout", label: "Close out flight", state: "upcoming", detail: "Opens when reconciliation is done.", opensAt: closes }
      : !pauseSettled
        ? { id: "closeout", label: "Close out flight", state: "blocked", detail: "Pause boarding first.", opensAt: closes }
        // The service checks gate readiness at closeout, also for a flight that never boarded.
        : !prepared
          ? { id: "closeout", label: "Close out flight", state: "blocked", detail: "Prepare the gate first.", opensAt: closes }
        : { id: "closeout", label: "Close out flight", state: "current", detail: "Close out the flight.", opensAt: closes });

  // The band names the first task that needs the agent or the clock. Pause is named only when it is the next step.
  const current = closed ? null : tasks.find(task => task.state === "current") ?? tasks.find(task => task.state === "blocked" || task.state === "waiting") ?? null;
  const next = closed ? null : now < opens ? { label: "Boarding opens", at: opens } : now < closes ? { label: "Boarding closes", at: closes } : null;
  return { tasks, current, next };
}

export { countdown } from "../../platform/countdown";
