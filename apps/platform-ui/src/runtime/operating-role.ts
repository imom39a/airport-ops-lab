import type { Role } from "@airline/contracts";
import type { ClientRealm } from "@airline/operational-client";

/** Presentation follows the explicit realm; server admission owns authority. */
export function hasOperatingDeskRole(role: Role | undefined, realm: ClientRealm): boolean {
  return role === "airport-agent" || role === "facilitator" || realm === "demo" && role === "visitor-agent";
}

/** Roles as people read them. Raw role identifiers are developer detail. */
export const roleLabels: Record<Role, string> = { facilitator: "Facilitator", observer: "Observer", "airport-agent": "Airport agent", "visitor-agent": "Visitor airport agent" };
