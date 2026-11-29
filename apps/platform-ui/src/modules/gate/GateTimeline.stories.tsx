import type { Meta, StoryObj } from "@storybook/react-vite";
import { GateTimeline } from "./GateTimeline";
import { gateTimeline, type GateTimelineInput } from "./timeline";

const departure = Date.parse("2026-10-04T18:00:00Z"), minute = 60_000;
const clock = (instant: number) => new Date(instant).toISOString().slice(11, 16);
const at = (minutesBefore: number, patch: Partial<GateTimelineInput> = {}) => gateTimeline({ now: departure - minutesBefore * minute, departure, mode: "preparation", readerBound: true, acknowledged: 0, crewReady: true, toBoard: 18, bagsNotLoaded: 0, clock, ...patch });

const meta = { title: "App/Gate/Task timeline", component: GateTimeline, tags: ["autodocs"], args: { open: true }, parameters: { docs: { description: { component: "Gate work as one ordered, timed sequence that ends in closeout. Each task is done, current, waiting until a time, or blocked with a reason. Times are synthetic station times." } } } } satisfies Meta<typeof GateTimeline>;
export default meta;
type Story = StoryObj<typeof meta>;

/** An hour before departure: prepare the gate, then wait for boarding to open. */
export const Preparing: Story = { args: { timeline: at(60, { acknowledged: 1 }) } };
export const WaitingToBoard: Story = { args: { timeline: at(45, { acknowledged: 3 }) } };
export const Boarding: Story = { args: { timeline: at(20, { acknowledged: 3, mode: "boarding" }) } };
export const CrewNotReady: Story = { args: { timeline: at(20, { acknowledged: 3, crewReady: false }) } };
/** Closeout time with one passenger not boarded. Reconcile names what is outstanding. */
export const ReconcileBlocked: Story = { args: { timeline: at(4, { acknowledged: 3, mode: "paused", toBoard: 1, bagsNotLoaded: 1 }), openTask: () => {} } };
export const ReadyToCloseOut: Story = { args: { timeline: at(4, { acknowledged: 3, mode: "paused", toBoard: 0 }), openTask: () => {} } };
export const Closed: Story = { args: { timeline: at(2, { acknowledged: 3, mode: "closed", toBoard: 0 }) } };
