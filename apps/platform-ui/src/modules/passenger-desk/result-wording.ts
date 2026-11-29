import type { OutputState } from "@airline/contracts";
import { outputPresentation } from "./outputPresentation";

/** What an agent did. Each result names its own outcome. */
export type ResultAction = "checkIn" | "seat" | "hold";
const done: Record<ResultAction, string> = { checkIn: "Checked in", seat: "Seat assigned", hold: "Hold resolved" };
const sending: Record<ResultAction, string> = { checkIn: "Checking in", seat: "Assigning seat", hold: "Resolving hold" };

/**
 * The badge for a request status. Developer mode keeps the stored status.
 * The agent view names the outcome, never "Completed".
 */
export function resultLabel(status: string, action: ResultAction, developer: boolean): string {
  if (developer) return status;
  if (status === "Completed") return done[action];
  if (status === "Recording") return sending[action];
  if (status === "Unconfirmed") return "Not confirmed";
  if (status === "Not attempted") return "Not sent";
  if (status === "Review required") return "Not done";
  return status;
}

const printed: Record<OutputState, string> = { "fixture-delivered": "Printed", issued: "Not printed", pending: "Printing", failed: "Print failed", succeeded: "Printed" };

/** The badge for a boarding pass or bag tag print. Developer mode keeps the output state names. */
export function outputLabel(state: OutputState, developer: boolean): string {
  return developer ? outputPresentation[state].label : printed[state];
}
