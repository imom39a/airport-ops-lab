---
status: accepted
date: 2026-10-05
---

# Bind each synthetic barcode to its original document issuance

Place an opaque lab-issued pass reference inside the documented airline-use
data of the selected BCBP profile. Bind that reference immutably to the original
run, boarding document revision, and exact issued payload. Pairing supplies the
reader context; the barcode supplies the presented issuance identity.

Passenger, flight, and seat fields alone can repeat across runs or superseded
documents. A passenger moving away from and back to the same seat must not make
an old pass current again. Resolving a scanned passenger and substituting the
newest credential would erase this boundary. Hidden emulator metadata would
also make the displayed barcode insufficient to reproduce the presentation.

The user accepted this choice in Q13 of the
[scanner specification](../specifications/boarding-pass-scanner-requirements.md).
The lab reference establishes local issuance correlation. It does not establish
real airline authenticity or signature verification. Exact framing remains
part of the documented profile and its independent verification.
