import { operatingContextSchema, retainedOriginalIndexSchema, retainedSourceSummarySchema, retainedPartySummarySchema, retainedTrainingApplySummarySchema, partyReceiptSchema, type OperatingContext } from "@airline/contracts";
import { catalogFlight } from "./fixtures";
import { sourceView, sourceReceipt } from "./source-fixtures";

const identity = { realm: "named" as const, actorId: "catalog-actor", tenantId: "catalog-tenant", workspaceId: "catalog-workspace" };
const operation = (suffix: string) => `10000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
export const catalogSourceOriginal = {
  ...retainedSourceSummarySchema.parse({ kind: "source-command", ...identity, naming: null, state: "uncertain", envelope: { operationId: sourceReceipt.operationId, command: "setGate", recordId: "catalog-external-flight", generation: 1, expectedRevision: 1, payload: { gate: "B14" } }, target: { connectionId: "catalog-source", profileId: "catalog-source-profile", namespace: "synthetic:catalog", installation: { id: "catalog-installation", environment: "controlled", namespace: "synthetic:catalog" }, configurationVersion: 1, configurationFingerprint: "synthetic-configuration", mappingVersion: 1, policyVersion: 1, externalId: "LAB123-2026-10-10", operatingSubjectId: "catalog-operating-flight", airline: "LAB", station: "JFK", providerOperationId: "a".repeat(32) } }),
  receipt: sourceReceipt, message: "Synthetic lost reply. Resolve the exact original identity.",
};
export const catalogPartyOriginal = {
  ...retainedPartySummarySchema.parse({ kind: "party-request", ...identity, installationId: "catalog-installation", namespace: "synthetic:catalog", naming: null, state: "terminal", outcome: "mixed", request: { contractVersion: 1, operationId: operation("5"), action: "checkIn", items: [{ itemId: "catalog-item-1", passengerLegId: "catalog-leg-1", expectedRevision: 1, input: {} }, { itemId: "catalog-item-2", passengerLegId: "catalog-leg-2", expectedRevision: 1, input: {} }] } }),
  receipt: partyReceiptSchema.parse({ operationId: operation("5"), action: "checkIn", createdAt: "2026-10-10T15:00:00.000Z", updatedAt: "2026-10-10T15:00:00.000Z", progress: "finished", resolution: "resolved", outcome: "mixed", items: [{ itemId: "catalog-item-1", passengerLegId: "catalog-leg-1", status: "confirmed", recoveryEligible: false }, { itemId: "catalog-item-2", passengerLegId: "catalog-leg-2", status: "rejected", code: "SYNTHETIC_REVIEW", recoveryEligible: false }], groups: [] }),
  message: "Each synthetic passenger item retains its own outcome.",
};
export const catalogTrainingOriginal = {
  ...retainedTrainingApplySummarySchema.parse({ kind: "training-apply", ...identity, runId: "catalog-run", sourceGeneration: 1, importedRecordId: "catalog-external-flight", syntheticFlightId: "catalog-flight", naming: null, state: "uncertain", request: { operationId: operation("6"), workstationId: "catalog-desk", expected: { flightRevision: 1 } } }),
  message: "Synthetic imported change result remains unconfirmed.",
};
export const catalogRetainedOriginals = retainedOriginalIndexSchema.parse([
  { kind: "run-command", ...identity, runId: "catalog-run", sourceGeneration: 1, naming: null, state: "uncertain", envelope: { operationId: operation("2"), command: "changeGate", workstationId: "catalog-desk", expected: { flightRevision: 1 }, payload: { flightLegId: "catalog-flight", gate: "B14" } } },
  { kind: "naming-request", ...identity, credentialDigest: "0".repeat(64), browserReferenceId: "catalog-browser", state: "uncertain", request: { action: "association.save", input: { operationId: operation("3"), profileId: "catalog-profile", station: "JFK", expectedBrowserRevision: 0 } } },
  { kind: "customer-local-edit", ...identity, sourceGeneration: 1, naming: null, state: "uncertain", request: { operationId: operation("4"), entity: { tenantId: identity.tenantId, namespace: "synthetic:catalog", kind: "passenger", id: "catalog-passenger" }, scope: { tenantId: identity.tenantId, installationId: "catalog-installation", environment: "controlled", workspaceId: identity.workspaceId }, schemaRevision: 1, expectedContributionRevision: 1, changes: [{ fieldId: "custom.catalog-tenant.assistance", definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "Synthetic assistance desk." } } }] } },
  ...[catalogSourceOriginal, catalogPartyOriginal, catalogTrainingOriginal].map(({ message, ...record }) => { const { receipt, ...summary } = "receipt" in record ? record : { ...record, receipt: undefined }; return summary; }),
]);
const facts = { gate: catalogFlight.gate, aircraftId: catalogFlight.aircraftId, scheduledDeparture: catalogFlight.scheduledDeparture, scheduledArrival: catalogFlight.scheduledArrival, estimatedDeparture: catalogFlight.estimatedDeparture, estimatedArrival: catalogFlight.estimatedArrival, counts: { booked: 2, accepted: 1, boarded: 0, bagsAccepted: 1, bagsLoaded: 0 } };
export const catalogTraining: NonNullable<OperatingContext["training"]> = operatingContextSchema.parse({ id: "catalog-workspace", workspaceId: "catalog-workspace", tenantId: "catalog-tenant", name: "Synthetic training workspace", mode: "training", role: "facilitator", runRole: "facilitator", airlines: ["LAB"], stations: ["JFK"], visibilityVersion: 1, sourceGeneration: 1,
  training: { importedFlight: sourceView.records[0], syntheticFlightId: catalogFlight.id, sourceGeneration: 1, currentExternalFlight: { ...sourceView.records[0], provenance: { ...sourceView.records[0]!.provenance, sourceRevision: 2 }, data: { ...sourceView.records[0]!.data, gate: "B14" } }, overlayReady: true, comparison: { imported: facts, current: { ...facts, gate: "B14", counts: { ...facts.counts, accepted: 2 } }, synthetic: facts } },
}).training!;
