# Offline LTM bootstrap

This initial bootstrap creates LTM Airlines, LTM Operations and LTM Scenarios.
Both workspaces use `demo` mode. The environment policy records autonomous
Operations and controlled Scenarios. Provisioning leaves their execution
bindings empty; selection and lifecycle implementation establishes those
bindings separately. This tooling alone does not run the timetable.

Stop the service before planning or applying. The CLI acquires the same local
writer lease as the service. Use the shared deployment and enable named
identity with a persistent auth secret. Provision each named employee first
through the [protected identity CLI](product-identity.md). Passwords do not
belong in the LTM manifest. Record each resulting actor UUID and current account
authorization revision. Existing accounts normally start at revision 1.
Inspect later revisions through authorized Administration before reviewing a
new manifest.

Use a protected local file with this shape. Substitute the reviewed actor UUID.
Every employee, workspace grant and environment participation is explicit.
A tenant administrator without participation retains configuration/read rights;
tenant membership alone does not enroll an employee in passenger operations.

```json
{
  "version": 1,
  "key": "ltm-pilot-v1",
  "carrier": "LTM",
  "profile": "ltm-domestic-adults-v1",
  "seed": 42,
  "referenceTime": "2026-10-04T12:00:00.000Z",
  "employees": [{
    "username": "ltm.admin",
    "actorId": "11111111-1111-4111-8111-111111111111",
    "expectedRevision": 1,
    "tenantRole": "tenant-admin",
    "workspaces": []
  }, {
    "username": "ltm.facilitator",
    "actorId": "22222222-2222-4222-8222-222222222222",
    "expectedRevision": 1,
    "tenantRole": "member",
    "workspaces": [{
      "environment": "operations",
      "role": "facilitator",
      "airlines": ["LTM"],
      "stations": ["JFK", "BOS", "ORD", "ATL"],
      "participation": "facilitator"
    }, {
      "environment": "scenarios",
      "role": "facilitator",
      "airlines": ["LTM"],
      "stations": ["JFK", "BOS", "ORD", "ATL"],
      "participation": "facilitator"
    }]
  }]
}
```

The other environment selector is `scenarios`. Grant roles use the existing
workspace roles. Participation accepts `observer`, `airport-agent` or
`facilitator` and cannot exceed the workspace role. Omit participation for
configuration-only access. Optional capabilities must belong to the native
adapter; observers cannot receive transaction capabilities. The CLI validates
all declared accounts, revisions, scope, roles, capabilities and supported
reference/horizon calendar before initial resource effects.

The pilot separates five named accounts: `ltm.admin` has tenant administration
and no participation; `ltm.facilitator` has explicit facilitator grants and
participation; `ltm.desk1` and `ltm.desk2` receive `airport-agent` grants and
participation; `ltm.observer` receives `observer` grants and participation.
Add the three desk/observer entries explicitly using their reviewed actor UUIDs
and revisions. None requires deployment operator assignment. Keep actual local
credentials in a protected ignored file; the manifest carries no passwords.

```sh
scripts/agent-env.sh node --import tsx scripts/provision-ltm.ts plan < ltm-manifest.json
scripts/agent-env.sh node --import tsx scripts/provision-ltm.ts apply --digest <reviewed-digest> < ltm-manifest.json
```

Review the exact output before applying its digest with the same manifest.
The immutable key binds the normalized manifest digest, original tenant and
workspace/environment UUIDs, employee identities and durable step receipts.
Different input under that key rejects before effects. An existing LTM tenant
outside the key is not silently adopted. Later changes use explicit
Administration rather than changing the initial bootstrap manifest.

`apply --digest <reviewed-digest> --max-steps 2` performs at most two new steps
and returns an incomplete checkpoint. This bounded partial application helps
inspect recovery. Run the original apply again to complete unfinished steps.
Each resource/access step and its receipt commit in one transaction. Completed
steps are not repeated. A completed matching rerun returns the original result,
including after access revocation or account disablement. It never resets an
account, restores a grant or enrolls an employee again. An unfinished apply
still requires exact account identities/revisions for unfinished employee steps
and current enabled native administrator authority before new effects. A later
revocation on an already completed employee does not prevent an unrelated
unfinished employee step from completing.

Each checkpoint also retains the exact native membership, workspace grant and
environment participation for every unfinished employee. Resume compares these
preconditions before any remaining resource or access effect. Later revocation,
scope replacement or participation changes reject the old apply. They do not
restore access, create another workspace or change original step receipts.
An old incomplete checkpoint without these retained preconditions rejects new
effects and requires a reviewed Administration plan. Completed original results
and completion markers that need no remaining effects remain recoverable.

The step limit also permits stopping after the last effect receipt and before
the completion marker. When all original effects are already recorded, a
matching recovery only finalizes that marker. It does not require withdrawn
employee authority for a new effect, and it preserves revocations.

The offline CLI exposes no HTTP configuration-write endpoint. Named
Administration retains its plan, approval and explicit execution gate.
The public CLI probes live in [ltm-provisioning.test.ts](../../tests/system/ltm-provisioning.test.ts).
