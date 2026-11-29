# Visitor demo AI assist

Date: 2026-11-28. Status: decided, not built. The user chose option B, real
agent authority, on 2026-11-28. Option A below is not built. The design and the
security review for option B are in
[ADR 0019](../adr/0019-scripted-agent-authority-in-the-demo-realm.md).

This specification covers the access part of ticket 16 in
`.scratch/poc-usability-white-label/`. It implements decisions 05 and 10 of the
[white-label operations format](white-label-operations-format.md): the Visitor
demo can start "Delegate exception" for a passenger with a review hold, on the
scripted path only. The evidence is finding B-05 in the
[POC usability proposal](../research/poc-usability-proposal-2026-11-28.md).

## Rules already in force

The [AI auth foundation](ai-mode/auth-foundation.md) and the
[Gate agent specification](ai-mode/gate-agent.md) state these rules. The
service enforces them in `apps/service/src/agents/authorization.ts`.

1. A human who delegates is an enabled named account. "Use named application
   authentication."
2. "The public Demo tenant and workspace cannot carry agent authority."
3. "Anonymous visitor agents and connected Gate execution are deferred."
4. "Do not add AI task routes to the anonymous or staff Demo realm in the
   pilot."

An agent principal acts under a grant, an installation and a mandate. Each
belongs to a named account and a tenant. A visitor has none of them.

## Two ways to give the Visitor demo this task

### A. Scripted proposal, the visitor's own command (not chosen)

The Visitor demo shows the same four parts as a real AI task. The proposal
comes from a fixed script in the browser. No agent principal exists. When the
visitor approves, the browser sends the visitor's own `resolveHold` command.
The visitor already holds that authority as an airport agent in the run.

Rules 1 to 4 stay true. The service gains no route and no authority.

### B. Real agent authority in the demo (chosen)

Allow the Demo tenant as an authority target and allow an anonymous actor to
hold a grant. Provision a Gate installation for the demo workspace. Open the AI
task routes to the Demo realm.

This reverses rules 1 to 4. It changes the authorization boundary for every
anonymous visitor. It also invalidates acceptance check AI-BE-01, which
requires that anonymous and Demo callers are denied. It needs its own ADR and a
security review. ADR 0019 holds both.

## Design of option A

Kept for the record. The user did not choose it.

### Where it appears

- Realm: the Demo realm only. A named workspace keeps the real AI task.
- Screen: Gate, passenger details, for a passenger with a review hold.
- Control: "Delegate exception", the same label as the named workspace.

### What the visitor sees

A panel titled "AI assist" with a visible label "Scripted for this demo". Its
header names the passenger and the flight. It shows four parts in this order.

| Part | Content |
| --- | --- |
| What was asked | "Look into the review hold for {name} on {flight}." |
| What the AI proposes | The hold reason, then "Resolve the hold after you verify it with the passenger." |
| What it needs from you | "Your approval. Nothing changes until you approve." with "Approve and resolve hold" and "Not now" |
| What it did | Empty until approval. Then "Review hold resolved for {name}." or the rejection message |

### What approval does

1. The browser sends `resolveHold` for that passenger with the visitor's actor,
   desk and the passenger revision shown.
2. The reason text is "Resolved on the scripted AI proposal after gate
   verification." It is recorded with the command.
3. The command uses the existing operation envelope. A retry returns the
   original receipt. A lost reply is recovered with "Check again".
4. A stale passenger record is rejected by the service. The panel then shows
   the rejection and offers to look again.

The script reads only what the Gate screen already shows. It sends nothing
until the visitor approves.

### What it does not do

- It creates no AI task, grant, installation, mandate or agent principal.
- It adds no service route and changes no permission.
- It does not appear in "AI tasks". That screen stays for named workspaces.
- It does not call a model. Decision 05 limits the demo to the scripted path.

### History and Activity

The service records the visitor as the actor, because the visitor acted. Lobby
History and Activity show "Review hold resolved for {name}" by "You". The
recorded reason carries the words "scripted AI proposal".

The line in the white-label format, "AI actions appear in Activity with the
actor AI", stays true for named workspaces, where an agent principal acts.

### Honesty of the label

The panel says "Scripted for this demo" at all times. It never implies that a
model ran or that an agent acted on its own authority.

## Acceptance

1. In the Visitor demo, a passenger with a review hold offers "Delegate
   exception" in Gate with Developer mode off.
2. The panel shows the four parts in order and names the passenger and flight.
3. Nothing changes before approval. Approval resolves the hold once. A retry
   and a lost reply produce one effect.
4. The service receives no AI task request from the Demo realm. AI-BE-01 still
   passes.
5. A named workspace keeps the real "Delegate exception" unchanged.
