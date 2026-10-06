import { readFile, mkdir, writeFile } from "node:fs/promises";
import { encode } from "bcbp";

// This oracle intentionally imports no lab codec. Fixture bytes come from the
// separately maintained, pinned bcbp encoder. The README sample is literal.
const path = new URL("../tests/fixtures/scanner/bcbp-golden.json", import.meta.url);
const samples = [
  { id: "leap-day", passengerName: "DEMOPAX/ALPHA", reservationLocator: "DEMO01", departureAirport: "JFK", arrivalAirport: "LAX", flightNumber: "0071", flightDate: "2024-02-29", compartmentCode: "Y", seatNumber: "1A", checkInSequenceNumber: "0001", issuanceDate: "2024-02-28", issuanceReference: "A00102030405060708090A0B0C0D0E0F" },
  { id: "new-year", passengerName: "DEMOPAX/ALPHA", reservationLocator: "DEMO02", departureAirport: "LAX", arrivalAirport: "JFK", flightNumber: "0007", flightDate: "2025-01-01", compartmentCode: "J", seatNumber: "12C", checkInSequenceNumber: "0025", issuanceDate: "2024-12-31", issuanceReference: "B00102030405060708090A0B0C0D0E0F" },
  { id: "leap-last-day", passengerName: "DEMOPAX/ALPHA", reservationLocator: "DEMO03", departureAirport: "JFK", arrivalAirport: "LAX", flightNumber: "0071", flightDate: "2024-12-31", compartmentCode: "Y", seatNumber: "1A", checkInSequenceNumber: "0001", issuanceDate: "2024-12-30", issuanceReference: "C00102030405060708090A0B0C0D0E0F" },
];
const generated = {
  primaryTool: { package: "bcbp", version: "6.0.2", commit: "3b8f176dae9c0fa4e92f1069e5c1294cbf66a9ef" },
  published: {
    source: "https://github.com/georgesmith46/bcbp/blob/3b8f176dae9c0fa4e92f1069e5c1294cbf66a9ef/README.md",
    flightDate: "2020-08-13",
    rawPayload: "M1DESMARAIS/LUC       EABC123 YULFRAAC 0834 226F001A0025 106>60000",
  },
  external: {
    description: "Synthetic full-form fixture without a lab issuance reference; trailing airline-use spaces are deliberate.",
    rawPayload: encode({ data: {
      passengerName: "DEMOPAX/BETA", issuanceDate: new Date("2024-02-28T00:00:00.000Z"),
      documentType: "B", boardingPassIssuerDesignator: "LAB",
      legs: [{ operatingCarrierPNR: "DEMO04", departureAirport: "JFK", arrivalAirport: "LAX",
        operatingCarrierDesignator: "LAB", flightNumber: "0071", flightDate: new Date("2024-02-29T00:00:00.000Z"),
        compartmentCode: "Y", seatNumber: "001A", checkInSequenceNumber: "0001", passengerStatus: "1",
        fastTrack: false, airlineInfo: "UNREGISTERED   " }],
    } }),
  },
  lab: samples.map(({ id, ...input }) => ({ id, input, rawPayload: encode({ data: {
    passengerName: input.passengerName,
    issuanceDate: new Date(`${input.issuanceDate}T00:00:00.000Z`),
    documentType: "B",
    boardingPassIssuerDesignator: "LAB",
    legs: [{
      operatingCarrierPNR: input.reservationLocator,
      departureAirport: input.departureAirport,
      arrivalAirport: input.arrivalAirport,
      operatingCarrierDesignator: "LAB",
      flightNumber: input.flightNumber,
      flightDate: new Date(`${input.flightDate}T00:00:00.000Z`),
      compartmentCode: input.compartmentCode,
      seatNumber: input.seatNumber.padStart(4, "0"),
      checkInSequenceNumber: input.checkInSequenceNumber,
      passengerStatus: "1",
      fastTrack: false,
      airlineInfo: `LAB1:${input.issuanceReference}`,
    }],
  } }) })),
};
const output = `${JSON.stringify(generated, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if (await readFile(path, "utf8") !== output) throw new Error("Independent scanner fixtures differ from their pinned source.");
} else {
  await mkdir(new URL(".", path), { recursive: true });
  await writeFile(path, output);
}
