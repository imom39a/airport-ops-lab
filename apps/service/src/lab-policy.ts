import type { CommandName } from "@airline/contracts";

/** Simulator admission purpose only. OperatingApplication owns every command effect. */
export const labCommandNames: readonly CommandName[] = [
  "pause", "resume", "setSpeed", "step", "advance", "reset", "addFlight",
  "changeGate", "delayFlight", "changeGateAndDelay", "observeFlightMovement",
  "failNextOutput", "delayLiveDelivery", "loseNextReply", "expireHistory",
];

/** The server selects the Lab purpose from this finite route allowlist. */
export function labRunRoute(method: string, route: string) {
  if (method === "GET") return ["context", "snapshot", "events", "workstations", "memberships", "export"].includes(route)
    || /^operations\/[^/]+$/.test(route);
  if (method === "POST") return ["workstations", "presence", "rejoin", "commands", "invitations", "flights/preview", "delivery/restore", "imported-flight/apply"].includes(route);
  return method === "DELETE" && /^memberships\/[^/]+$/.test(route);
}

/** Privileged compatibility resources keep their existing entry gate and add Lab. */
export function labResourceRoute(method: string, route: string) {
  return method === "GET" && ["memberships", "export"].includes(route)
    || method === "POST" && ["invitations", "flights/preview", "delivery/restore", "imported-flight/apply"].includes(route)
    || method === "DELETE" && /^memberships\/[^/]+$/.test(route);
}
