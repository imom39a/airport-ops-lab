/** What the gate agent does after a scan that did not board. The service message says why. */
export function scanNextStep(code: string | undefined): string | null {
  switch (code) {
    case undefined: case "OK": return null;
    case "ALREADY_BOARDED": return "No action needed. This passenger is on board.";
    case "INVALID_DOCUMENT": return "Ask for the passenger's current boarding pass. If they have none, send them to Lobby.";
    case "WRONG_FLIGHT": return "Send the passenger to the gate shown on their pass.";
    case "DOCUMENT_OUTDATED": return "Send the passenger to Lobby for a new boarding pass.";
    case "ELIGIBILITY_HOLD": return "Select the passenger in the list, then open them in Lobby to resolve the hold.";
    default: return "Select the passenger in the list to see what is missing.";
  }
}

/** The heading for a scan that did not board, when the code alone says what happened. */
export function scanTitle(code: string | undefined): string | null {
  return code === "INVALID_DOCUMENT" ? "Not a valid boarding pass" : null;
}
/** A scan names a passenger only when the pass matched one. An unmatched pass has no passenger line. */
export function scanPassengerLine(feedback: { name: string; seat?: string | null } | null, code: string | undefined): string | null {
  if (!feedback || code === "INVALID_DOCUMENT" || feedback.name === "Traveller" && !feedback.seat) return null;
  return feedback.seat ? `${feedback.name} · seat ${feedback.seat}` : `${feedback.name} · no seat`;
}
