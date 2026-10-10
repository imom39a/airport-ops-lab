# Agent authorization foundation

This document records the authorization-only checkpoint. The later
[shared task runtime](task-runtime.md) adds execution, approvals and synthetic
Gate integration. Historical reserved-profile and unwired-runtime statements
below describe the earlier acceptance boundary.

This implementation slice follows the shared [architecture](architecture.md) and
[backend contract](backend.md). The user authorized it on 2026-10-10. It establishes
agent authority before Gate execution. It does not implement the full task engine.

## Authority

Existing Better Auth named accounts remain the human identity authority. All new
HTTP routes use the existing application credential, Origin and CSRF checks.
Legacy demo sessions and submitted agent references cannot authenticate them.

AI authority defaults to empty. A deployment operator, tenant administrator or
workspace administrator receives no implicit AI permissions. An exact authority
target is platform, tenant, or tenant plus workspace. Targets do not inherit grants
from parents. The public Demo tenant and workspace cannot carry agent authority.

An offline operator grants setup authority to an enabled named account that
already holds native administration rights for that target. The setup grant names
compiled profiles, delegable AI permissions and a compiled constraint envelope.
Setup grants exist before installations. Execution grant APIs cannot create them.

An installation gets a persistent agent actor ID. It has no employee membership,
browser session, workstation or provider credential. Installations begin disabled.
Setup managers can delegate execution grants only within their exact target,
profile allowlist, permission ceiling and domain constraint ceiling. Native rights
remain separate. A grant recipient must currently hold native target access.

## Mandates and current authority

An authorization record has immutable scope, a human creator and owner, an agent
actor, and a bounded mandate. The registered domain parses strict versioned scope
and constraint codecs. It checks resource access and native effect rights.
Domain policy must return explicit synchronous success. Async, missing and false
decisions fail closed. Arbitrary object and callable thenables reject without
invoking their code. Already-running native Promise rejections are consumed through
the intrinsic Promise method. Scope and constraint codecs must preserve the exact strict
envelope. They cannot silently strip fields or change its meaning.
An investigate mandate has no effects. Resolve requires explicit delegation rights
and an effect allowlist within the compiled profile ceiling. Expiry is at most
30 minutes. Authorization state is separate from future task execution status.

The internal delegated reference binds the exact installation, target, task,
agent actor, mandate revision and task generation. It is never accepted over HTTP.
Every delegated read and effect checks current account enablement, native target
rights, installation enablement, compiled profile version and supported target kinds,
AI grant, strict domain
scope, mandate expiry, generation and effect ceiling.

The mandate captures an authority fingerprint. Installation and AI grant revisions
are monotonic. Successful service assembly journals compiled profile descriptor
changes, withdrawal and restoration with durable epochs. Offline setup provisioning
does not activate the service registry or change those epochs.
A durable epoch journal observes native account, operator,
membership and workspace grant changes, including revoke then restore. Account
administrative reset, revoke, disable and enable also advance a durable account
authorization revision. Ordinary browser logout does not advance it. Restoring
rights cannot revive an old mandate. The owner must explicitly renew it with the
current revision. Renewal preserves scope and changes mandate ID and generation.

Protected reads recheck after source IO and before returning bytes. Effects first
prepare without effects. After all asynchronous preparation, the shared authorizer
rechecks inside the final synchronous SQLite transaction and then invokes a
compiled domain commit callback. No await is allowed in that transaction.
Declared async and generator commit callbacks reject before invocation. A thenable
callback result rolls back synchronous writes without invoking its continuation.
Compiled callbacks must not schedule delayed writes or external IO. They belong to the
trusted service adapter boundary, rather than supplied or generated agent code.
This callback is for local transactional domain writes. External provider dispatch,
approval records, operation receipts, queues, feature decisions for each execution
domain and cancellation of already committed effects require their later adapters.

Authorization create, installation, execution grant and mandate control mutations
retain request IDs per human and route family. An identical retry returns the
current authorized record. Altered request reuse and stale revisions reject.
These records are admission recovery; they are not operational effect receipts.
Full create and renew views require current task read permission. Stop returns a
minimal acknowledgment without scope or mandate content. The owner can stop work
after losing AI execution rights while retaining native target access. A stop
retry retains the original acknowledgment and cannot stop a replacement mandate.

## Public API

All paths start with `/api/v1/app` and use contract version 1.

| Route | Purpose |
| --- | --- |
| `GET /agents?target=<base64url JSON>` | Catalog and the current actor's scoped AI permissions |
| `POST /agent-installations` | Create a disabled installation |
| `GET /agent-installations/:id` | Read installation setup |
| `PATCH /agent-installations/:id` | Enable or disable with expected revision |
| `GET /agent-installations/:id/grants` | Read scoped execution grants |
| `PUT /agent-installations/:id/grants/:actorId` | Set bounded execution authority |
| `DELETE /agent-installations/:id/grants/:actorId` | Revoke execution authority |
| `POST /agent-authorizations` | Admit an immutable scope and mandate |
| `GET /agent-authorizations/:id` | Read the owner's currently authorized record |
| `POST /agent-authorizations/:id/renew` | Explicitly issue a replacement mandate |
| `POST /agent-authorizations/:id/stop` | Fence the current mandate |

Request bodies are strict and limited to 32 KiB. Mutations use UUID request IDs;
if supplied, `Idempotency-Key` must match. Installation and execution grant routes
also use existing Administration availability admission and revalidation. Ordinary
task authorization does not inherit the Administration UI's rollout requirement.
Domain adapters must apply their own execution availability policy.

## Offline setup

Use the existing identity CLI to provision the named account and native authority.
Stop the service before the setup CLI acquires the same writer lease. Existing
`OPS_PRODUCT_AUTH_ENABLED`, `OPS_AUTH_SECRET`, `OPS_DATABASE_PATH` and `OPS_ORIGIN`
configuration applies. Use protected standard input:

```sh
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/agent-authorization.ts grant --username ops.manager < protected-setup-grant.json
```

Example input for an existing deployment operator:

```json
{
  "authorityTarget": { "kind": "platform" },
  "profileIds": ["administration.v1"],
  "delegablePermissions": [],
  "domainConstraints": { "constraintTypeId": "foundation.none", "constraintVersion": 1, "payload": {} },
  "expectedRevision": 0
}
```

Use `revoke` and the current expected revision to withdraw setup authority.
The CLI cannot register profiles or grant native rights. It logs offline attribution
and prints no submitted constraints or configuration values.

## Delivery boundary and evidence

Gate, Administration and System Support have reserved catalog descriptors. They
have no executable adapter in this slice. Their installations cannot be enabled.
Trusted service assembly can replace a reserved descriptor with its compiled
domain implementation. Replacement preserves profile ID, domain ID, numeric
version and exact target kinds. Duplicate or incompatible registrations fail
startup. This does not register code over HTTP or grant new AI authority.
There is no model, arbitrary code execution, generic HTTP tool endpoint or Gate
operational effect. Trusted test startup registers a synthetic compiled profile
for all three target kinds. Its independent HTTP harness writes and reads real
SQLite markers through the shared final authorization boundary.

The [slice acceptance plan](../../agents/acceptance/agent-auth-foundation.json)
covers named admission, default denial, scoped delegation, strict mandates,
controlled revocation, explicit renewal, durable identity and offline provisioning.
The local ticket, failed public probe, check logs and separate review reports live
under `.scratch/agent-auth-foundation/`.

Remaining implementation starts with Gate's strict scope codec, domain permissions,
availability policy, approval protocol, effect receipts and task runtime. Admin and
Support will use this foundation with separate compiled domain adapters.
