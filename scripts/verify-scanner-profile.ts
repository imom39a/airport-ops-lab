import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { BoardingPassDecoder } from "boarding-pass-kit";
import { encodeLabBcbp, parseLabBcbp } from "@airline/contracts";
import { renderLabPdf417 } from "@airline/contracts/pdf417";
import { decodePdf417, pdf417DecoderVersion } from "../tests/support/pdf417-decoder.ts";

const fixturesPath = new URL("../tests/fixtures/scanner/bcbp-golden.json", import.meta.url);
const fixtureBytes = await readFile(fixturesPath);
const fixtures = JSON.parse(fixtureBytes.toString("utf8"));
const outputIndex = process.argv.indexOf("--output");
const outputDirectory = outputIndex < 0 ? null : process.argv[outputIndex + 1];
if (outputIndex >= 0 && !outputDirectory) throw new Error("--output requires a directory.");
if (outputDirectory) await mkdir(outputDirectory, { recursive: true });
const entries = [
  { id: "published-minimal", rawPayload: fixtures.published.rawPayload },
  { id: "external-trailing-spaces", rawPayload: fixtures.external.rawPayload },
  ...fixtures.lab,
];
const parser = new BoardingPassDecoder();
parser.debug = false;
parser.trimWhitespace = false;
parser.trimLeadingZeroes = false;
parser.emptyStringIsNil = false;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const measured = [];
for (const entry of entries) {
  if (entry.input) assert.equal(encodeLabBcbp(entry.input), entry.rawPayload);
  const parsed = parseLabBcbp(entry.rawPayload);
  const independent = parser.decode(entry.rawPayload);
  const leg = independent.boardingPassLegs[0]!;
  assert.deepEqual([parsed.rawPayload, parsed.passengerName, parsed.reservationLocator, parsed.flightNumber, parsed.seatNumber, parsed.flightDayOfYear], [independent.code, independent.passengerName, leg.pnrCode, leg.flightno, leg.seatno, leg.julianDate]);
  if (parsed.repeatedConditional.length) assert.equal(parsed.airlineUse, leg.conditionalData!.airlineUse);
  const png = await renderLabPdf417(entry.rawPayload);
  const expected = Buffer.from(entry.rawPayload, "ascii");
  assert.deepEqual(Buffer.from(await decodePdf417(png)), expected);
  if (outputDirectory) {
    await writeFile(join(outputDirectory, `${entry.id}.png`), png);
    await writeFile(join(outputDirectory, `${entry.id}.payload.bin`), expected);
  }
  measured.push({ id: entry.id, rawBytes: expected.length, payloadSha256: sha256(expected), pngBytes: png.length, pngSha256: sha256(png), width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
}
console.log(JSON.stringify({ profile: "lab-bcbp-v1", node: process.version, primaryEncoder: fixtures.primaryTool, separateParser: { package: "boarding-pass-kit", version: "2.3.5", commit: "ef3b329e71605a9582ee674bd5ed9c1c71f3904d" }, renderer: { package: "bwip-js", version: "4.11.4", commit: "4dcf6129ba4bcd7de760e7bd4e400bca11473ccf" }, independentDecoder: pdf417DecoderVersion, fixtureSha256: sha256(fixtureBytes), measured }, null, 2));
