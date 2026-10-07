# Operational client

Import this package through `@airline/operational-client`. The root export owns
operational envelopes, protocol types, pure reconciliation, party sequencing and
an explicit HTTP transport. It imports contracts only. It has no React, CSS,
service or workstation dependency.

`createOperationalTransport` requires `realm: "named"` or `realm: "demo"`.
Named requests use `/api/v1/app/operations`; demo requests use `/api/v1`. Both
require a callback for their own CSRF token and capture it for each write.
Named hosts supply the product session or bootstrap token. Demo hosts supply the
demo session token. A request never borrows another realm's token or falls back
to its routes. These prefixes are transport contracts. Server admission remains
authoritative.

Each request captures an `OperationalContext` lease and provides a response
decoder. A changed actor, credential, tenant, workspace, run, installation,
source generation, visibility version or module invalidates old leases. An
unchanged refresh retains the lease. The transport checks the lease after the
reply and decoder complete, so already returned bytes cannot update a replaced
context. Caller cancellation also rejects the reply. Neither condition proves
that a dispatched command failed.

Keep the original command envelope and naming capture in the owning controller
until its authoritative receipt is resolved. `OperationalContext` controls
projection lifetime. It does not retain recovery, confer permissions, manage an
SSE connection or clear application drafts. The host must close those resources
when its scope ends. The retained workstation deliberately selects demo
transport and keeps its existing run and feature lifetime checks.

`mergeReceipt` updates authoritative records without advancing the ordered
delivery cursor. `applyTransaction` advances that cursor and requests resync on
gaps or invalid generations. `checkInParty` captures each selected traveller and
revision, attempts one command at a time and stops at an unresolved original.
`reconcilePartyReceipt` updates the row with that operation identity.

Public HTTP probes live in `tests/client/`. The existing workstation reducer and
browser recovery suites provide mechanical-refactor regression evidence.
