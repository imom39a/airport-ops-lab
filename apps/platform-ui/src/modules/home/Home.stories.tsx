import {catalogHealth} from "../../runtime/catalog-health";
import { sharedEnvironment } from "../../runtime/catalog-environments";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useLayoutEffect, useState, type ReactNode } from "react";
import Home from "./index";
import { previewDesk, type Desk } from "../../platform/desk";
import { CatalogEnvironment } from "../../catalog/runtime";
const meta = { title: "App/Home/Tasks", component: Home, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Home screen, search, flight worklists, desk overview, run invitation and record task views. Fixed synthetic runtime; actions remain local." } } } } satisfies Meta<typeof Home>;
export default meta;
type Story = StoryObj<typeof meta>;
const path = "/workspaces/catalog-workspace/home";
/** Each preview pins its desk in memory. The stored choice of the person browsing the catalog is not read or written. */
function AtDesk({ desk, children }: { desk: Desk | null; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => { previewDesk(desk); setReady(true); }, [desk]);
  return ready ? children : null;
}
const render = (task = "", readOnly = false, desk: Desk | null = "lobby") => <AtDesk desk={desk}><CatalogEnvironment consoleFrame path={`${path}${task}?runId=catalog-run`} route="/workspaces/:workspaceId/home/*" options={{ role: readOnly ? "observer" : "facilitator" }}><Home /></CatalogEnvironment></AtDesk>;
export const Worklists: Story = { render: () => render() };
export const FlightTask: Story = { render: () => render("/flights/catalog-flight/lobby") };
export const ReservationTask: Story = { render: () => render("/reservations/catalog-reservation/lobby") };
export const ReadOnly: Story = { render: () => render("", true) };
export const MissingRecord: Story = { render: () => render("/flights/unavailable/lobby") };

export const SharedLtmEnvironment: Story = { parameters: { docs: { description: { story: "Owned environment controls use the Home navigation owner. New explicit run or module navigation retires prior selection. Real held reply and attachment ordering is verified by the operational browser suite; this preview stays local." } } }, render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/home?runId=catalog-run" route="/workspaces/:workspaceId/home/*" options={{ reads: {"/environments/catalog-operations/health":catalogHealth}, environments: [{...sharedEnvironment,participation:"facilitator"}] }}><Home /></CatalogEnvironment> };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const WorklistsDeveloperMode: Story = { ...Worklists, parameters: { ...Worklists.parameters, developerMode: "on" } };
export const GateLanding: Story = { parameters: { docs: { description: { story: "The Gate desk lands on departures. Reservations appear only as search results." } } }, render: () => render("", false, "gate") };
export const DeskChoice: Story = { parameters: { docs: { description: { story: "First entry with no desk chosen and Developer mode off. Developer mode never blocks on the choice." } } }, render: () => render("", false, null) };
