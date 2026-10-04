---
status: accepted
date: 2026-10-04
---

# Use one portable persistent service for the first baseline

The demo needs shared mutable state, an advancing simulation, and recovery
after retries and restarts. Under delegated approval, use one TypeScript Node
service with SQLite on a persistent local volume, serving the UI and per-run
SSE streams. This keeps local and hosted behavior alike with little infrastructure.
The baseline uses one writable instance.

The user confirmed one executable monorepo and simple server deployment on
2026-10-04. Development starts UI and service with `pnpm dev`. Production uses
`pnpm build && pnpm start`, or one Docker container with a persistent volume.
The UI, API, simulator, and SSE share one production process and HTTP origin.
Vercel is outside this deployment path.
