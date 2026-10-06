---
status: accepted
date: 2026-10-05
---

# Keep fixed and portable client codes at 14 characters

The user explicitly locked both naming formats and invoked to-spec on
2026-10-05. This decision records the accepted naming direction. It does not
claim application implementation, physical-device enrollment, or test completion.

A fixed workstation's default code represents its service position. It contains
an assigned airport station code of three characters, a terminal alias of three,
a registered location alias of five, and P plus two position digits. The
accepted example is `JFKT04B12XXP01`.

Terminal and location aliases are explicit scoped mappings. X-padding can
suggest a location alias, but collisions require different registered aliases.
Terminal aliases are unique within tenant and station. Location aliases are
unique within tenant, station, and terminal; Gate and Lobby share that namespace.
Keep original labels and canonical records. Do not infer gate identity by
stripping filler characters, removing punctuation, or truncating labels.
Positions remain P01 through P99; overflow cannot silently widen the code.
The code belongs to the service-position mapping. Explicit profile reassignment
can select another position without replacing the profile ID or rewriting the
previous position's reserved code and history.

A portable client profile uses NOMAD plus nine uppercase Crockford Base32
characters. The accepted example is `NOMAD7K3M9X2Q4`. Its code does not encode a
station, terminal, gate, employee, flight, or current assignment. Generate it
once, enforce tenant-scoped uniqueness atomically, retry allocation collisions,
and retain retired code reservations. The suffix alphabet excludes I, L, O,
and U; that constraint does not alter the literal NOMAD prefix.

Keep profile ID, readable code, current assignment, authenticated actor,
operating registration, reader pairing, and source authority separate.
Persisting a name does not preserve or restore permissions or scan authority.
Browser association is logical client identity, not physical attestation.

Retain existing v1 workstation IDs, command envelopes, receipts, and their exact
retry semantics. Add optional original-attribution evidence beside them. Old
unnamed data remains valid; later naming cannot rewrite historical locations.

The [canonical naming specification](../specifications/workstation-and-mobile-naming.md)
defines the feature and its confirmed acceptance boundary. The
[research record](../research/airport-workstation-identity.md) preserves the
source evidence and preceding alternatives. Existing
[reader pairing](0007-scoped-online-gate-reader-pairing.md) and
[durable admission](0009-durable-scan-admission-and-recovery.md) decisions
continue to govern scanning.
