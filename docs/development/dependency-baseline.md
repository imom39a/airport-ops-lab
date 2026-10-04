# Dependency baseline

Selected 2026-10-04. Pin the package manager and direct versions in manifests
and the workspace lockfile. Node 24.18.1 is the selected runtime. Its local
`node:sqlite` reports SQLite 3.53.1. The packaged runtime must pass the same
version check before serving a writable database.

The [Node 24 SQLite documentation](https://nodejs.org/download/release/v24.18.1/docs/api/sqlite.html)
documents the synchronous authority connection and supported online backup.
The [SQLite WAL documentation](https://sqlite.org/wal.html#the_wal_reset_bug)
identifies the WAL-reset correction in 3.51.3 and later. Keep one service writer,
use a local persistent volume, and use online backup rather than copying only
the main file while a writer is running.

[Vite's runtime requirements](https://vite.dev/guide/)
support the selected Node version.
[React's version archive](https://react.dev/versions) lists 19.3 as the current
release. Package registry metadata was checked for the pinned React, Vite,
TypeScript, tsx, zod, Playwright, icon, and type packages during bootstrap.
Exact versions belong to the manifests and lockfile; this note records the
choice and evidence, not a second dependency manifest.
