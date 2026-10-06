# Retained pre-naming records

`pre-naming-retained.json` comes from the unmodified service and controlled provider at
commit `8085aacbf539abffad2ebefd211f57b275b62498`. That revision predates the naming
registry and attribution tables.

The capture used public HTTP requests to create a staff run, assign a synthetic
passenger seat and change a connected flight gate. A paired scanner submitted a
boarding pass over the public WebSocket protocol. The fixture contains the resulting
SQLite schema, rows and indexes, plus the public original request and result bytes.
The provider holds one confirmed original effect.

Captured browser cookie and CSRF credentials have been removed. Restore setup supplies
fresh credentials for the retained synthetic actor session. Scanner launch credentials
are represented only by stored digests. Synthetic pass tokens, operation identifiers
and original recovery identifiers remain because they are part of the retained records.

The upgrade probe restores this input, starts the current service, recovers and retries
all three originals through public routes, then repeats the upgrade on the same store.
It compares canonical receipts and scanner attempts with the baseline bytes and verifies
that later naming does not add inferred historical attribution. The runtime test reads
this checked-in fixture and does not require Git history or an old service installation.
