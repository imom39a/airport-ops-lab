import type { OperationalHistoryEntry } from "@airline/contracts";

const fact = (entry: OperationalHistoryEntry, ...labels: string[]) => entry.facts.find(row => labels.includes(row.label))?.value;
const words = (command: string) => { const text = command.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };

/** Device completions follow an agent's print request. Only a failure is news to the agent. */
export function agentVisible(entry: OperationalHistoryEntry) {
  return entry.actorKind !== "device" || entry.outcome.status !== "committed" || fact(entry, "Output state") === "failed";
}

/** One plain sentence for what happened. Identifiers and revisions stay in Developer mode. */
export function historyAction(entry: OperationalHistoryEntry) {
  const passenger = fact(entry, "Traveller", "Passenger"), seat = fact(entry, "Seat", "New seat"), tag = fact(entry, "Bag tag"), weight = fact(entry, "Weight kg");
  const forPassenger = passenger ? ` for ${passenger}` : "", document = tag ? `Bag tag ${tag}` : "Boarding pass";
  switch (entry.command) {
    case "checkIn": return passenger ? `Checked in ${passenger}` : "Checked in";
    case "assignSeat": return `Seat${seat ? ` ${seat}` : ""} assigned${passenger ? ` to ${passenger}` : ""}`;
    case "resolveHold": return `Review hold resolved${forPassenger}`;
    case "acceptBag": return `Bag accepted${forPassenger}${tag ? ` · tag ${tag}` : ""}${weight ? ` · ${weight} kg` : ""}`;
    case "printDocument": return `${document} printed${forPassenger}`;
    case "reprintDocument": return `${document} reprinted${forPassenger}`;
    case "completePrintJob": return `${document} print ${fact(entry, "Output state") === "failed" ? "failed" : "finished"}${forPassenger}`;
    case "boardPassenger": return passenger ? `Boarded ${passenger}` : "Boarding scan";
    case "observeBagLoaded": return `${tag ? `Bag ${tag}` : "Bag"} loaded`;
    case "bindReader": return "Reader set to this gate";
    case "acknowledgeReadiness": return "Gate readiness check done";
    case "startBoarding": return "Boarding started";
    case "pauseBoarding": return "Boarding paused";
    case "closeoutFlight": return "Flight closed out";
    case "changeGate": case "changeGateAndDelay": return "Gate changed";
    case "delayFlight": return "Flight delayed";
    default: return words(entry.command);
  }
}

export function historyActor(entry: OperationalHistoryEntry, ownActorId: string) {
  if (entry.actorId === ownActorId) return "You";
  return ({ employee: "Another agent", agent: "AI agent", device: "Printer", ramp: "Ramp", simulator: "System" } as const)[entry.actorKind];
}

export function historyResult(entry: OperationalHistoryEntry) {
  if (entry.outcome.status === "committed") return { label: "Done", tone: "success" as const, detail: null };
  if (entry.outcome.status === "rejected") return { label: "Not done", tone: "warning" as const, detail: entry.outcome.message };
  return { label: "Not confirmed", tone: "neutral" as const, detail: null };
}

/**
 * Who acted, for the Activity feed. It separates the operator, another desk,
 * the simulation and AI, so a count that moved on its own has a named cause.
 */
export function activityActor(entry: OperationalHistoryEntry, ownActorId: string) {
  if (entry.actorId === ownActorId) return "You";
  return ({ employee: "Another desk", agent: "AI", device: "Printer", ramp: "Ramp", simulator: "Simulated agent" } as const)[entry.actorKind];
}
