# Independent scanner byte fixtures

`bcbp-golden.json` contains the unmodified published v6 README example and four
synthetic full-form fixtures. The generator imports the pinned external `bcbp`
encoder. It never imports the lab codec. The verification script compares its
output with the separately maintained BoardingPassKit parser and independent
image decoder. The generated names and references are synthetic. They never enter an
operational run automatically.

The published example comes from
[bcbp 6.0.2 README](https://github.com/georgesmith46/bcbp/blob/3b8f176dae9c0fa4e92f1069e5c1294cbf66a9ef/README.md).
Its date is 2020-08-13. Keep the raw string unchanged. Its carrier and cabin values
are fixture data and are outside the lab issuance model. Its empty conditional
fields contain no lab reference.

Regenerate with `node --import tsx scripts/generate-scanner-fixtures.ts`.
Use `--check` to detect drift without writing. Fixture bytes are frozen in Git.
The three issued samples cover leap day, December/January and day 366. Two
samples repeat a passenger name but retain different opaque issuance references.
The fourth full-form sample contains unregistered airline-use data with three
trailing spaces. It tests exact byte preservation without a lab reference.

Run `node --import tsx scripts/verify-scanner-profile.ts --output <local-dir>`
to render all five symbols and decode them through pinned local ZXing-C++ WASM.
It records raw-byte and PNG hashes, dimensions and exact source versions.
Decode an emulator image independently with
`node --import tsx scripts/decode-scanner-barcode.ts <png> <exact-payload-file>`.
The expected payload file must contain the original bytes with no added newline.

No lab parser feeds the optical decoder. No optical decoder feeds the payload
encoder. All failures propagate. Do not replace an undecodable image with a
placeholder or approve only an encoder/parser round trip.
