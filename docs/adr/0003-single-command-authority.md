---
status: accepted
date: 2026-10-04
---

# Route simulator and employee work through one operational authority

Employees and generated activity can affect the same seats, passengers, and
bags. Under delegated approval, route both through the same validating command
boundary and commit state, receipts, read views, pending work, and journal facts
atomically. This avoids a convincing-looking random feed overwriting employee
work; asynchronous delivery can lag, but first-release operational read views
do not rely on a separate eventually consistent projector.
