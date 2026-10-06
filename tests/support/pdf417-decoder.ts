import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { prepareZXingModule, readBarcodes, ZXING_CPP_COMMIT, ZXING_WASM_VERSION } from "zxing-wasm/reader";

const require = createRequire(import.meta.url);
const wasm = Uint8Array.from(readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm")));
// Use the pinned local binary. Verification must work without fetching a CDN.
prepareZXingModule({ overrides: { wasmBinary: wasm.buffer } });

export const pdf417DecoderVersion = { package: "zxing-wasm", version: ZXING_WASM_VERSION, zxingCppCommit: ZXING_CPP_COMMIT };

/** Independent optical decoding. No lab codec or rendering imports. */
export async function decodePdf417(image: Uint8Array): Promise<Uint8Array> {
  const results = await readBarcodes(image, { formats: ["PDF417"], tryHarder: true, maxNumberOfSymbols: 2 });
  if (results.length !== 1 || results[0]!.format !== "PDF417" || results[0]!.error) throw new Error("Independent PDF417 decoder did not recover exactly one valid symbol.");
  return results[0]!.bytes;
}
