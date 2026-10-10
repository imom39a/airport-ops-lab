---
status: accepted
date: 2026-10-07
---

# Use Centrifugo OSS for workstation event delivery

The user selected Centrifugo after comparing self-hosted distribution products.
Use the Apache-2.0 OSS server for workstation subscriptions and recoverable
delivery. We require control of deployment and no licensing fees. Our own client
interface removes the need for Lightstreamer protocol compatibility.

Keep snapshots, command validation, original receipts and durable operational
history in the application. Centrifugo history supplies bounded delivery
recovery. It does not establish an airline outcome or replace that history.
Keep credential realms, current grants and source generations authoritative.

Adoption proceeds through the
[audited architecture](../specifications/centrifugo-adoption-architecture.md).
That implementation plan remains proposed. The selected product is accepted;
the gateway has not been installed or verified in this repository.

When implemented, the new delivery tier evolves the SSE portion of
[ADR 0002](0002-portable-persistent-service.md).
The initial adoption retains one writable Node application and SQLite.
Additional authority writers remain a separate storage and ownership decision.
