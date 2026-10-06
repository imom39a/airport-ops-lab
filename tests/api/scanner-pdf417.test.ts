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
