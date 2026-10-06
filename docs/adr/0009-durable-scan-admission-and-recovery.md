---
status: accepted
date: 2026-10-05
---

# Acknowledge scans only after durable admission

A socket send or transport reply does not establish a recoverable scan. The
service must validate the active reader pairing and armed context, then durably
record the scan identity, exact payload, and original context before
acknowledging receipt. Admission, the unresolved-reader slot, and context
revocation need an atomic order. Parsing failures remain recorded attempts even
when their passenger cannot be resolved; they do not fabricate boarding receipts.

A deliberate Scan creates a new attempt. Redelivery preserves its original
identity and content. If validation produces a boarding request, persist the
exact operation identity and command input before dispatch. Recovery retrieves
that operation's receipt. It must not regenerate a command using a newer pass
or infer success from the passenger's current boarded status.

Recovery reconciles both crash gaps: admission without a boarding receipt, and
committed boarding without a saved scanner result. A missing boarding receipt
does not prove that scanner admission never happened.

An absent lookup is insufficient while the original ingress could still arrive.
Before declaring an uncertain send Not received, fence its original context so
that it cannot be admitted later. This trades automatic delayed submission for
explicit new presentation. Admitted work remains recoverable under its original
context and applicable authorization; closing a context cannot undo a committed
boarding.

Keep successful, rejected, and unresolved attempts in durable history. Provide
current-reader history and Previous pairing recovery. This adds durable ingress
records beyond the existing boarding receipts because malformed and unknown-pass
scans can fail before a boarding request exists.

The user accepted these boundaries in Q17–Q20. The
[scanner specification](../specifications/boarding-pass-scanner-requirements.md)
is published ready-for-agent with the agreed test seams.
