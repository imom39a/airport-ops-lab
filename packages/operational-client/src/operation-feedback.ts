import type { Receipt, OperationalState } from "@airline/contracts";
import type { CompletedOperation } from "./protocol";
export type PartyResult = {
  passengerLegId: string;
  name: string;
  operationId?: string;
  status:
    | "Not attempted"
    | "Recording"
    | "Unconfirmed"
    | "Completed"
    | "Review required";
  message: string;
};
export function reconcilePartyReceipt(
  rows: PartyResult[],
  receipt: Receipt,
): PartyResult[] {
  if (receipt.command !== "checkIn") return rows;
  return rows.map((row) =>
    row.operationId === receipt.operationId
      ? {
          ...row,
          status:
            receipt.outcome.status === "committed"
              ? "Completed"
              : "Review required",
          message: receipt.outcome.message,
        }
      : row,
  );
}
export function boardingFeedback(
  operation: CompletedOperation,
  state: OperationalState,
) {
  if (
    operation.envelope.command !== "boardPassenger" ||
    operation.receipt.runId !== state.runId
  )
    return null;
  const token = operation.envelope.payload.token;
  const parts = typeof token === "string" ? token.split(":") : [];
  const localToken =
    parts.length === 4 &&
    parts[0] === "SIM" &&
    parts[1] === state.runId &&
    /^[1-9]\d*$/.test(parts[3]!) &&
    Number.isSafeInteger(Number(parts[3]));
  const document = localToken
    ? state.boardingDocuments.find(
        (d) => d.id === parts[2] && Number(parts[3]) <= d.revision,
      )
    : undefined;
  const leg = state.passengerLegs.find(
    (p) => p.id === document?.passengerLegId,
  );
  const passenger = state.passengers.find((p) => p.id === leg?.passengerId);
  return {
    ...operation.receipt.outcome,
    operationId: operation.receipt.operationId,
    flightLegId: operation.envelope.payload.flightLegId,
    name: passenger
      ? `${passenger.givenName} ${passenger.familyName}`
      : "Traveller",
    seat: leg?.seat,
    simulationTime: operation.receipt.simulationTime,
  };
}
