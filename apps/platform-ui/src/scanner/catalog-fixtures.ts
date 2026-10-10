import { encodeLabBcbp, LAB_BCBP_PROFILE } from "@airline/contracts";
import { issuedPassSchema, scannerAttemptSchema, scannerRosterSchema, scannerStateSchema } from "@airline/contracts/scanner";
import { catalogFlight } from "../catalog/fixtures";
import { catalogBarcode } from "./catalog-barcode";

export const catalogPairingId = "22222222-2222-4222-8222-222222222222";
export const catalogArmId = "33333333-3333-4333-8333-333333333333";
const gateContextId = "44444444-4444-4444-8444-444444444444";
export const catalogIssuedPass = issuedPassSchema.parse({
  issuedReference: "A".repeat(32), profile: LAB_BCBP_PROFILE, runId: "catalog-run", passengerLegId: "catalog-leg-1", documentId: "catalog-document", documentRevision: 1,
  passenger: { id: "catalog-passenger-1", givenName: "Avery", familyName: "Example" }, reservationLocator: "LAB123", flight: catalogFlight, seat: "12A", issuedAt: "2026-10-10T15:00:00.000Z",
  rawPayload: encodeLabBcbp({ passengerName: "EXAMPLE/AVERY", reservationLocator: "LAB123", departureAirport: "JFK", arrivalAirport: "BOS", flightNumber: "123", flightDate: "2026-10-10", compartmentCode: "Y", seatNumber: "12A", checkInSequenceNumber: "1", issuanceDate: "2026-10-10", issuanceReference: "A".repeat(32) }),
  barcode: { symbology: "PDF417", mediaType: "image/png", dataUrl: catalogBarcode },
});
export const catalogScannerState = scannerStateSchema.parse({
  gateContextId, pairing: { id: catalogPairingId, gateContextId, runId: "catalog-run", tenantId: "catalog-tenant", workspaceId: "catalog-workspace", actorId: "catalog-actor", workstationId: "catalog-desk", readerId: "catalog-reader", readerBindingRevision: 1, flightLegId: catalogFlight.id, flight: catalogFlight, status: "active", createdAt: "2026-10-10T15:00:00.000Z" },
  armVersion: 1, gateOnline: true, emulatorOnline: true, armed: true, armId: catalogArmId, canScan: true, unresolvedScanId: null, reason: null,
});
export const catalogRoster = scannerRosterSchema.parse({ pairing: catalogScannerState.pairing, passengers: [{ passengerLegId: "catalog-leg-1", passengerName: "Avery Example", seat: "12A", accepted: true, boarded: false, holdReason: null, currentIssuedReference: catalogIssuedPass.issuedReference }, { passengerLegId: "catalog-leg-2", passengerName: "Sam Sample", seat: null, accepted: false, boarded: false, holdReason: "Synthetic document review", currentIssuedReference: null }] });
export const catalogRejectedScan = scannerAttemptSchema.parse({
  scanId: "11111111-1111-4111-8111-111111111111", pairingId: catalogPairingId, armId: catalogArmId,
  runId: "catalog-run", tenantId: "catalog-tenant", workspaceId: "catalog-workspace", actorId: "catalog-actor", workstationId: "catalog-desk", readerId: "catalog-reader", flightLegId: "catalog-flight", readerBindingRevision: 1,
  rawPayload: "SYNTHETIC MALFORMED CATALOG PAYLOAD", admittedAt: "2026-10-10T15:00:00.000Z", status: "rejected", issuedPass: null, operationId: null, receipt: null, error: { code: "MALFORMED_PAYLOAD", message: "Synthetic malformed payload example." },
});
export const catalogUncertainScan = scannerAttemptSchema.parse({ ...catalogRejectedScan, scanId: "66666666-6666-4666-8666-666666666666", status: "outcome-unknown", rawPayload: catalogIssuedPass.rawPayload, issuedPass: catalogIssuedPass, error: null });
