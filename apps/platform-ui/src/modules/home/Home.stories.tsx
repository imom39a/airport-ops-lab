import {catalogHealth} from "../../runtime/catalog-health";
import { sharedEnvironment } from "../../runtime/catalog-environments";
import type { Meta, StoryObj } from "@storybook/react-vite";
import Home from "./index";
import { CatalogEnvironment } from "../../catalog/runtime";
const meta = { title: "App/Home/Tasks", component: Home, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Home screen, search, flight worklists, desk overview, run invitation and record task views. Fixed synthetic runtime; actions remain local." } } } } satisfies Meta<typeof Home>;
export default meta;
type Story = StoryObj<typeof meta>;
const path = "/workspaces/catalog-workspace/home";
const render = (task = "", readOnly = false) => <CatalogEnvironment consoleFrame path={`${path}${task}?runId=catalog-run`} route="/workspaces/:workspaceId/home/*" options={{ role: readOnly ? "observer" : "facilitator" }}><Home /></CatalogEnvironment>;
export const Worklists: Story = { render: () => render() };
export const FlightTask: Story = { render: () => render("/flights/catalog-flight/lobby") };
export const ReservationTask: Story = { render: () => render("/reservations/catalog-reservation/lobby") };
export const ReadOnly: Story = { render: () => render("", true) };
export const MissingRecord: Story = { render: () => render("/flights/unavailable/lobby") };

export const SharedLtmEnvironment: Story = { parameters: { docs: { description: { story: "Owned environment controls use the Home navigation owner. New explicit run or module navigation retires prior selection. Real held reply and attachment ordering is verified by the operational browser suite; this preview stays local." } } }, render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/home?runId=catalog-run" route="/workspaces/:workspaceId/home/*" options={{ reads: {"/environments/catalog-operations/health":catalogHealth}, environments: [{...sharedEnvironment,participation:"facilitator"}] }}><Home /></CatalogEnvironment> };
