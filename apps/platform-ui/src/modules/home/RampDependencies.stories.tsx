import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { rampWorkSchema, snapshotSchema } from "@airline/contracts";
import { CatalogEnvironment, catalogSnapshot } from "../../catalog/runtime";
import { RampDependencies } from "./RampDependencies";
import { RampDependenciesHost } from "./RampDependenciesHost";
const state = structuredClone(catalogSnapshot.state), flight = state.flights[0]!, leg = state.passengerLegs[0]!, bag = state.bags[0]!;
leg.accepted = true; leg.boarded = true;
Object.assign(flight, { actualDeparture: "2026-10-10T15:00:00.000Z", actualTakeoff: "2026-10-10T15:01:00.000Z", actualLanding: "2026-10-10T15:02:00.000Z", actualArrival: "2026-10-10T15:03:00.000Z" });
const snapshot = snapshotSchema.parse({ ...catalogSnapshot, state });
const work = rampWorkSchema.parse({ flightLegId: flight.id, entries: [{ work: { id: "catalog-loading-intent", kind: "bag-load", dueTime: "2026-10-10T15:03:00.000Z", timeBasis: "simulation", order: 1, status: "blocked", attempt: 1, operationId: "33333333-3333-4333-8333-333333333333", payload: { bagId: bag.id }, workstationId: "catalog-desk" }, rejection: { envelope: { operationId: "22222222-2222-4222-8222-222222222222", command: "observeBagLoaded", workstationId: "catalog-desk", expected: { bagRevision: bag.revision }, payload: { bagId: bag.id } }, receipt: { schemaVersion: 1, runId: snapshot.runId, operationId: "22222222-2222-4222-8222-222222222222", command: "observeBagLoaded", outcome: { status: "rejected", code: "MOVEMENT_COMPLETE", message: "Synthetic flight movements completed; no loading was established." }, committedCursor: snapshot.cursor, changes: { updates: [], tombstones: [] }, simulationTime: snapshot.clock.simulationTime, wallTime: snapshot.clock.simulationTime } } }] });
const meta = { title: "App/Home/Ramp dependencies", component: RampDependencies, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { description: { component: "Home composes the owned facilitator diagnostic and explicit known-failure resolution. Pending, unknown and changed facts remain fenced. Every production resolution carries the exact work attempt, original rejection and current native bag/flight revisions. These synthetic catalog callbacks send no operational requests." } } }, args: { snapshot, entries: work.entries, pending: false, busy: "", problem: "", message: "", reasons: {}, onReason: () => {}, onResolve: () => {}, onRefresh: () => {} } } satisfies Meta<typeof RampDependencies>;
export default meta;
type Story = StoryObj<typeof meta>;
function EditableReason(args: ComponentProps<typeof RampDependencies>) {
  const [reasons, setReasons] = useState(args.reasons);
  return <RampDependencies {...args} reasons={reasons} onReason={(id, value) => setReasons(old => ({ ...old, [id]: value }))} />;
}
export const KnownRejected: Story = { render: args => <EditableReason {...args} /> };
export const PendingIntent: Story = { args: { entries: [{ ...work.entries[0]!, work: { ...work.entries[0]!.work, status: "pending", attempt: 0 }, rejection: null }] } };
export const UnknownIntent: Story = { args: { entries: [{ ...work.entries[0]!, rejection: null }] } };
export const ChangedFacts: Story = { args: { snapshot: snapshotSchema.parse({ ...snapshot, state: { ...snapshot.state, bags: [{ ...bag, loaded: true }] } }) } };
export const Pending: Story = { args: { entries: [], pending: true } };
export const Empty: Story = { args: { entries: [] } };
export const Unavailable: Story = { args: { entries: [], problem: "Current facilitator scope is unavailable." } };
export const ScopedRead: Story = { render: () => <CatalogEnvironment options={{ reads: { [`/runs/${snapshot.runId}/ramp-work`]: work } }}><RampDependenciesHost /></CatalogEnvironment> };
