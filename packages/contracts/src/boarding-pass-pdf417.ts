import bwipjs from "bwip-js/node";
import { parseLabBcbp } from "./boarding-pass.ts";

/** Service PNG output. Callers keep the exact issuance payload beside it. */
export async function renderLabPdf417(rawPayload: string): Promise<Buffer> {
  parseLabBcbp(rawPayload);
  const options = {
    bcid: "pdf417", text: rawPayload, binarytext: true, parse: false,
    scale: 3, columns: 7, eclevel: 5, padding: 12, backgroundcolor: "FFFFFF",
  };
  return await bwipjs.toBuffer(options);
}
