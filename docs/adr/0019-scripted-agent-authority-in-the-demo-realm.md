---
status: proposed
date: 2026-11-28
---

# Allow one scripted Gate agent task in the Demo realm

The user chose on 2026-11-28 that the Visitor demo gets real agent authority
for "Delegate exception", in place of a scripted proposal that sends the
visitor's own command. Both options are described in the
[Visitor demo AI assist specification](../specifications/visitor-demo-ai-assist.md).

This reverses four rules of the
[AI auth foundation](../specifications/ai-mode/auth-foundation.md) and the
[Gate agent specification](../specifications/ai-mode/gate-agent.md):

1. A delegating human is an enabled named account.
2. The public Demo tenant and workspace cannot carry agent authority.
3. Anonymous visitor agents are deferred.
4. The Demo realm has no AI task routes.

The decision is recorded here as proposed. It is not built. It changes the
authorization boundary for every anonymous visitor, so the design below needs a
security review before code.

## Proposed limits

The exception is one narrow path. Everything else stays denied.

| Limit | Rule |
| --- | --- |
| Profile | `gate-operations.v1` only. The administration profile stays denied |
| Recipe | `gate.single-exception.v1` only |
| Effects | `gate.resolveSyntheticHold` only. No assistance owner assignment |
| Runner | Scripted only. A model-backed runner refuses a Demo target |
| Target | The demo workspace, and only the caller's own current run |
| Mandate | At most 30 minutes. One active task for each actor and run |
| Grant | Built in and fixed. Nobody can widen, copy or delegate it |
| Installation | One built-in Gate installation for the demo workspace. It has no settings |
| Lifetime | Tasks end with their run. A reset or expiry removes them |

The human still approves each change. The agent principal acts only inside the
mandate, as it does in a named workspace.

## What changes in the service

- `human()` in `apps/service/src/agents/authorization.ts` accepts a current
  Demo credential for a Demo target only. The run-membership check replaces the
  named-account check for that case.
- `target()` admits the Demo tenant for the profile, recipe and effects above.
- The AI task routes admit the Demo realm for that profile.
- Acceptance check AI-BE-01 changes. Its Demo denial becomes an explicit
  allow-list test, with denial tests for every other profile, recipe, effect,
  runner and target.

## Security review, before code

1. Can a visitor reach another run, tenant or workspace through a task scope?
2. Can a visitor keep an agent principal after their run ends?
3. Can the built-in grant be read as a template for a wider grant?
4. Does an anonymous caller gain any model cost, storage growth or audit noise
   without a bound?
5. Do the audit rows name the Demo realm so they are never read as named work?

## Consequences

- The four rules above need new wording in the AI specifications.
- "AI tasks" appears in the Demo realm navigation.
- AI actions in the demo appear in Activity with the actor "AI".
- Until this is built, the POC shows AI from a named workspace.
