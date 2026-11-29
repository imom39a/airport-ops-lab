import type { Meta, StoryObj } from "@storybook/react-vite";
import Gate from "./index";
import { catalogState } from "../../catalog/fixtures";
import { CatalogEnvironment } from "../../catalog/runtime";
const meta = { title: "App/Gate/Tasks", component: Gate, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Production Console A composition: prominent dated-flight band, compact six-column manifest, unified boarding dock and internally scrolling traveller details. Setup and technical details use owned disclosures. Observer scope isolates the task UI from live scanner enrollment. Paired reader states have separate entries." } } } } satisfies Meta<typeof Gate>;
export default meta;
type Story = StoryObj<typeof meta>;
const render = (task: string) => <CatalogEnvironment consoleFrame path={`/workspaces/catalog-workspace/gate/flights/catalog-flight/${task}?runId=catalog-run`} route="/workspaces/:workspaceId/gate/*" options={{ role: "observer" }}><Gate /></CatalogEnvironment>;
export const Boarding: Story = { render: () => render("boarding") };
export const Manifest: Story = { render: () => render("manifest") };
export const Closeout: Story = { render: () => render("closeout") };
export const MissingRecord: Story = { render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/gate/flights/unavailable/boarding?runId=catalog-run" route="/workspaces/:workspaceId/gate/*" options={{ role: "observer" }}><Gate /></CatalogEnvironment> };

const longState = {
  ...catalogState,
  passengers: Array.from({ length: 120 }, (_, index) => ({ ...catalogState.passengers[0]!, id: `catalog-passenger-${index + 1}`, givenName: `Traveller ${String(index + 1).padStart(3, "0")}`, familyName: index === 119 ? "Example with a long synthetic family name" : "Example" })),
  passengerLegs: Array.from({ length: 120 }, (_, index) => ({ ...catalogState.passengerLegs[0]!, id: `catalog-leg-${index + 1}`, passengerId: `catalog-passenger-${index + 1}`, seat: `${Math.floor(index / 6) + 1}${"ABCDEF"[index % 6]}` })),
  reservations: [{ ...catalogState.reservations[0]!, passengerIds: Array.from({ length: 120 }, (_, index) => `catalog-passenger-${index + 1}`) }],
};
export const LongManifest: Story = { parameters: { docs: { description: { story: "The actual 120-row manifest keeps passenger and hold facts readable in compact rows. The owned table retains keyboard horizontal scrolling at small widths." } } }, render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/gate/flights/catalog-flight/boarding?runId=catalog-run" route="/workspaces/:workspaceId/gate/*" options={{ role: "observer", state: longState }}><Gate /></CatalogEnvironment> };

const readOnlyPreparing = { ...catalogState, flights: catalogState.flights.map(flight => ({ ...flight, mode: "preparation" as const })) };
export const ReadOnlyPreparing: Story = { render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/gate/flights/catalog-flight/boarding?runId=catalog-run" route="/workspaces/:workspaceId/gate/*" options={{role:"observer",state:readOnlyPreparing}}><Gate /></CatalogEnvironment>, parameters:{docs:{description:{story:"The actual observer presentation retains readiness and manifest facts while omitting operational controls. Current operators keep their pending and preparation controls; original recovery is independent."}}} };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const BoardingDeveloperMode: Story = { ...Boarding, parameters: { ...Boarding.parameters, developerMode: "on" } };
export const CloseoutDeveloperMode: Story = { ...Closeout, parameters: { ...Closeout.parameters, developerMode: "on" } };
