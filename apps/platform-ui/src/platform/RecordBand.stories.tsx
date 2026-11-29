import type { Meta, StoryObj } from "@storybook/react-vite";
import { Disclosure, StatusBadge } from "@airline/ui";
import { RecordBand } from "./RecordBand";

const meta = { title: "App/Platform/Record band", component: RecordBand, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { description: { component: "The record header band shared by Lobby and Gate. Both desks show identity, route, when, state, the next task with its countdown, counts and alerts in the same positions. Station time is in the top bar. Records are synthetic." } } } } satisfies Meta<typeof RecordBand>;
export default meta;
type Story = StoryObj<typeof meta>;

const route = { from: "JFK", fromName: "New York", to: "BOS", toName: "Boston" }, when = { date: "04 Oct 2026", departs: "14:00", gate: "B12" };

/** Lobby: a reservation with its party state, the check-in cutoff and blocking alerts. */
export const Reservation: Story = { args: { label: "Reservation", identity: { caption: "PNR", value: "QK7M2P", detail: "2 passengers · LAB102" }, route, when, state: { caption: "Check-in", label: "1 of 2 checked in" }, task: { caption: "Next step", value: "Check in 1 passenger" }, countdown: { caption: "Check-in closes", value: "in 42 min" }, counts: [{ value: "1", label: "Bags" }, { value: "1", label: "Holds", alert: true }], alerts: <StatusBadge tone="warning">1 review hold</StatusBadge>, children: <Disclosure summary={<>Flight details</>}><p className="text-sm text-subtle">Aircraft N102LB · 48 seats · boarding 13:30–13:55</p></Disclosure> } };
/** Gate: a flight with its boarding state, the next task and the one statement of reader state. */
export const Flight: Story = { args: { label: "Flight", identity: { caption: "Flight", value: "LAB102" }, route, when, state: { caption: "Boarding", label: "Boarding in progress", tone: "active" }, task: { caption: "Next task", value: "Board passengers" }, countdown: { caption: "Boarding closes", value: "in 18 min" }, counts: [{ value: "12 / 30", label: "Boarded / Checked in" }, { value: "18", label: "To board" }, { value: "0", label: "Holds" }], alerts: <StatusBadge tone="success">Reader ready</StatusBadge> } };
/** Before boarding opens: the next task and the countdown share one slot. */
export const BeforeBoarding: Story = { args: { ...Flight.args, state: { caption: "Boarding", label: "Preparing boarding" }, task: { caption: "Next task", value: "Prepare gate" }, countdown: { caption: "Boarding opens", value: "in 1 h 05 min" } } };
/** No time gate remains and a count needs attention. */
export const CloseoutTime: Story = { args: { ...Flight.args, state: { caption: "Boarding", label: "Boarding paused", tone: "warning" }, task: { caption: "Next task", value: "Reconcile" }, countdown: null, counts: [{ value: "29 / 30", label: "Boarded / Checked in" }, { value: "1", label: "To board", alert: true }, { value: "0", label: "Holds" }] } };
/** Another desk or a simulated agent changed a count. The mark stays until the operator opens Activity. */
export const ChangedByOthers: Story = { args: { ...Flight.args, counts: [{ value: "14 / 93", label: "Boarded / Checked in", changed: true }, { value: "79", label: "To board", changed: true }, { value: "0", label: "Holds" }] } };
