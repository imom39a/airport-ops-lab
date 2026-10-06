import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { renderLabPdf417 } from "@airline/contracts/pdf417";
import { decodePdf417 } from "../support/pdf417-decoder.ts";

const golden = JSON.parse(readFileSync(new URL("../fixtures/scanner/bcbp-golden.json", import.meta.url), "utf8"));

test("the displayed PDF417 PNG independently decodes every original payload byte", async () => {
  const payload = golden.lab[0].rawPayload;
  const png = await renderLabPdf417(payload);
  const decoded = await decodePdf417(png);
  assert.deepEqual(Buffer.from(decoded), Buffer.from(payload, "ascii"));
});

test("independent decoding preserves trailing external fixture spaces", async () => {
  assert.deepEqual(Buffer.from(await decodePdf417(await renderLabPdf417(golden.external.rawPayload))), Buffer.from(golden.external.rawPayload, "ascii"));
});

test("an unsupported or malformed payload fails rendering instead of producing a placeholder", async () => {
  await assert.rejects(renderLabPdf417("malformed"));
  await assert.rejects(decodePdf417(Uint8Array.from([0, 0, 0, 0])));
});
