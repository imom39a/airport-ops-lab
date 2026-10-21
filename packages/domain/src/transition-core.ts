import {
  parseCommand,
  type CommandEnvelope,
  type OperationalState,
  type Outcome,
  type WorkIntent,
  type PassengerLeg,
  type Flight,
  type Device,
  type BoardingDocument,
  type Bag,
  type PrintJob
} from "@airline/contracts";
import { type TransitionContext, type TransitionResult, windows, currentReadiness, reconciliation, FLIGHT_MOVEMENT_SEQUENCE, diff, reject, Rejection, resolveSyntheticHold } from "./transition-support.ts";
import { validateInvariants, type GraphInspection } from "./invariants.ts";
interface StateAccess {
  earlyState(): OperationalState;
  workingState(): OperationalState;
  initialRunId(): string;
  restoredState(): OperationalState;
  pristineBefore(): OperationalState;
}

export function transition(
  initial: OperationalState,
  input: CommandEnvelope | unknown,
  ctx: TransitionContext,
): TransitionResult {
  return evaluateState({
    earlyState: () => initial,
    workingState: () => structuredClone(initial),
    initialRunId: () => initial.runId,
    restoredState: () => structuredClone(initial),
    pristineBefore: () => initial,
  }, input, ctx);
}

/** @internal Service-owned SQL materialization. Never seed from a caller or reader graph. */
export function prepareStoredTransition(raw: string, inspection?: GraphInspection) {
  let scratch: OperationalState | undefined = JSON.parse(raw);
  let before: OperationalState | undefined;
  let beforeLoaded = false;
  let consumed = false;
  return {
    residentPolicy() {
      if (consumed) throw new Error('Stored transition already consumed.');
      return scratch!.versions.residentPolicy;
    },
    evaluate(input: CommandEnvelope | unknown, ctx: TransitionContext): TransitionResult {
      if (consumed) throw new Error('Stored transition already consumed.');
      consumed = true;
      const owned = scratch!;
      try {
        return evaluateState({
          earlyState: () => owned,
          workingState: () => owned,
          initialRunId: () => owned.runId,
          restoredState: () => JSON.parse(raw),
          pristineBefore: () => {
            if (!beforeLoaded) { before = JSON.parse(raw); beforeLoaded = true; }
            return before!;
          },
        }, input, ctx, inspection);
      } finally { scratch = undefined; before = undefined; raw = ""; }
    },
  };
}

function evaluateState(
  access: StateAccess,
  input: CommandEnvelope | unknown,
  ctx: TransitionContext,
  inspection?: GraphInspection,
): TransitionResult {
  const parsed = (() => {
    try {
      return parseCommand(input);
    } catch {
      return null;
    }
  })();
  if (!parsed)
    return {
      outcome: {
        status: "rejected",
        code: "MALFORMED_COMMAND",
        message: "The command format is invalid.",
      },
      state: access.earlyState(),
      changes: { updates: [], tombstones: [] },
      workIntents: [],
    };
  if (ctx.actorKind === "agent") return {
    state: access.earlyState(), outcome: { status: "rejected", code: "FORBIDDEN", message: "Use the compiled delegated effect boundary." },
    changes: { updates: [], tombstones: [] }, workIntents: [],
  };
  const command = parsed;
  let state = access.workingState();
  let workIntents: WorkIntent[] = [];
  let outcome: Outcome;
  try {
    if (ctx.runId !== access.initialRunId())
      reject("RUN_MISMATCH", "This command belongs to another demo run.");
    if (command.workstationId !== ctx.workstationId)
      reject("WORKSTATION_MISMATCH", "Use the authorized workstation.");
    if (
      !Number.isFinite(Date.parse(ctx.simulationTime)) ||
      !Number.isFinite(Date.parse(ctx.wallTime))
    )
      reject("INVALID_TIME", "The authority supplied an invalid time.");
    if (ctx.role === "observer")
      reject("FORBIDDEN", "Observers cannot perform operations.");
    if (
      (ctx.actorKind === "device" && command.command !== "completePrintJob") ||
      (ctx.actorKind === "ramp" && command.command !== "observeBagLoaded") ||
      (ctx.actorKind === "simulator" &&
        ![
          "assignSeat",
          "checkIn",
          "acceptBag",
          "printDocument",
          "boardPassenger",
          "changeGate",
          "delayFlight",
          "changeGateAndDelay",
          "observeFlightMovement",
        ].includes(command.command))
    )
      reject("FORBIDDEN", "The generated actor cannot perform this command.");
    if (ctx.actorKind === "simulator" && ["acceptBag","printDocument"].includes(command.command) && (state.versions.residentPolicy !== "ltm-operations-v1" || !ctx.workstationId.startsWith("synthetic-servicing:"))) reject("FORBIDDEN", "Generated bag acceptance requires the configured Operations servicing policy.");
    const workstation =
      state.workstations.find((w) => w.id === ctx.workstationId) ??
      (ctx.workstationId === "simulator" &&
      ctx.actorKind !== "employee" &&
      ctx.actorKind !== "device" &&
      [
        "assignSeat",
        "checkIn",
        "changeGate",
        "delayFlight",
        "changeGateAndDelay",
        "observeFlightMovement",
        "observeBagLoaded",
      ].includes(command.command)
        ? {
            id: "simulator",
            mode: "lobby" as const,
            station: "",
            deviceIds: [],
          }
        : undefined);
    if (!workstation)
      reject("WORKSTATION_UNKNOWN", "Register a workstation before operating.");
    const flight = (id: string): Flight =>
      state.flights.find((f) => f.id === id) ??
      reject("FLIGHT_NOT_FOUND", "The flight is not in this run.");
    const passenger = (id: string): PassengerLeg =>
      state.passengerLegs.find((p) => p.id === id) ??
      reject("PASSENGER_NOT_FOUND", "The passenger leg is not in this run.");
    const device = (id: string, type?: Device["type"]): Device => {
      const d = state.devices.find((d) => d.id === id);
      if (!d || (type && d.type !== type))
        reject("DEVICE_NOT_FOUND", "Choose a matching virtual device.");
      if (
        !workstation.deviceIds.includes(id) ||
        (d.workstationId && d.workstationId !== workstation.id)
      )
        reject(
          "DEVICE_UNAUTHORIZED",
          "The virtual device belongs to another workstation.",
        );
      if (d.state !== "online")
        reject("DEVICE_OFFLINE", "The virtual device is offline.");
      return d;
    };
    const writable = (f: Flight) => {
      if (f.movementStatus === "canceled" || f.movementStatus === "diverted")
        reject("MOVEMENT_UNAVAILABLE", "The source status prevents further passenger operations.", { flights: [f] });
      if (f.actualDeparture || f.actualTakeoff || f.actualLanding || f.actualArrival)
        reject("MOVEMENT_COMPLETE", "The aircraft movement prevents further passenger operations.", { flights: [f] });
      if (f.mode === "closed")
        reject("FLIGHT_CLOSED", "The passenger operation is closed.", {
          flights: [f],
        });
    };
    const expected = (
      actual: number,
      wanted: number | undefined,
      context: Partial<OperationalState>,
    ) => {
      if (actual !== wanted)
        reject(
          "STALE_CONTEXT",
          "The operation context changed. Review the current records.",
          context,
        );
    };
    const requirePassenger = (p: PassengerLeg, wanted: number) => {
      expected(p.revision, wanted, { passengerLegs: [p] });
      writable(flight(p.flightLegId));
    };
    const coupon = (p: PassengerLeg) => {
      const c = state.coupons.find((c) => c.id === p.couponId);
      if (!c || c.status !== "usable" || c.segmentId !== p.segmentId)
        reject(
          "COUPON_UNUSABLE",
          "A usable coupon for this journey is required.",
          { passengerLegs: [p], coupons: c ? [c] : [] },
        );
      return c;
    };
    const eligibility = (p: PassengerLeg) => {
      coupon(p);
      if (p.hold)
        reject(
          "ELIGIBILITY_HOLD",
          "Resolve the review hold before travel acceptance.",
          { passengerLegs: [p] },
        );
      if (
        !p.seat ||
        !state.seats.some(
          (s) =>
            s.flightLegId === p.flightLegId &&
            s.label === p.seat &&
            s.passengerLegId === p.id,
        )
      )
        reject("SEAT_REQUIRED", "Assign a compatible seat first.", {
          passengerLegs: [p],
        });
    };
    const gate = (f: Flight, readerId: string, bindingRevision?: number) => {
      if (workstation.mode !== "gate")
        reject("GATE_WORKSTATION_REQUIRED", "Use a Gate workstation.");
      if (workstation.station !== f.departureStation)
        reject("WRONG_STATION", "Use the departure station workstation.");
      const d = device(readerId, "reader");
      if (bindingRevision !== undefined)
        expected(d.bindingRevision ?? 1, bindingRevision, { devices: [d] });
      if (d.flightLegId !== f.id || d.gate !== f.gate)
        reject(
          "READER_NOT_BOUND",
          "Bind the reader to the current flight and gate.",
          { flights: [f], devices: [d] },
        );
      return d;
    };
    const boardingWindow = (f: Flight) => {
      const w = windows(f),
        now = Date.parse(ctx.simulationTime);
      if (
        now < Date.parse(w.boardingOpen) ||
        now >= Date.parse(w.boardingClose)
      )
        reject(
          "BOARDING_WINDOW_CLOSED",
          "Boarding is allowed from T−30 through strictly before T−5.",
          { flights: [f] },
          { windows: w },
        );
    };
    const ready = (f: Flight, readerId: string) => {
      gate(f, readerId);
      if (!currentReadiness(state, f, ctx.workstationId, readerId))
        reject(
          "READINESS_REQUIRED",
          "Acknowledge the current gate, aircraft, and reader.",
          {
            flights: [f],
            readiness: state.readiness.filter(
              (r) =>
                r.flightLegId === f.id && r.workstationId === ctx.workstationId,
            ),
            devices: state.devices.filter((d) => d.id === readerId),
          },
        );
    };
    const issue = (p: PassengerLeg): BoardingDocument => {
      const id = p.boardingDocumentId ?? `pass-${p.id}`;
      let d = state.boardingDocuments.find((d) => d.id === id);
      if (d) {
        d.revision++;
        d.seat = p.seat!;
        d.outputState = "issued";
        d.token = `SIM:${ctx.runId}:${d.id}:${d.revision}`;
        d.tokenTemplate = `SIM:{runId}:${d.id}:${d.revision}`;
      } else {
        d = {
          id,
          passengerLegId: p.id,
          revision: 1,
          seat: p.seat!,
          token: `SIM:${ctx.runId}:${id}:1`,
          outputState: "issued",
          synthetic: true,
        };
        state.boardingDocuments.push(d);
      }
      p.boardingDocumentId = id;
      return d;
    };
    const output = (
      documentId: string,
      kind: "pass" | "bag",
      deviceId: string,
      documentRevision: number,
    ) => {
      const d =
        kind === "pass"
          ? state.boardingDocuments.find((d) => d.id === documentId)
          : state.bags.find((b) => b.id === documentId);
      if (!d)
        reject("DOCUMENT_NOT_FOUND", "The issued document is not in this run.");
      expected(
        d.revision,
        documentRevision,
        kind === "pass"
          ? { boardingDocuments: [d as BoardingDocument] }
          : { bags: [d as Bag] },
      );
      const p = passenger(d.passengerLegId);
      writable(flight(p.flightLegId));
      if (kind === "pass" && (!p.accepted || p.boardingDocumentId !== d.id))
        reject(
          "DOCUMENT_NOT_CURRENT",
          "Output the current accepted passenger document.",
        );
      if (kind === "bag" && !(d as Bag).accepted)
        reject("BAG_NOT_ACCEPTED", "Only an accepted bag has a tag.");
      const printer = device(
        deviceId,
        kind === "pass" ? "passPrinter" : "bagTagPrinter",
      );
      const job: PrintJob = {
        id: `print-${command.operationId}`,
        documentId,
        documentKind: kind,
        documentRevision: d.revision,
        deviceId,
        workstationId: ctx.workstationId,
        state: "pending",
        revision: 1,
        requestedAt: ctx.wallTime,
        failurePlanned: !!printer.failNext,
      };
      printer.failNext = false;
      state.printJobs.push(job);
      if (kind === "pass") (d as BoardingDocument).outputState = "pending";
      else (d as Bag).tagOutputState = "pending";
      workIntents.push({
        id: `work-${job.id}`,
        kind: "print",
        dueTime: new Date(Date.parse(ctx.wallTime) + 500).toISOString(),
        timeBasis: "wall",
        payload: { printJobId: job.id },
        workstationId: ctx.workstationId,
      });
      return job;
    };
    switch (command.command) {
      case "assignSeat": {
        const p = passenger(command.payload.passengerLegId);
        requirePassenger(p, command.expected.passengerLegRevision);
        const c = coupon(p);
        if (p.boarded)
          reject(
            "ALREADY_BOARDED",
            "A boarded passenger retains the assigned seat.",
            { passengerLegs: [p] },
          );
        const target = state.seats.find(
          (s) =>
            s.flightLegId === p.flightLegId && s.label === command.payload.seat,
        );
        if (!target)
          reject("SEAT_NOT_FOUND", "Choose a seat from this flight layout.");
        expected(target.revision, command.expected.targetSeatRevision, {
          passengerLegs: [p],
          seats: [target],
        });
        if (target.cabin !== c.cabin)
          reject("CABIN_MISMATCH", "Choose a seat in the coupon cabin.", {
            seats: [target],
            coupons: [c],
          });
        if (target.passengerLegId && target.passengerLegId !== p.id)
          reject("SEAT_OCCUPIED", "Another passenger occupies this seat.", {
            seats: [target],
            passengerLegs: state.passengerLegs.filter(
              (x) => x.id === target.passengerLegId || x.id === p.id,
            ),
          });
        if (p.seat === target.label) break;
        const old = state.seats.find(
          (s) => s.flightLegId === p.flightLegId && s.label === p.seat,
        );
        if (old) {
          old.passengerLegId = null;
          old.revision++;
        }
        target.passengerLegId = p.id;
        target.revision++;
        p.seat = target.label;
        p.revision++;
        if (p.accepted) issue(p);
        break;
      }
      case "resolveHold": {
        if (ctx.actorKind !== "employee")
          reject("FORBIDDEN", "An airport agent must resolve the review hold.");
        resolveSyntheticHold(state, command.payload.passengerLegId, command.expected.passengerLegRevision);
        break;
      }
      case "checkIn": {
        const p = passenger(command.payload.passengerLegId);
        requirePassenger(p, command.expected.passengerLegRevision);
        if (p.accepted)
          reject("ALREADY_ACCEPTED", "The traveller is already accepted.", {
            passengerLegs: [p],
          });
        eligibility(p);
        const f = flight(p.flightLegId),
          w = windows(f),
          t = Date.parse(ctx.simulationTime);
        if (t < Date.parse(w.checkInOpen) || t >= Date.parse(w.checkInClose))
          reject(
            "CHECK_IN_WINDOW_CLOSED",
            "Check-in is open from T−240 through strictly before T−30.",
            { flights: [f], passengerLegs: [p] },
            { windows: w },
          );
        p.accepted = true;
        p.acceptedAt = ctx.simulationTime;
        p.revision++;
        issue(p);
        break;
      }
      case "acceptBag": {
        const p = passenger(command.payload.passengerLegId);
        requirePassenger(p, command.expected.passengerLegRevision);
        if (!p.accepted)
          reject(
            "PASSENGER_NOT_ACCEPTED",
            "Accept the traveller before accepting a bag.",
            { passengerLegs: [p] },
          );
        if (
          Date.parse(ctx.simulationTime) >=
          Date.parse(windows(flight(p.flightLegId)).checkInClose)
        )
          reject(
            "BAG_WINDOW_CLOSED",
            "Bag acceptance closes strictly at T−30.",
          );
        if (command.payload.weightKg > 23)
          reject("BAG_OVERWEIGHT", "The demo permits a bag up to 23 kg.");
        if (state.bags.some((b) => b.passengerLegId === p.id && b.accepted))
          reject(
            "BAG_LIMIT_REACHED",
            "The demo permits one accepted bag per traveller.",
            { bags: state.bags.filter((b) => b.passengerLegId === p.id) },
          );
        if (ctx.bagLicensePlate !== undefined && !/^\d{10}$/.test(ctx.bagLicensePlate)) reject("BAG_ALLOCATION_INVALID", "Use the authority-retained tag allocation.");
        const b: Bag = {
          id: `bag-${p.id}`,
          passengerLegId: p.id,
          licensePlate: ctx.bagLicensePlate ?? String(
            9000000000 +
              state.passengerLegs.findIndex((x) => x.id === p.id) +
              1,
          ),
          weightKg: command.payload.weightKg,
          accepted: true,
          loaded: false,
          revision: 1,
          tagOutputState: "issued",
          synthetic: true,
          acceptedAt: ctx.simulationTime,
        };
        state.bags.push(b);
        p.revision++;
        output(b.id, "bag", command.payload.deviceId, b.revision);
        break;
      }
      case "printDocument":
      case "reprintDocument":
        output(
          command.payload.documentId,
          command.payload.documentKind,
          command.payload.deviceId,
          command.expected.documentRevision,
        );
        break;
      case "completePrintJob": {
        if (ctx.actorKind !== "device")
          reject(
            "FORBIDDEN",
            "Only the virtual device records output completion.",
          );
        const j = state.printJobs.find(
          (j) => j.id === command.payload.printJobId,
        );
        if (!j)
          reject("PRINT_JOB_NOT_FOUND", "The print job is not in this run.");
        if (j.workstationId !== ctx.workstationId)
          reject(
            "DEVICE_UNAUTHORIZED",
            "The output job belongs to another workstation.",
          );
        expected(j.revision, command.expected.printJobRevision, {
          printJobs: [j],
        });
        if (j.state !== "pending")
          reject("PRINT_JOB_COMPLETED", "This output job already completed.", {
            printJobs: [j],
          });
        j.state = command.payload.success ? "succeeded" : "failed";
        j.completedAt = ctx.wallTime;
        j.failureReason = command.payload.success
          ? undefined
          : (command.payload.reason ?? "Virtual output failed");
        j.revision++;
        if (j.documentKind === "pass") {
          const d = state.boardingDocuments.find((d) => d.id === j.documentId)!;
          if (
            d.revision === j.documentRevision &&
            state.printJobs
              .filter(
                (x) =>
                  x.documentId === j.documentId && x.documentKind === "pass",
              )
              .at(-1)?.id === j.id
          )
            d.outputState = j.state;
        } else {
          const b = state.bags.find((b) => b.id === j.documentId)!;
          if (
            state.printJobs
              .filter(
                (x) =>
                  x.documentId === j.documentId && x.documentKind === "bag",
              )
              .at(-1)?.id === j.id
          )
            b.tagOutputState = j.state;
        }
        break;
      }
      case "bindReader": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        if (workstation.mode !== "gate")
          reject("GATE_WORKSTATION_REQUIRED", "Use a Gate workstation.");
        if (workstation.station !== f.departureStation)
          reject("WRONG_STATION", "Use the departure station workstation.");
        const d = device(command.payload.readerId, "reader");
        expected(
          d.bindingRevision ?? 1,
          command.expected.readerBindingRevision,
          { devices: [d] },
        );
        d.flightLegId = f.id;
        d.gate = f.gate;
        d.bindingRevision = (d.bindingRevision ?? 1) + 1;
        const r = state.readiness.find(
          (r) =>
            r.flightLegId === f.id && r.workstationId === ctx.workstationId,
        );
        if (r) {
          r.readerAcknowledged = false;
          r.readerId = d.id;
          r.readerBindingRevision = d.bindingRevision;
          r.revision++;
        }
        break;
      }
      case "acknowledgeReadiness": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        const d = gate(
          f,
          command.payload.readerId,
          command.expected.readerBindingRevision,
        );
        let r = state.readiness.find(
          (r) =>
            r.flightLegId === f.id && r.workstationId === ctx.workstationId,
        );
        if (!r) {
          r = {
            id: `ready-${f.id}-${ctx.workstationId}`,
            flightLegId: f.id,
            workstationId: ctx.workstationId,
            revision: 1,
            gate: f.gate,
            aircraftId: f.aircraftId,
            readerId: d.id,
            readerBindingRevision: d.bindingRevision!,
            gatePrepared: false,
            aircraftAcknowledged: false,
            readerAcknowledged: false,
          };
          state.readiness.push(r);
        }
        if (r.gate !== f.gate || r.aircraftId !== f.aircraftId) {
          r.gatePrepared = false;
          r.aircraftAcknowledged = false;
          r.readerAcknowledged = false;
        }
        if (
          r.readerId !== d.id ||
          r.readerBindingRevision !== d.bindingRevision
        )
          r.readerAcknowledged = false;
        r.gate = f.gate;
        r.aircraftId = f.aircraftId;
        r.readerId = d.id;
        r.readerBindingRevision = d.bindingRevision!;
        r[command.payload.task] = true;
        r.revision++;
        break;
      }
      case "startBoarding": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        boardingWindow(f);
        ready(f, command.payload.readerId);
        f.mode = "boarding";
        f.revision++;
        break;
      }
      case "pauseBoarding": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        f.mode = "paused";
        f.revision++;
        break;
      }
      case "boardPassenger": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        const token = command.payload.token;
        const parts = token.split(":");
        if (
          parts.length !== 4 ||
          parts[0] !== "SIM" ||
          parts[1] !== ctx.runId ||
          !/^\d+$/.test(parts[3]!)
        )
          reject(
            "INVALID_DOCUMENT",
            "Use a current virtual pass from this demo run.",
          );
        const d = state.boardingDocuments.find((d) => d.id === parts[2]);
        if (!d) reject("INVALID_DOCUMENT", "The virtual pass is unknown.");
        const p = passenger(d.passengerLegId);
        if (p.flightLegId !== f.id)
          reject("WRONG_FLIGHT", "This pass belongs to another dated flight.", {
            flights: [flight(p.flightLegId)],
            passengerLegs: [p],
            boardingDocuments: [d],
          });
        if (
          +parts[3] !== d.revision ||
          d.token !== token ||
          d.seat !== p.seat ||
          p.boardingDocumentId !== d.id
        )
          reject(
            "DOCUMENT_OUTDATED",
            "Output the revised pass for the current seat.",
            { passengerLegs: [p], boardingDocuments: [d] },
          );
        if (p.boarded)
          reject("ALREADY_BOARDED", "This traveller is already boarded.", {
            passengerLegs: [p],
          });
        if (p.hold)
          reject(
            "ELIGIBILITY_HOLD",
            "Resolve the review hold before boarding.",
            { passengerLegs: [p] },
          );
        expected(p.revision, command.expected.passengerLegRevision, {
          passengerLegs: [p],
        });
        expected(d.revision, command.expected.documentRevision, {
          boardingDocuments: [d],
        });
        if (!p.accepted)
          reject("PASSENGER_NOT_ACCEPTED", "Check in this traveller first.", {
            passengerLegs: [p],
          });
        eligibility(p);
        boardingWindow(f);
        if (f.mode !== "boarding")
          reject("BOARDING_NOT_ACTIVE", "Start boarding before scanning.", {
            flights: [f],
          });
        gate(
          f,
          command.payload.readerId,
          command.expected.readerBindingRevision,
        );
        ready(f, command.payload.readerId);
        p.boarded = true;
        p.boardedAt = ctx.simulationTime;
        p.revision++;
        for (const b of state.bags.filter(
          (b) => b.passengerLegId === p.id && b.accepted && !b.loaded,
        ))
          workIntents.push({
            id: `load-${b.id}`,
            kind: "bag-load",
            dueTime: new Date(
              Date.parse(ctx.simulationTime) + 30000,
            ).toISOString(),
            timeBasis: "simulation",
            payload: { bagId: b.id },
            workstationId: ctx.workstationId,
          });
        break;
      }
      case "observeBagLoaded": {
        if (ctx.actorKind !== "ramp")
          reject("FORBIDDEN", "Only the virtual ramp records loading.");
        const b = state.bags.find((b) => b.id === command.payload.bagId);
        if (!b) reject("BAG_NOT_FOUND", "The bag is not in this run.");
        expected(b.revision, command.expected.bagRevision, { bags: [b] });
        writable(flight(passenger(b.passengerLegId).flightLegId));
        if (!b.accepted || !passenger(b.passengerLegId).boarded)
          reject(
            "BAG_LOAD_NOT_READY",
            "The accepted bag needs a boarded traveller.",
            { bags: [b], passengerLegs: [passenger(b.passengerLegId)] },
          );
        if (b.loaded)
          reject("BAG_ALREADY_LOADED", "The bag loading is already observed.", {
            bags: [b],
          });
        b.loaded = true;
        b.loadedAt = ctx.simulationTime;
        b.revision++;
        break;
      }
      case "closeoutFlight": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        if (Date.parse(ctx.simulationTime) < Date.parse(windows(f).closeout))
          reject(
            "CLOSEOUT_TOO_EARLY",
            "Closeout is available at T−5 or later.",
            { flights: [f] },
          );
        if (f.mode === "boarding")
          reject("BOARDING_ACTIVE", "Stop boarding before closeout.", {
            flights: [f],
          });
        ready(f, command.payload.readerId);
        const blockers = reconciliation(state, f.id);
        if (blockers.passengerLegs.length || blockers.bags.length)
          reject(
            "RECONCILIATION_REQUIRED",
            "Board all accepted travellers and load their accepted bags.",
            blockers,
          );
        for (const p of state.passengerLegs.filter(
          (p) => p.flightLegId === f.id && !p.accepted,
        )) {
          p.noShowObservedAt = ctx.simulationTime;
          p.revision++;
        }
        f.mode = "closed";
        f.closedAt = ctx.simulationTime;
        f.revision++;
        break;
      }
      case "changeGate":
      case "delayFlight":
      case "changeGateAndDelay": {
        if (
          ctx.role !== "facilitator" ||
          !["employee", "simulator"].includes(ctx.actorKind)
        )
          reject("FORBIDDEN", "A staff facilitator controls schedule changes.");
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        if ("gate" in command.payload) {
          f.gate = command.payload.gate;
          for (const r of state.readiness.filter(
            (r) => r.flightLegId === f.id,
          )) {
            r.gatePrepared = false;
            r.aircraftAcknowledged = false;
            r.readerAcknowledged = false;
            r.revision++;
          }
          f.readiness.gatePrepared = false;
          f.readiness.aircraftAcknowledged = false;
          f.readiness.readerAcknowledged = false;
          f.mode = "paused";
        }
        if ("delayMinutes" in command.payload) {
          f.estimatedDeparture = new Date(
            Date.parse(f.estimatedDeparture) +
              command.payload.delayMinutes * 60000,
          ).toISOString();
          f.estimatedArrival = new Date(
            Date.parse(f.estimatedArrival) +
              command.payload.delayMinutes * 60000,
          ).toISOString();
          for (const r of state.readiness.filter(
            (r) => r.flightLegId === f.id,
          )) {
            r.gatePrepared = false;
            r.aircraftAcknowledged = false;
            r.readerAcknowledged = false;
            r.revision++;
          }
          if (f.mode === "boarding") {
            const w = windows(f),
              t = Date.parse(ctx.simulationTime);
            if (
              t < Date.parse(w.boardingOpen) ||
              t >= Date.parse(w.boardingClose)
            )
              f.mode = "paused";
          }
        }
        f.revision++;
        break;
      }
      case "observeFlightMovement": {
        if (ctx.role !== "facilitator" || !["employee", "simulator"].includes(ctx.actorKind))
          reject("FORBIDDEN", "A staff facilitator records aircraft observations.");
        const f = flight(command.payload.flightLegId);
        if (ctx.actorKind === "employee" && workstation.station !== f.departureStation)
          reject("WRONG_STATION", "Record aircraft observations from the authorized departure station.");
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        const payload = command.payload;
        if (f.movementStatus === "canceled")
          reject("MOVEMENT_UNAVAILABLE", "Correct the canceled source status before recording an aircraft movement.");
        if (Date.parse(payload.observedAt) > Date.parse(ctx.simulationTime))
          reject("MOVEMENT_NOT_OBSERVED", "An actual observation cannot occur after simulation time.");
        if (payload.milestone === "gate-arrival") {
          if (!payload.station || !state.stations.some((station) => station.code === payload.station))
            reject("ARRIVAL_STATION_REQUIRED", "Record the actual arrival station.");
        } else if (payload.station || payload.gate)
          reject("MOVEMENT_CONTEXT_INVALID", "Station and gate context belong to gate arrival.");
        const field = FLIGHT_MOVEMENT_SEQUENCE.find((movement) => movement.milestone === payload.milestone)!.field;
        const instants = FLIGHT_MOVEMENT_SEQUENCE.map(({ field: name }) => name === field ? payload.observedAt : f[name]).filter((value): value is string => !!value);
        if (instants.some((value, index) => index > 0 && Date.parse(value) < Date.parse(instants[index - 1]!)))
          reject("MOVEMENT_CHRONOLOGY_INVALID", "Gate and runway observations must follow their physical order.");
        f[field] = payload.observedAt;
        if (f.mode === "boarding") f.mode = "paused";
        if (payload.milestone === "gate-arrival") {
          f.actualArrivalStation = payload.station;
          if (payload.station !== f.arrivalStation) delete f.arrivalGate;
          else if (payload.gate) f.arrivalGate = payload.gate;
        }
        f.movementObservations = [...(f.movementObservations ?? []), { operationId: command.operationId, milestone: payload.milestone, observedAt: payload.observedAt, recordedAt: ctx.wallTime, actorId: ctx.actorId, ...(payload.station ? { station: payload.station } : {}), ...(payload.gate ? { gate: payload.gate } : {}) }].slice(-32);
        f.revision++;
        break;
      }
      case "failNextOutput": {
        if (ctx.role !== "facilitator")
          reject("FORBIDDEN", "A staff facilitator controls output faults.");
        const d = state.devices.find((d) => d.id === command.payload.deviceId);
        if (!d || d.type === "reader")
          reject("DEVICE_NOT_FOUND", "Choose a virtual printer.");
        d.failNext = true;
        d.revision = (d.revision ?? 1) + 1;
        break;
      }
      default:
        reject(
          "SERVICE_COMMAND",
          "This command is handled by the run authority.",
        );
    }
    validateInvariants(state, inspection);
    outcome = {
      status: "committed",
      code: "OK",
      message:
        command.command === "completePrintJob"
          ? "Virtual output completed."
          : command.command === "closeoutFlight"
            ? "Passenger operation closed."
            : "Operation completed.",
    };
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    state = access.restoredState();
    workIntents = [];
    outcome = {
      status: "rejected",
      code: error.code,
      message: error.message,
      context: error.context,
      details: error.details,
    };
  }
  const audit = {
    id: `audit-${command.operationId}`,
    operationId: command.operationId,
    command: command.command,
    actorId: ctx.actorId,
    actorKind: ctx.actorKind,
    workstationId: ctx.workstationId,
    simulationTime: ctx.simulationTime,
    wallTime: ctx.wallTime,
    outcome,
    ...(command.command === "resolveHold" && outcome.status === "committed"
      ? {
          priorHold:
            access.pristineBefore().passengerLegs.find(
              (p) => p.id === command.payload.passengerLegId,
            )?.hold ?? undefined,
        }
      : {}),
  };
  state.audit.push(audit);
  state.audit = state.audit.slice(-200);
  return { outcome, state, changes: diff(access.pristineBefore(), state), workIntents };
}
