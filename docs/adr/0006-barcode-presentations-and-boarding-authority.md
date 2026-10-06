---
status: accepted
date: 2026-10-05
---

# Treat barcode scans as presentations to the boarding authority

The user selected emulated decoded BCBP output over WebSocket for the first
scanner experiment. Use a documented synthetic profile for one passenger and
one operating leg. Verify the profile with independent fixtures and barcode
decoding. Optical recognition and broad airline compatibility remain later scope.

A valid presentation automatically requests boarding through the existing
authorized command boundary. Capture and validation remain distinct from
confirmed boarding, rejection, or an unknown outcome. This adds device input
without creating another operational authority. It also retains the current
document, acceptance, hold, time-window, flight-mode, and reader-readiness checks.

The [scanner specification](../specifications/boarding-pass-scanner-requirements.md)
owns the accepted profile, pairing, and lifecycle decisions. It is published
ready-for-agent; publication does not establish implementation acceptance.
