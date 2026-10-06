# Lab BCBP profile v1

Frozen on 2026-10-05 for the synthetic scanner experiment. Profile identifier:
`lab-bcbp-v1`. Encoded M-format version: `6`. The
[scanner requirements](boarding-pass-scanner-requirements.md) and ADR 0008 own
the operational boundary. The profile encodes one passenger and one operating
leg. Parsing does not establish an issued credential or boarding authority.

## Encoded bytes

The decoded payload is printable ASCII. The WebSocket JSON string preserves
every byte. There is no prefix or suffix framing. Do not trim, transliterate,
truncate, normalize or strip line terminators. Reject fields that do not fit.
Payload parsing accepts only the two measured conditional forms below.

Offsets start at zero. Text padding uses ASCII space (`20` hex). Numeric padding
uses ASCII zero. The lab encoder emits exactly 156 bytes.

| Field | Offset | Bytes | Lab encoding |
| --- | ---: | ---: | --- |
| Format | 0 | 1 | `M` |
| Operating legs | 1 | 1 | `1` |
| Passenger name | 2 | 20 | Uppercase `FAMILY/GIVEN`; right space padding |
| Electronic ticket | 22 | 1 | `E` |
| Reservation locator | 23 | 7 | Uppercase alphanumeric; right space padding |
| Departure airport | 30 | 3 | Three uppercase letters |
| Arrival airport | 33 | 3 | Three uppercase letters |
| Operating carrier | 36 | 3 | `LAB`, a synthetic designator |
| Flight number | 39 | 5 | 1–5 decimal digits; left zero pad to 4, right space pad to 5 |
| Origin flight date | 44 | 3 | Day of year `001`–`366` |
| Compartment | 47 | 1 | `Y` for Main, `J` for Premium |
| Seat | 48 | 4 | 1–3 digit row plus seat letter; left zero padding |
| Check-in sequence | 52 | 5 | 1–5 decimal digits; left zero pad to 4, right space pad to 5 |
| Passenger status | 57 | 1 | `1`; printed issuance evidence |
| Conditional length | 58 | 2 | Uppercase hexadecimal `60` = 96 bytes |
| Version indicator | 60 | 1 | `>` |
| Version | 61 | 1 | `6` |
| Unique section length | 62 | 2 | `0B` = 11 bytes |
| Passenger description | 64 | 1 | Space |
| Check-in source | 65 | 1 | Space |
| Issuance source | 66 | 1 | Space |
| Issuance date | 67 | 4 | Last year digit plus three day-of-year digits |
| Document type | 71 | 1 | `B` |
| Issuing carrier | 72 | 3 | `LAB` |
| Repeated section length | 75 | 2 | `2A` = 42 bytes |
| Repeated section | 77 | 42 | Fields below |
| Airline-use data | 119 | 37 | `LAB1:` then 32 uppercase hexadecimal reference bytes |

The repeated section keeps every fixed slot: airline numeric code (3), serial
number (10), selectee indicator (1), international document verification (1),
marketing carrier (3), frequent flyer carrier (3), frequent flyer number (16),
ID indicator (1), free baggage allowance (3), and fast track (1). The first 41
bytes are spaces. Fast track is `N`. These values make no entitlement claim.

The opaque reference is generated for one issuance. It is not derived from the
passenger, seat, name or locator. A UUID can be represented as its 32 uppercase
hexadecimal digits without hyphens. The service maps that reference immutably to
the original run, document, document revision, frozen issued facts, original
virtual credential and exact payload. A reference alone grants no access.
Reprints reuse that mapping. Superseded mappings retain their old payload.

## Measured external input

The parser also accepts the published v6 minimal conditional form `06>60000`:
outer length 6, version `>6`, empty unique block `00`, empty repeated block `00`,
and no airline-use data. This form has no lab issuance reference. The published
`DESMARAIS/LUC` example retains its original padded carrier, flight, seat and
sequence bytes. It parses without gaining operational authority.

For full 11/42 input, the parser retains the raw unique, repeated and airline-use
sections. A `LAB1:` reference must fit the complete declared 37 byte form.
Another airline-use value is structurally readable but has no registered lab
issuance. Full input may carry a different operating carrier or compartment
letter. This is a bounded parser measurement, not real airline compatibility.

## Dates and unsupported input

`flightDate` input is an exact `YYYY-MM-DD` operating-flight origin date. Date
conversion uses UTC calendar arithmetic. It does not interpret a local midnight
as the workstation timezone. The flight day has no encoded year. Resolve it
only from explicit authorized dated-flight candidates. More than one matching
date fails with `BCBP_DATE_AMBIGUOUS`; no match fails with
`BCBP_DATE_NOT_FOUND`. Day 366 can match only a leap-year date.

`issuanceDate` is the date supplied by saved original issuance facts. The barcode
stores only the final year digit and day of year. Resolve it only against saved
original issuance-date candidates. Do not infer a decade from the current date.
The minimal external form has no issuance date. December/January flight and
issuance dates may belong to different years.

Malformed lengths, incomplete fields, invalid padding and non-ASCII input reject
with `BCBP_MALFORMED`. Input fields that cannot be encoded reject with
`BCBP_FIELD_INVALID`. Extra legs, other versions, ticket indicators, formats,
conditional forms and security trailers have explicit `BCBP_UNSUPPORTED_*`
errors. There is no signature verification, encrypted payload, optical reader
protocol, real carrier authentication or broad Resolution 792 conformance claim.

## Independent verification

The oracle generator imports no lab codec. It uses pinned
[bcbp 6.0.2](https://github.com/georgesmith46/bcbp/tree/3b8f176dae9c0fa4e92f1069e5c1294cbf66a9ef)
to produce frozen synthetic byte fixtures. A separately maintained
[BoardingPassKit 2.3.5](https://github.com/anomaddev/BoardingPassKit/tree/ef3b329e71605a9582ee674bd5ed9c1c71f3904d)
parser checks them with whitespace and leading-zero normalization disabled.
Its library-level conformance claims do not become this lab's claims.

Service PNG rendering uses
[bwip-js 4.11.4](https://github.com/metafloor/bwip-js/tree/4dcf6129ba4bcd7de760e7bd4e400bca11473ccf).
Independent image decoding uses the reader from
[zxing-wasm 3.1.4](https://github.com/Sec-ant/zxing-wasm), which wraps ZXing-C++.
The [profile verification guide](../development/scanner-profile-verification.md)
records passing PNG and payload checks, commands and the exact decoder source
commit. Rendering failure fails barcode acceptance. Runtime input remains
decoded payload.
