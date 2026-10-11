# LTM synthetic BCBP profile v1

Profile identifier: `ltm-bcbp-v1`. This profile represents synthetic issuance.
It supports one adult passenger and one domestic operating leg. It does not
establish real carrier authentication or broad standards conformance.

The profile uses the measured 156-byte M-format version 6 full 11/42 conditional
layout in [Lab BCBP profile v1](lab-bcbp-profile-v1.md). The following fields differ:

| Field | Offset | Bytes | LTM encoding |
| --- | ---: | ---: | --- |
| Reservation locator | 23 | 7 | Exactly six uppercase alphanumeric characters and one space |
| Operating carrier | 36 | 3 | Explicit native carrier, two or three uppercase alphanumeric characters, right space padding |
| Issuing carrier | 72 | 3 | `LTM` |
| Airline-use data | 119 | 37 | `LTM1:` followed by 32 uppercase hexadecimal issuance-reference bytes |

LTM Airlines generates carrier `LTM`. The codec also preserves other explicitly
authorized synthetic operating carriers, including designators containing digits.
The issuing profile does not grant operational scope. Display labels do not
establish carrier identity.

The service freezes each issuance reference, original execution, document
revision, passenger facts, dated flight, seat and payload. Rendering uses those
saved bytes. Reprinting does not reissue. Reader retry and lost-reply recovery
resolve the original presentation and boarding receipt. Current authorization
still applies. Superseded and wrong-flight passes retain explicit rejection.

New generation validates the complete candidate graph and prospective pass fields
before admission. The generator rejects invalid locators, unsupported fields and
output that cannot be encoded. It retains existing operations on rejection.
Locators are display data within the reservation namespace. They do not join
passengers, reservations or flights.

Retained LAB issuances keep `lab-bcbp-v1` interpretation and exact saved payloads.
Their `LAB1:` references do not become LTM references. New LAB generation uses
six-character locators with the unchanged LAB encoder. Missing carrier fields on
old native records are backfilled from retained training-import provenance or
the original LAB-only fixture provenance. Saved receipts and issuance facts are
not rewritten.

The public probes in `tests/api/ltm-carrier-reader.test.ts` decode LTM passes with
the separately maintained `boarding-pass-kit` parser. They also decode the
rendered PDF417 with the independent ZXing decoder and exercise actual paired
reader validation, malformed and unsupported input, supersession, wrong flight,
lost reply, original-operation recovery and retained LAB restart.

The owned canonical initializer accepts `createInitialState(fixture, { runId,
preset, operatingCarrier: "LTM" })`. It preserves the complete deterministic
three-flight graph and validates prospective output before returning it. Initial
main-leg counts remain 96 booked, 56 accepted and 48 accepted bags. The departure
journey reaches 96 boarded and 50 loaded bags after the two desk bag acceptances.
The domain public probes preserve independent literal counts and independently
decode the canonical carrier/profile payload. They also reject incompatible
carrier, locator and passenger-output candidates before return.
