import {
  snapshotSchema,
  journalEventSchema,
  receiptSchema,
} from "@airline/contracts";
import type {
  Snapshot,
  Receipt,
  JournalEvent,
  EntityCollection,
  Changes,
  CommandName,
  OperationalState,
  EntityUpdate,
} from "@airline/contracts";
export type { Snapshot } from "@airline/contracts";
export type Envelope = {
  operationId: string;
  command: CommandName;
  workstationId: string;
  expected: Record<string, number>;
  payload: Record<string, unknown>;
};
export type ClientView = {
  snapshot: Snapshot;
  appliedSequence: number;
  entitySequences: Record<string, number>;
  clockSequence: number;
  runSequence: number;
};
type Entity = OperationalState[EntityCollection][number];
const revisionOf = (entity: Entity | undefined) =>
  entity && "revision" in entity ? entity.revision : undefined;
const validEntity = (
  entity: unknown,
): entity is { id: string; revision?: number } => {
  if (
    !entity ||
    typeof entity !== "object" ||
    !("id" in entity) ||
    typeof entity.id !== "string"
  )
    return false;
  return (
    !("revision" in entity) ||
    entity.revision === undefined ||
    (typeof entity.revision === "number" &&
      Number.isSafeInteger(entity.revision) &&
      entity.revision >= 1)
  );
};
const isEntityCollection = (key: string): key is EntityCollection =>
  [
    "flights",
    "reservations",
    "passengers",
    "segments",
    "coupons",
    "passengerLegs",
    "boardingDocuments",
    "bags",
    "devices",
    "seats",
    "printJobs",
    "readiness",
    "workstations",
    "audit",
  ].includes(key);
export function installSnapshot(snapshot: Snapshot): ClientView {
  snapshot = snapshotSchema.parse(snapshot);
  if (
    snapshot.schemaVersion !== 1 ||
    snapshot.cursor.runId !== snapshot.runId ||
    !Number.isSafeInteger(snapshot.cursor.sequence) ||
    snapshot.cursor.sequence < 0
  )
    throw new Error("Unsupported operation view. Refresh the desk.");
  const entitySequences: Record<string, number> = {};
  for (const [key, list] of Object.entries(snapshot.state))
    if (Array.isArray(list) && list.some((e) => e?.id))
      for (const entity of list) {
        if (!validEntity(entity))
          throw new Error(
            "The operation view contains an invalid record. Refresh the desk.",
          );
        entitySequences[`${key}:${entity.id}`] = snapshot.cursor.sequence;
      }
  return {
    snapshot,
    appliedSequence: snapshot.cursor.sequence,
    entitySequences,
    clockSequence: snapshot.cursor.sequence,
    runSequence: snapshot.cursor.sequence,
  };
}
function mergeChanges(
  view: ClientView,
  changes: Changes,
  sequence: number,
  clock?: Snapshot["clock"],
  run?: Snapshot["run"],
): ClientView {
  const state = { ...view.snapshot.state };
  const collections = state as Record<EntityCollection, Entity[]>;
  const entitySequences = { ...view.entitySequences };
  for (const update of changes.updates) {
    const key = `${update.collection}:${update.entity.id}`;
    if (sequence < (entitySequences[key] ?? -1)) continue;
    const list = collections[update.collection];
    const prior = list.find((e) => e.id === update.entity.id);
    if (
      revisionOf(prior) !== undefined &&
      revisionOf(update.entity) !== undefined &&
      revisionOf(update.entity)! < revisionOf(prior)!
    )
      continue;
    collections[update.collection] = prior
      ? list.map((e) => (e.id === update.entity.id ? update.entity : e))
      : [...list, update.entity];
    entitySequences[key] = sequence;
  }
  for (const tombstone of changes.tombstones) {
    const key = `${tombstone.collection}:${tombstone.id}`;
    if (sequence < (entitySequences[key] ?? -1)) continue;
    collections[tombstone.collection] = collections[
      tombstone.collection
    ].filter((e) => e.id !== tombstone.id);
    entitySequences[key] = sequence;
  }
  const applyClock = !!clock && sequence >= view.clockSequence,
    applyRun = !!run && sequence >= view.runSequence;
  return {
    ...view,
    entitySequences,
    snapshot: {
      ...view.snapshot,
      state,
      clock: applyClock ? clock! : view.snapshot.clock,
      run: applyRun ? run! : view.snapshot.run,
    },
    clockSequence: applyClock ? sequence : view.clockSequence,
    runSequence: applyRun ? sequence : view.runSequence,
  };
}
/** Receipts update authoritative records without advancing the ordered delivery cursor. */
export function mergeReceipt(view: ClientView, receipt: Receipt): ClientView {
  receipt = receiptSchema.parse(receipt);
  if (receipt.runId !== view.snapshot.runId || receipt.schemaVersion !== 1)
    return view;
  const updates = [...receipt.changes.updates];
  for (const [collection, entities] of Object.entries(
    receipt.outcome.context ?? {},
  )) {
    if (
      !Array.isArray(entities) ||
      !isEntityCollection(collection) ||
      !Array.isArray(view.snapshot.state[collection])
    )
      continue;
    for (const entity of entities)
      if (validEntity(entity))
        updates.push({ collection, entity } as EntityUpdate);
  }
  return mergeChanges(
    view,
    { ...receipt.changes, updates },
    receipt.committedCursor.sequence,
  );
}
export function applyTransaction(
  view: ClientView,
  event: JournalEvent,
): { view: ClientView; resync: boolean } {
  const checked = journalEventSchema.safeParse(event);
  if (!checked.success) return { view, resync: true };
  event = checked.data;
  if (
    event.runId !== view.snapshot.runId ||
    event.schemaVersion !== 1 ||
    !Number.isSafeInteger(event.sequence)
  )
    return { view, resync: true };
  if (event.sequence <= view.appliedSequence) return { view, resync: false };
  if (
    event.sequence !== view.appliedSequence + 1 ||
    !event.changes ||
    !Array.isArray(event.changes.updates) ||
    !Array.isArray(event.changes.tombstones) ||
    event.changes.updates.some(
      (u) =>
        !validEntity(u.entity) ||
        !Array.isArray(view.snapshot.state[u.collection]),
    )
  )
    return { view, resync: true };
  const invalidRevision = event.changes.updates.some((u) => {
    const old = (view.snapshot.state[u.collection] as Entity[]).find(
      (e) => e.id === u.entity.id,
    );
    const receivedRevision = revisionOf(u.entity);
    return (
      event.sequence >=
        (view.entitySequences[`${u.collection}:${u.entity.id}`] ?? -1) &&
      revisionOf(old) !== undefined &&
      receivedRevision !== undefined &&
      receivedRevision < revisionOf(old)!
    );
  });
  if (
    invalidRevision ||
    (event.clock &&
      event.sequence >= view.clockSequence &&
      Date.parse(event.clock.simulationTime) <
        Date.parse(view.snapshot.clock.simulationTime))
  )
    return { view, resync: true };
  const merged = mergeChanges(
    view,
    event.changes,
    event.sequence,
    event.clock,
    event.run,
  );
  return {
    view: {
      ...merged,
      appliedSequence: event.sequence,
      snapshot: {
        ...merged.snapshot,
        cursor: { runId: event.runId, sequence: event.sequence },
      },
    },
    resync: false,
  };
}
export const operationEnvelope = (
  command: CommandName,
  workstationId: string,
  payload: Record<string, unknown>,
  expected: Record<string, number> = {},
): Envelope => ({
  operationId: crypto.randomUUID(),
  command,
  workstationId,
  expected,
  payload,
});
