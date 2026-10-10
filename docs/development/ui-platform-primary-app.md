# Primary app workspace audit

Date: 2026-10-10. Implementation branch: `integration/ui-platform-full-migration`.
Review baseline: `07a85fe27cd475964d7a6b9733a63c3fc6383d3a`.
The [cutover specification](../specifications/ui-platform-primary-app.md) records
the user's request and the [acceptance plan](../agents/acceptance/ui-platform-primary-app.json)
maps it to current evidence. Final cutover acceptance is verified.

## Application and workspace

The Radix platform is the main app. `/` opens `/app/` in development and
production. Named, explicit Demo and reader routes keep their established URLs.
Login and the sidebar no longer link to the previous workstation. GET and HEAD
reject missing assets, including extensionless asset paths. Default development
starts only the platform Vite server and the backend.

The previous source lives in `legacy/workstation/`. Relocated source,
configuration and shared-test files match their baseline bytes. The package
name and test command identify the explicit archive. The shared client-state
tests now live in `tests/client/` and stay in default repository checks.
See the [archive guide](../../legacy/README.md) for deliberate comparison commands.

Default builds create the platform and shared Radix catalog. Docker excludes
the archive. Platform source owns the Vite browser declarations, so image
typechecking does not depend on the archived app. Workspace installation retains
the optional comparison package.
The ordinary browser suite discovers migrated platform and shared control
families. Explicit comparison discovers both original and migrated stories.
Build receipts bind the selected mode, source and matching assets. Import checks
reject archived source, styles and its package from platform modules.

## Documentation

README, running, platform, shell and controls guides describe the current app.
The secret-free module example supplies a complete local presentation config;
named auth and operational grants remain explicit. Earlier navigation guides
point to the migrated modules. Relocated source links remain usable.

Earlier ADRs, first-slice plans, the frozen parity inventory and migration
verification describe their historical comparison period. They do not certify
the cutover. Historical browser commands explicitly select comparison mode.
Future Centrifugo plans target the current named and Demo platform hosts. Existing
research drafts and README additions remain preserved. This change adds no
Centrifugo or Worldstream runtime integration.
AI-mode specifications authored concurrently are separate design work. This
cutover does not certify their proposed behavior or authorize its implementation.

## Verification and review

The failed root-entry probe is retained at
`.scratch/platform-primary/failed-cutover.log`. Earlier attempts remain evidence
of their own sources and interruptions. Review also found and corrected a
development extensionless-asset fallback and a browser test that assumed default
root behavior during explicit comparison. Docker exposed the archived ambient
type dependency, which the platform-owned declaration resolves. A training
fixture now waits only for a scheduled source poll's public busy response to
settle. Unchanged Station and scanner timing failures passed focused reruns and
the fresh complete check. The checked plan exercises both application modes.

The [accepted manifest](../../.scratch/platform-primary/acceptance-04/manifest.json)
and [separate Standards/Spec reviews](../../.scratch/platform-primary/reviews/reviews.json)
record the current commands, fingerprints and criterion outcomes. Acceptance
verification also checks the matching ticket criteria. Container verification
uses a disposable current-source image, tests entry and authority after restart,
and confirms resource cleanup. Local source-link checking covers the current
entry and setup guides. The exact staged commit hook supplies the final repository
check before the authorized fast-forward into `main`.

The earlier full operational parity
checkpoint remains in the [migration verification](ui-platform-full-migration-verification.md).
