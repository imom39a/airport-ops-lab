# Scanner profile and wire verification

Verified on 2026-10-05 with Node 24.18.1 and pnpm 11.19.0. This covers ticket 01's
profile, shared wire contracts and independent tools. Gate/service/browser and
process acceptance remain separate tickets. The
[profile](../specifications/lab-bcbp-profile-v1.md) is frozen at `lab-bcbp-v1`,
M-format version 6, one passenger and one operating leg.

## Public APIs and proofs

`@airline/contracts` exports `encodeLabBcbp`, `parseLabBcbp`,
`resolveLabBcbpFlightDate`, `resolveLabBcbpIssuanceDate`, `LabBcbpError` and the
input schema. `@airline/contracts/scanner` owns Gate enrollment, pairing,
arming/pause, exact scan frames, state, frozen issued pass, roster, history,
original recovery and facilitator fault schemas. `@airline/contracts/pdf417`
provides the Node PNG renderer.

Profile parsing preserves exact padded fields and the original raw payload.
References are opaque issuance correlations. A valid external fixture without a
registered lab reference parses with `issuanceReference: null`. It cannot create
an operational credential. The shared issuance view validates its encoded
reference. Boarded requires its original committed `boardPassenger` receipt,
matching operation and run, exact payload and dated flight. An empty or otherwise
malformed bounded payload can enter the durable scanner path before parsing.
Not received requires `fenced: true`.

The user accepted the independent fixture/parser/image seam. Each primary
behavior was implemented through red then green public-boundary tests:

| Cycle | Red observation | Green proof |
| --- | --- | --- |
| Encoder | Public codec export absent | Exact pinned external encoder bytes |
| Name length | Overlong input did not reject | Explicit field error; no truncation |
| Payload parser | Public parser export absent | Separately maintained parser extracts identical padded fields and reference |
| Dates | Public resolver exports absent | Explicit original candidates; ambiguous year/decade reject |
| Conditional forms | Unmeasured minimal blocks with airline data were accepted | Two declared forms only |
| Scan frame | Shared scanner subpath absent | Exact raw bytes; hidden passenger metadata rejects |
| State/recovery | Shared view exports absent | Unsafe canScan and unfenced absence reject |
| Empty payload | Transport rejected input before parsing history | Empty decoded input remains recordable |
| Issuance view | Altered reference passed view validation | View reference matches encoded bytes |
| Original success | Altered payload passed Boarded validation | Exact original payload and committed receipt required |
| PDF417 | Public renderer module absent | Actual PNG independently decodes byte for byte |

Supplemental profile boundaries cover leading zeros, padding, repeated names,
leap day, non-leap rejection, day 366, December/January, invalid dates, unsupported
version/legs/security, broken lengths, truncated optional data, non-ASCII bytes,
and a CRLF suffix. Full-date input permits no time-of-day suffix. Encoding uses
the supplied origin calendar date; UTC arithmetic keeps midnight independent of
the workstation timezone. The boundary suite also runs under America/New_York
and Pacific/Auckland.

## Independent measurement

The frozen fixture file has SHA-256
`a12306dab6b462e545263ba29c8675de8064d96b8487c92425ed4e323aee1433`.
The oracle uses bcbp 6.0.2 at commit
`3b8f176dae9c0fa4e92f1069e5c1294cbf66a9ef`. The published minimal example
is copied unchanged from that project's README. Synthetic full-form fixtures
come from that encoder, which imports no lab codec.

The independent payload parser is BoardingPassKit 2.3.5 at
`ef3b329e71605a9582ee674bd5ed9c1c71f3904d`. All trimming and leading-zero
normalization are disabled. The renderer is bwip-js 4.11.4 at
`4dcf6129ba4bcd7de760e7bd4e400bca11473ccf`. It uses full PDF417, seven columns,
error-correction level 5, scale 3, white background and 12-unit padding.
The optical decoder is zxing-wasm 3.1.4, wrapping ZXing-C++ commit
`0b2d9a8fc81f420f369928c24331091ff0525976`. It loads its pinned local WASM
binary and compares decoder byte arrays. It performs no network fetch.

| Fixture | Raw bytes | PNG bytes | Width × height | Exact decode |
| --- | ---: | ---: | --- | --- |
| Published minimal | 66 | 10069 | 636 × 207 | Passed |
| External trailing spaces | 134 | 13124 | 636 × 261 | Passed, including three final spaces |
| Leap day | 156 | 14185 | 636 × 279 | Passed |
| New year | 156 | 14342 | 636 × 279 | Passed |
| Leap last day | 156 | 14283 | 636 × 279 | Passed |

All five symbols were rendered and optically decoded. Invalid image input fails
the decoder. Malformed payload input fails the renderer. This measures only the
declared synthetic profile, renderer configuration and independent decoding.
It establishes no physical-reader, signature, real-carrier or broad normative
compatibility claim.

## Reproduce

```sh
node --import tsx scripts/generate-scanner-fixtures.ts --check
node --import tsx --test tests/api/scanner-profile.test.ts tests/api/scanner-contracts.test.ts tests/api/scanner-pdf417.test.ts
TZ=America/New_York node --import tsx --test tests/api/scanner-profile.test.ts
TZ=Pacific/Auckland node --import tsx --test tests/api/scanner-profile.test.ts
node --import tsx scripts/verify-scanner-profile.ts --output /tmp/scanner-profile
node --import tsx scripts/decode-scanner-barcode.ts /tmp/scanner-profile/leap-day.png /tmp/scanner-profile/leap-day.payload.bin
pnpm typecheck
```

The verification runner emits byte/image hashes, dimensions and pinned source
versions. The decode CLI can inspect a PNG taken from the actual emulator's
`barcode.dataUrl`. Its expected payload file must contain those exact saved
bytes without an added newline. Successful decode alone does not prove boarding;
the service and browser acceptance must correlate the original operation.
