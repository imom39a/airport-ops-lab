---
status: accepted
date: 2026-10-06
---

The 2026-10-10 [primary app cutover](../specifications/ui-platform-primary-app.md)
supersedes the parallel root-entry requirement. The earlier contract below
records the migration period. Authentication, authority and module boundaries
still apply.

# Build a parallel UI platform with a stable named identity

The user selected a shared UI platform and authorized its first slice through
`to-spec` and `implement-spec`. Build a separate `/app` document beside the
existing workstation. Keep one React/Vite monorepo, one Node HTTP origin,
SQLite persistence and one writable service instance.

The new shell owns session, workspace context, module navigation, failure states
and theme. A compiled registry loads feature modules lazily. Shared Radix controls
and semantic tokens own presentation conventions. Public import and style rules
enforce boundaries. Independent component servers and federation are deferred
until independent release needs justify their contracts and operational cost.

Named authentication must map a durable user to a stable operational actor.
Device sessions are revocable credentials, not membership identities. Preserve
tenant/workspace grants, resource scope, field projection and receipt attribution.
Login cannot create tenant-admin authority or inherit the shared demo staff flag.
Keep anonymous demo access explicitly separate from product bootstrap.

Use Better Auth if its pinned native SQLite integration preserves current
authority semantics. It owns the canonical product session store; a narrow
principal adapter supplies current validity to existing synchronous checks.
Disable cached-cookie and secondary session authority initially. Public identity,
revocation, restart and transition probes must establish this contract before
write-workflow migration. Keep provider-specific details outside domain modules.
Restrict live auth to login/session/logout with coordinated single-row operations;
perform schema and operator lifecycle work before serving under the writer lease.
This contains asynchronous auth transaction ownership until richer account flows
need a revised integration contract.

Keep module availability, actor permissions, adapter capability and rollout as
separate decisions. Evaluate rollout server-side through OpenFeature and expose
only resolved values. A new-UI flag does not withdraw existing authorized legacy
reads or alter a committed operation.

The first delivery includes named login, an authorized workspace shell, one
read-only Station Board module and a shared component catalog. Preserve legacy
routes until later modules pass their own migration acceptance. Separate document
styles prevent CSS collisions; they are not security isolation.
