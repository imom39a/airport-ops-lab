import type { Store } from "./store.js";

/** Final bounded execution retention also owns its native child graph. */
export function removeExpiredRuns(store: Store, wall: number) {
  store.transaction(() => {
    const expired = store.all<{ id: string }>(`SELECT r.id FROM runs r WHERE r.status!='active' AND r.retained_until<=?
      AND NOT EXISTS (SELECT 1 FROM environment_bindings b JOIN synthetic_environments e ON e.id=b.environment_id
        WHERE b.run_id=r.id AND (e.lifecycle='autonomous' OR e.maintenance=1))
      AND NOT EXISTS (SELECT 1 FROM flight_archives a WHERE a.run_id=r.id AND a.history_until>=?)
      AND NOT EXISTS (SELECT 1 FROM accepted_work_dependencies d WHERE d.run_id=r.id
        AND (EXISTS (SELECT 1 FROM json_each(r.pending) w WHERE d.work_id=json_extract(w.value,'$.id')
          AND COALESCE(json_extract(w.value,'$.status'),'unknown') NOT IN ('done','cancelled','failed'))
        OR NOT EXISTS (SELECT 1 FROM json_each(r.pending) w WHERE d.work_id=json_extract(w.value,'$.id')
          AND json_extract(w.value,'$.status') IN ('done','cancelled','failed'))
          AND NOT EXISTS (SELECT 1 FROM historical_work h WHERE h.run_id=r.id AND h.work_id=d.work_id
            AND json_extract(h.record,'$.status') IN ('done','cancelled','failed'))))
      AND NOT EXISTS (SELECT 1 FROM receipts p WHERE p.run_id=r.id AND json_extract(p.receipt,'$.outcome.status')='pending')
      AND NOT EXISTS (SELECT 1 FROM scanner_attempts s WHERE s.run_id=r.id AND s.terminal=0
        AND (s.operation_envelope IS NULL OR NOT EXISTS (SELECT 1 FROM receipts p WHERE p.run_id=r.id
          AND p.actor_id=s.actor_id AND p.operation_id=json_extract(s.operation_envelope,'$.operationId'))))`, wall, wall);
    for (const run of expired) {
      // Delete only a retention-eligible execution. In-window history, unresolved
      // originals and protected environment bindings retain their complete graph.
      for (const table of ["archived_entities", "archived_typed_entities", "flight_archives", "historical_work",
        "flight_movement_programs", "accepted_work_dependencies", "generation_work_execution", "generation_progress",
        "generation_legs", "generation_locators", "generation_baggage", "environment_lifecycle_policy", "environment_bindings"])
        store.run(`DELETE FROM ${table} WHERE run_id=?`, run.id);
      store.run("UPDATE synthetic_environments SET current_run_id=NULL WHERE current_run_id=? AND lifecycle='scenario'", run.id);
      store.run("DELETE FROM runs WHERE id=?", run.id);
    }
  });
}
