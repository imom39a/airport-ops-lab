import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { BoardingPassDecoder } from "boarding-pass-kit";
import { encodeLabBcbp, parseLabBcbp, resolveLabBcbpFlightDate, resolveLabBcbpIssuanceDate } from "@airline/contracts";

const golden = JSON.parse(readFileSync(new URL("../fixtures/scanner/bcbp-golden.json", import.meta.url), "utf8"));

test("a synthetic issued pass encodes the exact bytes from the independent v6 encoder", () => {
  assert.equal(encodeLabBcbp(golden.lab[0].input), golden.lab[0].rawPayload);
});

test("issuing an overlong passenger name rejects instead of truncating identity", () => {
  assert.throws(() => encodeLabBcbp({ ...golden.lab[0].input, passengerName: "DEMOPAX/ALPHABETICALNAME" }), /BCBP_FIELD_INVALID/);
});

test("the opaque issuance reference and padded fields match a separately maintained parser", () => {
  const decoder = new BoardingPassDecoder();
  decoder.debug = false;
  decoder.trimWhitespace = false;
  decoder.trimLeadingZeroes = false;
  decoder.emptyStringIsNil = false;
  const independent = decoder.decode(golden.lab[0].rawPayload);
  const parsed = parseLabBcbp(golden.lab[0].rawPayload);
  const leg = independent.boardingPassLegs[0]!;
  assert.deepEqual({
    rawPayload: parsed.rawPayload, passengerName: parsed.passengerName,
    reservationLocator: parsed.reservationLocator, flightNumber: parsed.flightNumber,
    seatNumber: parsed.seatNumber, flightDayOfYear: parsed.flightDayOfYear,
    airlineUse: parsed.airlineUse,
  }, {
    rawPayload: independent.code, passengerName: independent.passengerName,
    reservationLocator: leg.pnrCode, flightNumber: leg.flightno,
    seatNumber: leg.seatno, flightDayOfYear: leg.julianDate,
    airlineUse: leg.conditionalData!.airlineUse,
  });
  assert.equal(parsed.issuanceReference, "A00102030405060708090A0B0C0D0E0F");
});

test("flight and issuance dates resolve only from explicit original dated candidates", () => {
  const parsed = parseLabBcbp(golden.lab[1].rawPayload);
  assert.equal(resolveLabBcbpFlightDate(parsed, ["2024-12-31", "2025-01-01"]), "2025-01-01");
  assert.equal(resolveLabBcbpIssuanceDate(parsed, ["2024-12-31"]), "2024-12-31");
  assert.throws(() => resolveLabBcbpFlightDate(parsed, ["2024-01-01", "2025-01-01"]), /BCBP_DATE_AMBIGUOUS/);
  assert.throws(() => resolveLabBcbpIssuanceDate(parsed, ["2024-12-31", "2044-12-31"]), /BCBP_DATE_AMBIGUOUS/);
});

test("unmeasured combinations of conditional blocks reject explicitly", () => {
  const withAirlineDataOnMinimalBlocks = golden.published.rawPayload.replace("06>60000", "07>60000X");
  assert.throws(() => parseLabBcbp(withAirlineDataOnMinimalBlocks), /BCBP_UNSUPPORTED_CONDITIONAL/);
});

test("the independently published minimal fixture parses without lab issuance authority", () => {
  const parsed = parseLabBcbp(golden.published.rawPayload);
  assert.deepEqual({ rawPayload: parsed.rawPayload, name: parsed.passengerName, carrier: parsed.operatingCarrierDesignator, flight: parsed.flightNumber, seat: parsed.seatNumber, sequence: parsed.checkInSequenceNumber, reference: parsed.issuanceReference }, {
    rawPayload: golden.published.rawPayload, name: "DESMARAIS/LUC       ", carrier: "AC ", flight: "0834 ", seat: "001A", sequence: "0025 ", reference: null,
  });
  assert.equal(resolveLabBcbpFlightDate(parsed, [golden.published.flightDate]), "2020-08-13");
});

test("a full external fixture keeps airline-use trailing spaces and has no lab reference", () => {
  const parsed = parseLabBcbp(golden.external.rawPayload);
  assert.equal(parsed.airlineUse, "UNREGISTERED   ");
  assert.equal(parsed.issuanceReference, null);
  assert.equal(parsed.rawPayload, golden.external.rawPayload);
});

test("day 366 resolves only within an explicitly supplied leap-year departure", () => {
  const parsed = parseLabBcbp(golden.lab[2].rawPayload);
  assert.equal(encodeLabBcbp(golden.lab[2].input), golden.lab[2].rawPayload);
  assert.equal(resolveLabBcbpFlightDate(parsed, ["2024-12-31"]), "2024-12-31");
  assert.throws(() => resolveLabBcbpFlightDate(parsed, ["2025-12-31"]), /BCBP_DATE_NOT_FOUND/);
  assert.throws(() => encodeLabBcbp({ ...golden.lab[0].input, flightDate: "2025-02-29" }), /BCBP_FIELD_INVALID/);
});

test("identical printed passenger names retain different opaque issuance references", () => {
  const first = parseLabBcbp(golden.lab[0].rawPayload);
  const second = parseLabBcbp(golden.lab[1].rawPayload);
  assert.equal(first.passengerName, second.passengerName);
  assert.notEqual(first.issuanceReference, second.issuanceReference);
});

const replaceBytes = (payload: string, offset: number, bytes: string) => payload.slice(0, offset) + bytes + payload.slice(offset + bytes.length);
for (const [name, change, code] of [
  ["extra legs", (raw: string) => replaceBytes(raw, 1, "2"), "BCBP_UNSUPPORTED_LEGS"],
  ["unmeasured version", (raw: string) => replaceBytes(raw, 61, "8"), "BCBP_UNSUPPORTED_VERSION"],
  ["security trailer", (raw: string) => raw + "^104ABCD", "BCBP_UNSUPPORTED_SECURITY"],
  ["wrong outer length", (raw: string) => replaceBytes(raw, 58, "FF"), "BCBP_MALFORMED"],
  ["short unique block", (raw: string) => replaceBytes(raw, 62, "0A"), "BCBP_UNSUPPORTED_CONDITIONAL"],
  ["unmeasured repeated block", (raw: string) => replaceBytes(raw, 75, "29"), "BCBP_UNSUPPORTED_CONDITIONAL"],
  ["zero day of year", (raw: string) => replaceBytes(raw, 44, "000"), "BCBP_MALFORMED"],
  ["wrong flight padding", (raw: string) => replaceBytes(raw, 39, "71   "), "BCBP_MALFORMED"],
  ["truncated optional data", (raw: string) => raw.slice(0, -1), "BCBP_MALFORMED"],
  ["scanner CRLF suffix", (raw: string) => raw + "\r\n", "BCBP_MALFORMED"],
  ["non ASCII input", (raw: string) => replaceBytes(raw, 2, "É"), "BCBP_MALFORMED"],
] as const) test(`profile rejects ${name} without normalization`, () => {
  assert.throws(() => parseLabBcbp(change(golden.lab[0].rawPayload)), new RegExp(code));
});
