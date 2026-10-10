# Agent platform specification

Date: 2026-10-10. Status: proposed implementation contract.

Build one agent platform for workflows across the application. Gate Operations
is the first domain adapter. Administration and System Support use the same
foundation when their domain specifications are ready.

This package specifies the architecture, UI, backend and delivery plan. The
[authorization foundation](auth-foundation.md) is the first implementation slice,
authorized on 2026-10-10. It supplies scoped grants, agent identities and mandates.
The later [shared task execution checkpoint](task-runtime.md) implements the
authorized synthetic runtime and Gate flow. Model delivery remains a separate
step. Acceptance of this checkpoint does not complete every future milestone.

## Read the specification

| Document | Owns |
| --- | --- |
| [Architecture](architecture.md) | Shared modules, extension contracts, authority targets, versioning and proof of reuse |
| [UI](ui.md) | Ask AI, Agent work, profile setup, typed reviews and Gate integration |
| [Backend](backend.md) | Wire contracts, storage, delegated authority, execution, exact approvals, recovery and budgets |
| [Gate adapter](gate-agent.md) | First operational recipe, synthetic fixture, permitted remedies and native handoff |
| [Implementation plan](implementation-plan.md) | Delivery order, code ownership, public probes, review gates and release criteria |
| [Authorization foundation](auth-foundation.md) | Implemented slice contract, named auth, scoped AI grants, mandates, revocation and offline setup |
| [Shared task execution](task-runtime.md) | Synthetic execution, exact approvals, shared recovery, secure preparation and Gate workbench checkpoint |

Architecture owns the division between shared platform and domain adapters.
Backend owns concrete shared wire and persistence contracts. Gate owns the
operational procedure and its completion predicates. UI consumes the filtered
backend views and registered presentation contracts. The plan maps the criteria
to future implementation work. Resolve any contradictory change in these
documents together before implementing it.

## Confirmed requirements

- The foundation must support agentic workflows across the application.
- Start with Gate Operations. Keep Administration and System Support ready to extend it.
- Employees can ask for help and delegate bounded tasks in their operating context.
- Produce a detailed UI and backend specification with an implementation plan.
- Preserve the existing application architecture, source provenance and synthetic demo rules.
- Implement authorization first. Reuse named app auth and test revocation before connecting Gate.
- Implement shared execution and approvals, then test Gate end to end before model integration.

The repository already supplies a shared React shell, one Node service,
SQLite authority, tenant/workspace access, governed customer fields, exact
original operations and paired reader workflows. Preserve these contracts.
The [repository README](../../../README.md) describes the current baseline.

## Proposed architecture decisions

These decisions make the requested platform concrete. They are design choices,
not claims that a runtime has shipped or that real airline operations are enabled.

1. Use one shared task, mandate, approval, receipt and recovery implementation.
   Domain adapters supply scope admission, permitted facts, typed effects,
   domain review, completion and native handoff.
2. Give agents distinct identities. Evaluate authority against the current
   delegator and exact platform, tenant or workspace target. Browser sessions
   initiate work; durable mandates govern continuing work.
3. Use Agent work as the durable task home. Ask AI is the contextual explanation
   and delegation entry point. Compiled typed renderers extend the same workbench.
4. Keep the first executor inside the current Node service and writer lease.
   Use the authority SQLite database for tasks, requests, decisions, actions,
   usage reservations and the durable outbox.
5. Register versioned profiles, task recipes, scope codecs, tools, review types,
   artifacts and completion handlers in code. Deployment selects approved
   registrations. Tenant configuration cannot inject tools or executable code.
6. Require exact per-action approval for pilot effects. Verify results through
   domain receipts and deterministic completion predicates.
7. Prove extension with a test-only platform configuration adapter. It must
   exercise effects and recovery without a passenger, tenant, workspace or run.
8. Keep model providers behind an adapter. Ship the scripted executor first.
   Apply shared usage controls to both Ask and durable tasks.

The first live product profile is `gate-operations.v1`, recipe
`gate.single-exception.v1`. It handles one synthetic passenger exception.
Its bounded effects are a reviewed synthetic hold remedy and an optional
approved local assistance-owner assignment. Native check-in, document issuance,
reader admission, boarding and closeout retain their current workflows.

Administration has a separately developed domain adapter and is migrating its
execution to the shared runtime. System Support remains a reserved profile.
Domain work adds tools and typed artifacts. It must not fork
task state, identity, approvals, budgets or recovery. Global jobs must not borrow
the shell's last workspace or invent an operating run.

## Evidence and assumptions

The [research report](../../research/ai-native-operations-platform.md) records
primary product sources, the three use cases and the current code audit.
It distinguishes product patterns from this application's requirements.

Captured airline materials describe human gate preparation, boarding audit,
Unable to Board views and assistance coordination. They inform the domain
adapter. They do not authorize the model to perform those actions. The detailed
Gate specification links the relevant captured pages and inspected image.
Maintain source screenshots locally and unchanged.

Expiry windows, usage caps, concurrency and retention are explicit proposed
pilot defaults in Backend. They need operational validation during delivery.
The model/provider and its production data-processing policy remain deployment
decisions. Worldstream remains undecided. This design adds no Worldstream,
Vercel deployment or mandatory delivery-gateway dependency.

## Implementation completion

Complete the shared foundation before calling the Gate pilot an agent platform.
Acceptance includes exact authority, revocation, effects, lost replies,
restarts, scope replacement, budget limits, native reader parity and the
second-adapter proof. Use the repository's
[execution workflow](../../agents/execution-workflow.md), version-2 acceptance
manifest and separate Standards and Spec reviews. The implementation plan
identifies the required work. No criterion in this specification is preaccepted.
