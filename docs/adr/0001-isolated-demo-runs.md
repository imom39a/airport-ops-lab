---
status: accepted
date: 2026-10-04
---

# Isolate visitor operations by demo run

The user chose isolated visitor demos plus a staff lab. Each visitor or
presentation receives its own operational run. Staff can share a run to show
lobby and gate working together. This preserves repeatable customer demos when
other visitors change seats, board passengers, or restart their own scenario.

Every operational record, command, query, subscription, and participant grant
must have an unambiguous run scope. A flight number and date do not identify a
shared global record across runs. Reset creates a fresh run generation and
prevents old clients from writing into it. This adds run lifecycle and admission
work compared with one shared departure, but avoids interference between public
demos and staff experiments. It does not select a database or hosting provider.
