import type { CommandName, Role } from "@airline/contracts";
import type { ClientRealm } from "@airline/operational-client";

const visitorCommands = new Set<CommandName>(["pause", "resume", "setSpeed", "step", "advance", "reset"]);

export function canControlLabClock(realm: ClientRealm, role: Role | undefined) {
  return role === "facilitator" || realm === "demo" && role === "visitor-agent";
}

export function canSubmitLabControl(realm: ClientRealm, role: Role | undefined, command: CommandName) {
  return role === "facilitator" || realm === "demo" && role === "visitor-agent" && visitorCommands.has(command);
}
