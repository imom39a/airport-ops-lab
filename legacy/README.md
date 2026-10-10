# Archived workstation

The Radix platform in `apps/platform-ui/` is the main application. The previous
React workstation source lives in `workstation/` for historical comparison and
retained-data regression checks. Production images exclude this folder.

Run these commands from the repository root with the pinned tools:

```sh
scripts/agent-env.sh pnpm dev:legacy
scripts/agent-env.sh pnpm build:comparison
scripts/agent-env.sh pnpm test:e2e:legacy
scripts/agent-env.sh pnpm measure:legacy
```

The explicit development command serves the archived workstation at
`http://127.0.0.1:4317/`, its reader at `/scanner`, and the platform at `/app/`
through port 4319. It keeps one backend on port 4318. Use `OPS_UI_PORT`,
`OPS_PLATFORM_UI_PORT` and `OPS_PORT` to override those ports.

The comparison build creates both documents and the shared catalog. To serve
that build locally, set `OPS_LEGACY_UI=1` for `pnpm start`. This switch is for
local comparison; the normal build and Docker image contain only the platform.
The default `pnpm dev`, `pnpm build` and `pnpm test:e2e` use the platform.

Historical browser stories remain in `tests/browser/`. Explicit legacy browser
acceptance includes both original and migrated families. The shared client-state
tests now live in `tests/client/client-state.test.ts` and run with `pnpm test`.
Backend credential-realm compatibility and retained receipts remain covered by
API and process tests. Archiving the presentation does not migrate those actors
or grant access to named employees.
