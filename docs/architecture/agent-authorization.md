# Agent authorization

[Architecture home](README.md)

Agent authorization establishes distinct agent identity and bounded human
delegation. The shared task runtime adds exact approvals, local effect receipts
and recovery. Gate has an explicitly enabled synthetic adapter. The
[checked checkpoint](../development/shared-agent-runtime-verification.md)
records verification status and setup. Gate model integration remains later work.

## Human and agent identity

Better Auth remains the human account authority. Foundation HTTP APIs admit
only the named product credential and apply its existing Origin and CSRF checks.
Demo sessions and submitted delegated references cannot authenticate them.

An agent installation receives a persistent agent actor ID. That actor has no
employee membership, browser session, workstation or provider credential. A
human creates a bounded mandate for the installation. Continuing delegated
authority belongs to that mandate rather than a copied human cookie.

## Exact authority targets

| Target | Meaning | Grant boundary |
| --- | --- | --- |
| Platform | Deployment-level domain work | Explicit platform AI grant; no borrowed tenant or workspace |
| Tenant | Work for one customer organization | Explicit AI authority for that exact tenant |
| Workspace | Work for one workspace inside one tenant | Exact tenant/workspace target and current native scope |

Targets do not inherit AI grants from their parents. Native deployment operator,
tenant administration and workspace administration rights grant no implicit AI
permissions. The public Demo tenant and workspace cannot carry agent authority.

## Delegation lifecycle

```mermaid
flowchart TB
    Human["Enabled named account with native target rights"] --> Setup["Explicit offline setup grant"]
    Setup --> Install["Disabled installation with distinct agent actor"]
    Install --> Grant["Bounded execution grants for exact target"]
    Grant --> Mandate["Immutable scope and expiring mandate"]
    Mandate --> Current["Current native, AI, profile and mandate checks"]
    Current --> Domain["Compiled domain read or local commit boundary"]
    Current -.->|"Revoked, expired or replaced"| Fence["Fence old mandate"]
    Fence --> Renew["Explicit owner renewal with current authority"]
    Renew --> Mandate
```

The offline setup grant names compiled profiles, delegable AI permissions and
a strict domain constraint ceiling. It requires an enabled named account with
current native administration rights for that target. The CLI acquires the same
writer lease as the service. An execution-grant API cannot create setup authority.

Installations begin disabled. Setup managers can delegate within their exact
target, profile allowlist, permission ceiling and constraint ceiling. Grant
recipients must retain native target access. Tenant configuration cannot
register executable profiles or inject arbitrary tools.

An authorization record retains its creator, owner, agent actor, immutable
scope and mandate. Investigate has no effects. Resolve requires explicit
delegation rights and an allowed effect set within the compiled profile ceiling.
The foundation bounds mandate expiry to at most thirty minutes.

## Current authority and revocation

The internal delegated reference binds installation, authority target, task,
agent actor, mandate revision and task generation. It is accepted only by
trusted application code. Every delegated read or effect checks the enabled
human account, native target rights, enabled installation, compiled profile
version, explicit AI grant, strict domain scope, expiry, generation and effect
ceiling.

Monotonic installation/grant revisions and durable native-authority epochs
prevent revoke-then-restore from reviving an old mandate. Account administrative
reset, revoke, disable and enable advance authorization revision. Ordinary
browser logout remains a device-session action. The owner must explicitly renew
an old mandate under current authority; renewal preserves scope and replaces
mandate identity and generation.

Protected reads recheck after source I/O and before returning data. A delegated
local effect prepares asynchronously without effects, then checks authority
again inside the final synchronous SQLite transaction before invoking the
compiled domain commit callback. No asynchronous wait is allowed inside that
transaction. External provider dispatch needs its later domain adapter and
original-result protocol.

## Public and durable boundaries

| Boundary | Foundation responsibility |
| --- | --- |
| `/api/v1/app/agents` | Catalog and the caller's exact-target AI permission projection |
| `/api/v1/app/agent-installations...` | Installation setup, enablement and bounded execution grants |
| `/api/v1/app/agent-authorizations...` | Exact scope admission, current reads, explicit renewal and stop |
| `scripts/agent-authorization.ts` | Offline setup-grant provisioning under the writer lease |
| `AgentAuthorization` | Installation identity, current delegated admission and final local-effect check |
| Agent SQLite tables | Setup/execution grants, installations, authorization records, request identities, audit and native authority epochs |

Mutation retries retain a request ID per human and route family. Identical
retries recover the currently authorized admission record; altered reuse and
stale revisions reject. These are authorization records, not receipts proving
an airline effect. Stop returns a bounded acknowledgement and fences the exact
mandate. Retrying stop cannot stop a replacement mandate.

Setup APIs additionally use current Administration availability admission.
Task authorization does not inherit that UI rollout requirement. Each future
execution domain must supply its own current availability policy.

## Execution delivery boundary

Gate registers a strict synthetic domain when explicitly configured.
Administration registers compiled local tools with named identity and uses the
same runtime for approved ordered plans. Installation, execution grants and a
current task mandate remain separate requirements. System Support retains a
reserved descriptor until its native policies and tools are implemented.

`AgentApplication` owns task control, worker leases, exact approvals, local
dispatch and original recovery. Registered domains supply scope codecs,
procedures, native policy and synchronous local commits. The
[runtime checkpoint](../specifications/ai-mode/task-runtime.md) defines these
contracts. Model delivery, proactive triggers, external effects, sharing,
takeover and retention purge remain later milestones.

Source: [foundation contract](../specifications/ai-mode/auth-foundation.md),
[authorization implementation](../../apps/service/src/agents/authorization.ts),
[foundation HTTP routes](../../apps/service/src/service.ts),
[offline setup CLI](../../scripts/agent-authorization.ts) and
[full agent platform specification](../specifications/ai-mode/README.md).
