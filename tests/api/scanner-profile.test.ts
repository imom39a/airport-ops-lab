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
