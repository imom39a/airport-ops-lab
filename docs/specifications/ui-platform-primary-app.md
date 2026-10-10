# Make the Radix platform the primary application

Date: 2026-10-10. Status: authorized implementation.

The user requested removal of the legacy app reference, preservation of its
source in a separate folder, promotion of the Radix platform to the main app,
and a workspace and documentation audit. They selected
`integration/ui-platform-full-migration` and requested merging all its changes
into `main` after verification.

## Requirements

1. Default development and production entry at `/` opens `/app/`. Keep named,
   explicit Demo, workspace deep links and the separate reader document under
   their established `/app` URLs. Preserve root query parameters. GET and HEAD
   use the same route policy. Missing assets and retired document paths return
   404 rather than a successful HTML fallback.
2. Remove the archived workstation links from named login and the platform shell.
   Preserve the explicit named and Demo credential choices and current grants.
3. Preserve previous workstation source in `legacy/workstation/`. Default
   development starts only the platform UI and backend. Default builds and Docker
   package only platform assets and the owned controls catalog. Explicit local
   comparison commands retain the previous presentation and regression stories.
4. Keep workspace installation, pinned tools, shared client tests, UI boundary
   checks, certified browser builds and container probes consistent with the
   new layout. Default browser discovery selects migrated platform stories and
   shared control stories. Explicit comparison discovery retains both families.
5. Current guides describe the complete platform and its setup. Historical
   specifications, research and verification remain identified as earlier
   checkpoints. Repair relocated source links. Earlier accepted evidence does
   not certify the cutover. Future architecture targets the primary platform.

## Boundaries

This cutover changes presentation selection and repository layout. Operational
domain rules, SQLite data, auth secrets, module rollout, permissions, credential
realms, API compatibility and original receipt recovery retain their contracts.
No real airline records, source screenshots or external integrations change.
Worldstream and Centrifugo implementation remain separate decisions and efforts.

The earlier parallel-entry parts of ADR0013, ADR0014 and the migration
specifications describe the pre-cutover comparison period. This request supplies
the explicit later cutover contemplated by ADR0014. The remaining authority and
module boundaries still apply.

## Verification

The [cutover plan](../agents/acceptance/ui-platform-primary-app.json) maps the
requirements to public production/development probes, platform browser entry and
Demo operation, archive comparison, build certification and repository checks.
The [audit record](../development/ui-platform-primary-app.md) identifies the
result and its delivery limits. Merge the verified integration branch into
`main` after completing checks and separate Standards and Spec reviews.
