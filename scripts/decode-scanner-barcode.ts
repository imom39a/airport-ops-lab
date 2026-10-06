import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { decodePdf417, pdf417DecoderVersion } from "../tests/support/pdf417-decoder.ts";

const [imagePath, expectedPayloadPath] = process.argv.slice(2);
if (!imagePath) throw new Error("Usage: node --import tsx scripts/decode-scanner-barcode.ts <PNG file> [exact payload file]");
const bytes = Buffer.from(await decodePdf417(await readFile(imagePath)));
if (expectedPayloadPath) assert.deepEqual(bytes, await readFile(expectedPayloadPath));
console.log(JSON.stringify({ decoder: pdf417DecoderVersion, format: "PDF417", byteLength: bytes.length, rawPayload: bytes.toString("ascii"), payloadHex: bytes.toString("hex"), exactMatch: expectedPayloadPath ? true : null }, null, 2));
