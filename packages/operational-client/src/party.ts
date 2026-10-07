import type { Receipt } from "@airline/contracts";
import type { CommandFeedback } from "./protocol";
import type { PartyResult } from "./operation-feedback";

export type PartyCheckInTarget = { passengerLegId: string; name: string; revision: number };
export type PartyCheckInController = {
  initialize(rows: PartyResult[]): void;
  update(passengerLegId: string, patch: Partial<PartyResult>): void;
  committed(passengerLegId: string): void;
  command(
    name: "checkIn", payload: { passengerLegId: string },
    expected: { passengerLegRevision: number }, feedback: CommandFeedback,
  ): Promise<Receipt | null>;
};

/** Preserve one operation per person. An unresolved original stops the remaining party. */
export async function checkInParty(targets: readonly PartyCheckInTarget[], controller: PartyCheckInController) {
  const original = targets.map(target => ({ ...target }));
  controller.initialize(original.map(target => ({
    passengerLegId: target.passengerLegId, name: target.name, status: "Not attempted",
    message: "Waiting for the preceding traveller outcome.",
  })));
  for (const target of original) {
    const update = (patch: Partial<PartyResult>) => controller.update(target.passengerLegId, patch);
    const receipt = await controller.command(
      "checkIn", { passengerLegId: target.passengerLegId }, { passengerLegRevision: target.revision },
      {
        started: envelope => update({ operationId: envelope.operationId, status: "Recording", message: "Recording this traveller check-in." }),
        unconfirmed: () => update({ status: "Unconfirmed", message: "Result not confirmed. Resolve the original request before continuing the party." }),
        failed: message => update({ status: "Review required", message }),
      },
    );
    if (!receipt) break;
    update({ status: receipt.outcome.status === "committed" ? "Completed" : "Review required", message: receipt.outcome.message });
    if (receipt.outcome.status === "committed") controller.committed(target.passengerLegId);
  }
}
