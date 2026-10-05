---
status: accepted
date: 2026-10-05
---

# Extend operational records without introducing customer action gates

Keep the platform's operational meanings stable and extend established entities
with governed customer fields. The first schema release supports authorized
display and local capture; customer-created entity types and customer-defined
operational action gates follow named, separately reviewed use cases.

The user chose both boundaries in the schema interview on 2026-10-05. This
preserves easy customer customization while keeping provider facts, existing
operational preconditions and correlated outcomes interpretable across backends.
An arbitrary provider-shaped schema or a general customer object/workflow engine
would change that product and verification scope.

A capture requirement validates a local form. It cannot become a boarding or
check-in prerequisite simply because a customer field is marked required.
Acceptance and boarding retain their established action-specific preconditions.
Missing custom information cannot invalidate an attributed upstream outcome.

The [schema requirements](../specifications/customer-schema-requirements.md)
record the delegated technical defaults and acceptance cases. This decision
approves those product boundaries; it does not implement schemas, enable real
passenger writes or certify a provider integration.
