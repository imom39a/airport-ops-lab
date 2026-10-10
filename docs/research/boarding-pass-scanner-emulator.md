# Boarding pass scanner emulator research

Date: 2026-10-05. Status: source research for idea refinement. The
[scanner specification](../specifications/boarding-pass-scanner-requirements.md)
owns accepted product choices. This note records source findings,
profile evidence, and design pitfalls. It does not claim airline device conformance.

## Source findings

**Official standard overview.** IATA associates BCBP with Resolution 792. Its
Common Use page identifies version 8 as effective from June 2020. PDF417 is the
default printed format; printed passes can also use Aztec, Data Matrix, or QR.
Mobile passes use those three matrix formats. The same page links the older
seventh implementation guide. Pin the chosen edition; do not assume that guide
is the latest normative standard.
[IATA Common Use Standards](https://www.iata.org/en/programs/passenger/common-use/).

**Guide findings.** BCBP can contain multiple flight legs. Mandatory fields retain
their positions even when unavailable; padding and leading zeros matter. The
guide identifies operating carrier, flight number, flight date, departure airport,
and check-in sequence as identification inputs. The optional security block can
carry a digital signature; ordinary data remain readable independently of it.
The guide separates scanned data from DCS boarding control and notes that
unrefreshed passes retain issuance-time information. It directs exact one-leg
encoding to Resolution 792 and does not define a universal visual pass layout.
These findings come from sections 2.1.1, 2.2.1, 2.2.2, 2.2.5, 2.3.2, 2.4, and 2.6.
[IATA seventh implementation guide](https://www.iata.org/contentassets/1dccc9ed041b4f3bbdcf8ee8682e75c4/2021_03_02-bcbp-implementation-guide-version-7-.pdf).

**Date interpretation.** IATA's public AIDM glossary describes flight date as a
day-of-year value. It describes issuance date as the final year digit plus
day-of-year. Both glossary entries have status Proposed and cite Resolution 792.
They explain the ambiguity; they do not replace the normative layout.
[Flight date](https://airtechzone.iata.org/aidm_model/24.1/EARoot/EA5/EA2/EA4/EA2/EA1/EA10773.htm),
[issuance date](https://airtechzone.iata.org/aidm_model/25.1/EARoot/EA5/EA2/EA4/EA2/EA1/EA10464.htm).

**Device scope.** IATA ITPS defines DCS-to-device exchanges and responses,
including boarding gate readers and self-boarding gates. A browser emulator
does not establish compatibility with those hardware protocols.
[IATA ITPS](https://www.iata.org/itps/).

**Captured workflow claim.** KT page 79 describes raw scan data, reader identity,
decoding, passenger identification, and subsequent reader, seat-change, duplicate,
and preboard audits. It calls raw data encrypted. Screenshot 142 repeats that
claim but supplies no encryption contract. This could describe a proprietary
transport; it does not establish that BCBP encoding itself is encryption.
[KT page 79](../../context/source-captures/knowledge-transfer-2026-10-04/pages/079.txt).
The unchanged screenshot was checked locally.

## Candidate first subset

The design interview records the accepted single-passenger, single-leg synthetic
profile, decoded-output emulator, and PDF417 display. The exact BCBP M-format
profile remains pending. Independent image decoding verifies the
rendered barcode; interactive camera capture is a separate capability.

Freeze the selected tested profile's field definitions, lengths, padding,
version, and conditional-block framing. A pinned primary codec and independent
fixtures can support a named Lab BCBP profile; its declared version must match
the encoded version. Current Resolution 792 conformance requires checking its
accepted normative layout. The public guide alone does not supply that layout.
The selected synthetic profile can earn measured interoperability without that
broader claim. Initially exclude multi-leg issuance and signature verification.
If an unsupported version, extra leg, or security block appears, report that
explicitly. Never represent an unverified signature as verified authenticity.

For independent verification, keep image decoding distinct from payload parsing,
record resolution, and boarding commitment. Runtime scanner input starts with
decoded payload in this version. Resolution uses the authorized run and its dated
operating-flight records. The existing boarding command remains the final
authority. A readable barcode must not bypass acceptance, current gate/reader
readiness, holds, or duplicate handling.
The current command already checks document identity and dated-flight ownership.
[Domain boarding handler](../../packages/domain/src/index.ts).

## Proposed employee journey

1. Open a dated flight in Gate. Bind the reader and complete readiness.
2. Open a separate scanner emulator tab. Pair it to that Gate workstation
   and reader. Show the flight, date, route, gate, and connection state.
3. Load the flight's synthetic passengers and their existing issued passes.
   Show passengers without an issued pass without manufacturing a credential.
4. Select a pass and press Scan. Send its captured barcode payload over
   WebSocket. Decoded scanner output is the accepted first step; camera or
   interactive image decoding is a separate capability.
5. Display the captured scan and authoritative result in Gate and the
   emulator. The user selected automatic boarding requests through the existing
   checks. The design interview records accepted pairing, presence, and recovery.

The selected flight currently belongs to each browser's UI state. Pairing must
identify that desk's context rather than infer a service-wide open flight.
[Flight selection](../../legacy/workstation/src/App.tsx).
Pause scan admission when that context changes. An admitted scan retains its
original flight and reader binding; it cannot move to another open flight.

Preserve the issuance represented by each scanned pass. An issuance mapping
must retain its run, document, and revision. Resolving its passenger and then
substituting the passenger's latest virtual token would admit an outdated pass.
An old pass stays old until the emulator explicitly loads the replacement.
The current command checks document revision and seat; reprints and seat changes
have different issuance effects.
[Document and boarding rules](../../packages/domain/src/index.ts).

## Design pitfalls and evidence to earn

- Preserve the original payload bytes and field padding. Strip only a declared
  scanner framing suffix. Do not apply a general whitespace trim.
- Resolve the year from the selected run's dated flight and declared origin-date
  convention. Never guess using the workstation's current year. Test leap day,
  day 366, midnight, and a December/January boundary. Ambiguous matches stop.
- Treat names, seat labels, and printed status as issuance-time evidence. A name
  alone is not a unique passenger key. A stale seat requires current-state
  resolution and a declared exception policy.
- Keep barcode detection, BCBP parsing, signature status, and business decisions
  distinct in the result. Parsing proves structure, not entitlement or boarding.
- Independently decode the rendered image and exercise the resulting payload
  through the command path. Check malformed lengths, wrong flight, stale
  document, duplicate scan, and lost reply. An unreadable generated image fails
  rendering verification; interactive image capture is outside the first version.
  A successful retry must recover the original operation rather than add an
  effect. Decode failures must produce no operational write.
- Claim only the selected synthetic profile and PDF417 after an independent
  decoder and outcome checks pass. Other symbologies are future scope.
  Hardware emulation, cryptographic trust,
  security-checkpoint decisions, and real airline acceptance need separate
  contracts and evidence.

The scanner specification owns accepted choices and the published test seams.
No parser, barcode library, device protocol, or application change was
implemented here.

## Independent tooling candidates

The pinned [bcbp primary implementation](https://github.com/georgesmith46/bcbp/tree/bf440790811bda49250c48afd834083a5b328245)
is a candidate fixture encoder. It declares version 6 support and can truncate
overlong fields, so fixture construction needs explicit field validation.
The separately maintained
[BoardingPassKit implementation](https://github.com/anomaddev/BoardingPassKit/tree/ef3b329e71605a9582ee674bd5ed9c1c71f3904d)
is a candidate independent BCBP parser. Supply the run's reference year and
disable normalization when checking exact bytes.

[bwip-js](https://github.com/metafloor/bwip-js/tree/4dcf6129ba4bcd7de760e7bd4e400bca11473ccf)
provides PDF417 symbol generation. It does not establish BCBP field correctness.
[ZXing-C++](https://github.com/zxing-cpp/zxing-cpp/tree/2ecec3f5be0ee803f6e14a5a2c7028c0cfe525b4)
provides an independent PDF417 image decoder. These are inspected candidates;
no dependency or exact profile was selected or installed by this research.
