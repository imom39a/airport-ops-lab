import {catalogHealth} from "../../runtime/catalog-health";
import { sharedEnvironment } from "../../runtime/catalog-environments";
import type { Meta, StoryObj } from "@storybook/react-vite";
import Lab from "./index";
import { CatalogEnvironment } from "../../catalog/runtime";
import { catalogTraining } from "../../catalog/runtime-fixtures";
import { catalogState } from "../../catalog/fixtures";
const meta = { title: "App/Lab/Run management", component: Lab, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual run creation, clock controls, workstation, flight creation, invitations and members. Dialogs are available from their normal triggers. Fixed synthetic fixtures; all actions stay local." } } } } satisfies Meta<typeof Lab>;
export default meta;
type Story = StoryObj<typeof meta>;
const render = (empty = false, readOnly = false) => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/lab?runId=catalog-run" route="/workspaces/:workspaceId/lab/*" options={{ role: readOnly ? "observer" : "facilitator", state: empty ? { ...catalogState, flights: [], passengerLegs: [], seats: [] } : catalogState }}><Lab /></CatalogEnvironment>;
export const Facilitator: Story = { render: () => render() };
export const EmptyRun: Story = { render: () => render(true) };
export const ReadOnly: Story = { render: () => render(false, true) };
export const ImportedTrainingFlight: Story = { render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/lab?runId=catalog-run" route="/workspaces/:workspaceId/lab/*" options={{ training: catalogTraining }}><Lab /></CatalogEnvironment> };

export const SharedLtmEnvironment: Story = { parameters: { docs: { description: { story: "Owned environment controls use the Lab navigation owner. New explicit run or module navigation retires prior selection. Real held reply and attachment ordering is verified by the operational browser suite; this preview stays local." } } }, render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/lab?runId=catalog-run" route="/workspaces/:workspaceId/lab/*" options={{ reads: {"/environments/catalog-operations/health":catalogHealth}, environments: [{...sharedEnvironment,participation:"facilitator"}] }}><Lab /></CatalogEnvironment> };
