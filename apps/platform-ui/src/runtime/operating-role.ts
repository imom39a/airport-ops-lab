import type { Role } from "@airline/contracts";
import type { ClientRealm } from "@airline/operational-client";

/** Presentation follows the explicit realm; server admission owns authority. */
export function hasOperatingDeskRole(role: Role | undefined, realm: ClientRealm): boolean {
  return role === "airport-agent" || role === "facilitator" || realm === "demo" && role === "visitor-agent";
}
