import type {
  ActorKind,
  Audit,
  CommandEnvelope,
  EntityCollection,
  OperationalHistory,
  OperationalHistoryEntry,
  OperationalState,
  Receipt,
  DelegatedHoldCommandEnvelope,
} from "@airline/contracts";
import { HttpError } from "./auth.js";
import { Authority } from "./authority.js";
import type { ClientAttribution } from "../../../packages/contracts/src/operational-attribution.js";

/** Project retained receipts into public facts. Never serialize receipt envelopes or contexts. */
export function operationalHistory(
  authority: Authority,
  runId: string,
  scope: { reservationId?: string; flightLegId?: string; before?: number },
  clientEvidence?: (actorId: string, operationId: string) => ClientAttribution | null | undefined,
  visible?: (receipt: Receipt, payload: Record<string, unknown>, flights: Set<string>) => boolean,
): OperationalHistory {
  const state = (scope.flightLegId?authority.archives.resolve(runId,"flights",scope.flightLegId,false):scope.reservationId?authority.archives.resolve(runId,"reservations",scope.reservationId,false):undefined)??authority.snapshot(runId).state;
  const initial = JSON.parse(
    authority.record(runId).initial_state,
  ) as OperationalState;
  const admission=authority.store.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='generation_legs'")?authority.store.get("SELECT admission FROM generation_legs WHERE run_id=? AND flight_id=?",runId,scope.flightLegId??state.passengerLegs.find(p=>state.reservations.find(r=>r.id===scope.reservationId)?.passengerIds.includes(p.passengerId))?.flightLegId??""):undefined;
  const baseline=admission?JSON.parse(admission.admission).records:undefined;
  if(baseline)for(const collection of Object.keys(baseline) as (keyof OperationalState)[]) {
    const records=baseline[collection] as {id:string}[];
    (initial[collection] as {id:string}[])=[...(initial[collection] as {id:string}[]),...records];
  }
  const previousFlights = new Map(
    initial.flights.map((flight) => [flight.id, flight]),
  );
  // Reconstruct receipt-era records. Final state cannot establish an old seat
  // or credential revision, especially when an earlier output finishes later.
  const legs = new Map(initial.passengerLegs.map((p) => [p.id, p]));
  const documents = new Map(initial.boardingDocuments.map((d) => [d.id, d]));
  const bags = new Map(initial.bags.map((b) => [b.id, b]));
  const jobs = new Map(initial.printJobs.map((j) => [j.id, j]));
  const documentVersions = new Map(
    initial.boardingDocuments.map((d) => [`${d.id}:${d.revision}`, d]),
  );
  const bagVersions = new Map(
    initial.bags.map((b) => [`${b.id}:${b.revision}`, b]),
  );
  const reservation = scope.reservationId
    ? state.reservations.find((p) => p.id === scope.reservationId)
    : undefined;
  if (scope.reservationId && !reservation)
    throw new HttpError(
      404,
      "RESERVATION_NOT_FOUND",
      "Choose a reservation in this run.",
    );
  if (
    scope.flightLegId &&
    !state.flights.some((f) => f.id === scope.flightLegId)
  )
    throw new HttpError(
      404,
      "FLIGHT_NOT_FOUND",
      "Choose a flight in this run.",
    );
  const rows = authority.store.all<{
    actor_id: string;
    envelope: string;
    receipt: string;
  }>(
    "SELECT actor_id,envelope,receipt FROM receipts WHERE run_id=? ORDER BY rowid",
    runId,
  );
  const changed = <K extends EntityCollection>(
    receipt: Receipt,
    collection: K,
  ): OperationalState[K][number][] =>
    receipt.changes.updates
      .filter((update) => update.collection === collection)
      .map((update) => update.entity as OperationalState[K][number]);
  const projections: {
    receipt: Receipt;
    payload: Record<string, unknown>;
    entry: OperationalHistoryEntry;
    passengerIds: Set<string>;
    flights: Set<string>;
    flightWide: boolean;
  }[] = [];
  const armed = new Map<string, (typeof projections)[number]>();
  const flightCommands = new Set([
    "changeGate",
    "delayFlight",
    "changeGateAndDelay",
    "bindReader",
    "acknowledgeReadiness",
    "startBoarding",
    "pauseBoarding",
    "closeoutFlight",
    "advance",
  ]);
  for (const row of rows) {
    const envelope = JSON.parse(row.envelope) as CommandEnvelope | DelegatedHoldCommandEnvelope;
    const receipt = JSON.parse(row.receipt) as Receipt;
    const payload = envelope.payload as Record<string, unknown>;
    const audit = changed(receipt, "audit").find(
      (a) => a.operationId === receipt.operationId,
    ) as Audit | undefined;
    const actorKind: ActorKind =
      audit?.actorKind ??
      (row.actor_id.startsWith("internal:")
        ? envelope.command === "completePrintJob"
          ? "device"
          : envelope.command === "observeBagLoaded"
            ? "ramp"
            : "simulator"
        : "employee");
    const facts: OperationalHistoryEntry["facts"] = [];
    const fact = (label: string, value: unknown) => {
      if (typeof value === "string" && value.length)
        facts.push({ label, value });
      else if (typeof value === "number" || typeof value === "boolean")
        facts.push({ label, value: String(value) });
    };
    const passengerIds = new Set<string>(),
      flights = new Set<string>();
    for (const p of changed(receipt, "passengerLegs")) legs.set(p.id, p);
    for (const d of changed(receipt, "boardingDocuments")) {
      documents.set(d.id, d);
      documentVersions.set(`${d.id}:${d.revision}`, d);
    }
    for (const b of changed(receipt, "bags")) {
      bags.set(b.id, b);
      bagVersions.set(`${b.id}:${b.revision}`, b);
    }
    for (const j of changed(receipt, "printJobs")) jobs.set(j.id, j);
    const leg = (id: string) => legs.get(id);
    const document = (id: string, revision?: number) =>
      revision === undefined
        ? documents.get(id)
        : documentVersions.get(`${id}:${revision}`);
    const bag = (id: string, revision?: number) =>
      revision === undefined
        ? bags.get(id)
        : bagVersions.get(`${id}:${revision}`);
    const job = (id: string) => jobs.get(id);
    const associate = (id: string | undefined) => {
      const p = id ? leg(id) : undefined;
      if (p) {
        passengerIds.add(p.passengerId);
        flights.add(p.flightLegId);
      }
      return p;
    };
    let passenger =
      typeof payload.passengerLegId === "string"
        ? associate(payload.passengerLegId)
        : undefined;
    if (
      typeof payload.flightLegId === "string"
    )
      flights.add(payload.flightLegId);
    if (envelope.command === "addFlight")
      for (const flight of changed(receipt, "flights")) {
        flights.add(flight.id);
        fact("Flight added", flight.displayFlight);
      }
    let relatedBag =
      typeof payload.bagId === "string" ? bag(payload.bagId) : undefined;
    let relatedDocument =
      typeof payload.documentId === "string"
        ? document(
            payload.documentId,
            "documentRevision" in envelope.expected
              ? envelope.expected.documentRevision
              : undefined,
          )
        : undefined;
    if (
      payload.documentKind === "bag" &&
      typeof payload.documentId === "string"
    )
      relatedBag = bag(
        payload.documentId,
        "documentRevision" in envelope.expected
          ? envelope.expected.documentRevision
          : undefined,
      );
    if (typeof payload.token === "string") {
      // A token associates only through an actual issued document in this run.
      const parts = payload.token.split(":");
      if (
        parts.length === 4 &&
        parts[0] === "SIM" &&
        parts[1] === runId &&
        /^[1-9]\d*$/.test(parts[3] ?? "")
      ) {
        const issued = document(parts[2] ?? "", Number(parts[3]));
        if (issued?.token === payload.token) {
          relatedDocument = issued;
          fact("Scanned pass revision", parts[3]);
        }
      }
    }
    const relatedJob =
      typeof payload.printJobId === "string"
        ? job(payload.printJobId)
        : ["printDocument", "reprintDocument", "acceptBag"].includes(
              envelope.command,
            )
          ? changed(receipt, "printJobs")[0]
          : undefined;
    if (relatedJob) {
      if (relatedJob.documentKind === "pass")
        relatedDocument = document(
          relatedJob.documentId,
          relatedJob.documentRevision,
        );
      else relatedBag = bag(relatedJob.documentId, relatedJob.documentRevision);
    }
    if (envelope.command === "acceptBag")
      relatedBag ??= changed(receipt, "bags")[0];
    if (["checkIn", "assignSeat"].includes(envelope.command))
      relatedDocument ??= changed(receipt, "boardingDocuments")[0];
    passenger ??= associate(
      relatedBag?.passengerLegId ?? relatedDocument?.passengerLegId,
    );
    if (passenger) {
      const person = state.passengers.find(
        (p) => p.id === passenger.passengerId,
      );
      const pnr = state.reservations.find((p) =>
        p.passengerIds.includes(passenger.passengerId),
      );
      fact(
        "Traveller",
        person
          ? `${person.givenName} ${person.familyName}`
          : passenger.passengerId,
      );
      fact("PNR", pnr?.locator);
      fact(
        envelope.command === "assignSeat" &&
          receipt.outcome.status === "rejected"
          ? "Requested seat"
          : "Seat",
        envelope.command === "assignSeat"
          ? payload.seat
          : (relatedDocument?.seat ??
              ([
                "printDocument",
                "reprintDocument",
                "completePrintJob",
              ].includes(envelope.command)
                ? undefined
                : passenger.seat)),
      );
    }
    if (envelope.command === "resolveHold") {
      fact("Prior hold", audit?.priorHold?.code);
      fact("Prior hold reason", audit?.priorHold?.reason);
      fact("Resolution reason", payload.reason);
    }
    if (relatedDocument) {
      fact("Pass", relatedDocument.id);
      fact(
        "Pass revision",
        relatedJob?.documentRevision ?? relatedDocument.revision,
      );
    }
    if (relatedBag) {
      fact("Bag tag", relatedBag.licensePlate);
      fact(
        "Bag tag revision",
        relatedJob?.documentRevision ?? relatedBag.revision,
      );
      fact("Bag", relatedBag.id);
      fact("Weight kg", relatedBag.weightKg);
      if (envelope.command === "observeBagLoaded")
        fact(
          "Loading observation",
          relatedBag.loaded ? "Loaded" : "Not loaded",
        );
    }
    if (relatedJob) {
      fact("Output job", relatedJob.id);
      fact("Output state", relatedJob.state);
      fact("Printer", relatedJob.deviceId);
      fact("Output reason", relatedJob.failureReason);
    }
    const changedFlight = changed(receipt, "flights").find(
      (f) => f.id === payload.flightLegId,
    );
    const previousFlight =
      typeof payload.flightLegId === "string"
        ? previousFlights.get(payload.flightLegId)
        : undefined;
    if (flightCommands.has(envelope.command)) {
      fact(
        "Flight",
        changedFlight?.displayFlight ??
          state.flights.find((f) => f.id === payload.flightLegId)
            ?.displayFlight,
      );
      if ("gate" in payload) {
        fact("Previous gate", previousFlight?.gate);
        fact("New gate", changedFlight?.gate ?? payload.gate);
      }
      if ("delayMinutes" in payload)
        fact("Delay minutes", payload.delayMinutes);
      if (
        envelope.command === "delayFlight" ||
        envelope.command === "changeGateAndDelay"
      ) {
        fact("Previous departure estimate", previousFlight?.estimatedDeparture);
        fact("New departure estimate", changedFlight?.estimatedDeparture);
        fact("Previous arrival estimate", previousFlight?.estimatedArrival);
        fact("New arrival estimate", changedFlight?.estimatedArrival);
      }
      fact("Readiness task", payload.task);
      fact("Reader", payload.readerId);
    }
    if (envelope.command === "failNextOutput") {
      fact("Printer", payload.deviceId);
      fact("Fault", "Fail next virtual output");
    }
    const client = clientEvidence?.(row.actor_id, receipt.operationId);
    if (client) {
      fact("Client code", client.code); fact("Client label", client.friendlyLabel);
      fact("Client profile", client.profileId); fact("Client station", client.station);
      fact("Service position", client.servicePositionId);
      fact("Client association", client.associationId); fact("Client association revision", client.associationRevision);
    }
    const projection = {
      receipt, payload,
      entry: {
        operationId: receipt.operationId,
        sequence: receipt.committedCursor.sequence,
        command: receipt.command,
        actorId: audit?.actorId ?? row.actor_id,
        actorKind,
        ...(audit?.workstationId || "workstationId" in envelope ? { workstationId: audit?.workstationId ?? ("workstationId" in envelope ? envelope.workstationId : undefined) } : {}),
        ...(audit?.actorKind === "agent" ? { agentTaskId: audit.agentExecution?.taskId } : {}),
        simulationTime: receipt.simulationTime,
        wallTime: receipt.wallTime,
        outcome: {
          status: receipt.outcome.status,
          code: receipt.outcome.code,
          message: receipt.outcome.message,
        },
        facts,
      },
      passengerIds,
      flights,
      flightWide:
        flightCommands.has(envelope.command) ||
        envelope.command === "failNextOutput",
    };
    projections.push(projection);
    if (
      envelope.command === "failNextOutput" &&
      receipt.outcome.status === "committed" &&
      typeof payload.deviceId === "string"
    )
      armed.set(payload.deviceId, projection);
    if (
      relatedJob?.failurePlanned &&
      relatedJob.state === "pending" &&
      ["printDocument", "reprintDocument", "acceptBag"].includes(
        envelope.command,
      )
    ) {
      const fault = armed.get(relatedJob.deviceId);
      if (fault) {
        for (const flight of flights) fault.flights.add(flight);
        armed.delete(relatedJob.deviceId);
      }
    }
    for (const flight of changed(receipt, "flights"))
      previousFlights.set(flight.id, flight);
  }
  const reservationFlights = new Set(
    state.passengerLegs
      .filter((p) => reservation?.passengerIds.includes(p.passengerId))
      .map((p) => p.flightLegId),
  );
  const matches = projections
    .filter(({ entry, passengerIds, flights, flightWide, receipt, payload }) => {
      if (visible && !visible(receipt, payload, flights)) return false;
      if (scope.before !== undefined && entry.sequence >= scope.before)
        return false;
      if (scope.flightLegId && !flights.has(scope.flightLegId)) return false;
      if (!reservation) return true;
      return (
        [...passengerIds].some((id) => reservation.passengerIds.includes(id)) ||
        (flightWide && [...flights].some((id) => reservationFlights.has(id)))
      );
    })
    .sort((a, b) => b.entry.sequence - a.entry.sequence);
  const entries = matches.slice(0, 100).map((p) => p.entry);
  return {
    schemaVersion: 1,
    runId,
    ...(scope.reservationId ? { reservationId: scope.reservationId } : {}),
    ...(scope.flightLegId ? { flightLegId: scope.flightLegId } : {}),
    entries,
    ...(matches.length > entries.length
      ? { nextBefore: entries.at(-1)!.sequence }
      : {}),
  };
}
