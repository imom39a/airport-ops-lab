import type { Meta, StoryObj } from "@storybook/react-vite";
import type { OperationalState } from "@airline/contracts";
import PassengerDesk from "./index";
import { CatalogEnvironment } from "../../catalog/runtime";
import { catalogState } from "../../catalog/fixtures";
const meta = { title: "App/Passenger Desk/Tasks", component: PassengerDesk, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual roster, party check-in, seat map, bags, documents, hold resolution and reservation history. Story-only runtime uses the production selection and intent owners. Actions never contact an operational API." } } } } satisfies Meta<typeof PassengerDesk>;
export default meta;
type Story = StoryObj<typeof meta>;
const render = (task: string, readOnly = false, hold = false) => <CatalogEnvironment consoleFrame path={`/workspaces/catalog-workspace/passenger-desk/reservations/catalog-reservation/${task}?runId=catalog-run`} route="/workspaces/:workspaceId/passenger-desk/*" options={{ role: readOnly ? "observer" : "facilitator", state: hold ? { ...catalogState, passengerLegs: catalogState.passengerLegs.map((leg, index) => index === 0 ? { ...leg, hold: { reason: "Synthetic document review", code: "SYNTHETIC_REVIEW", kind: "synthetic" as const } } : leg) } : catalogState }}><PassengerDesk /></CatalogEnvironment>;
export const Roster: Story = { render: () => render("overview") };
export const Seats: Story = { render: () => render("seats") };
export const Bags: Story = { render: () => render("bags") };
export const History: Story = { render: () => render("history") };
export const ReviewHold: Story = { render: () => render("overview", false, true) };
export const ReadOnly: Story = { render: () => render("overview", true) };
export const MissingRecord: Story = { render: () => <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/passenger-desk/reservations/unavailable/overview?runId=catalog-run" route="/workspaces/:workspaceId/passenger-desk/*"><PassengerDesk /></CatalogEnvironment> };
function virtualPass(carrier: "LAB" | "LTM") {
  const state: OperationalState = {
    ...catalogState,
    flights: catalogState.flights.map(flight => ({...flight, operatingCarrier: carrier, displayFlight: `${carrier}${flight.flightNumber}`})),
    passengerLegs: catalogState.passengerLegs.map(leg => leg.id === "catalog-leg-1" ? {...leg, boardingDocumentId: "catalog-pass-1"} : leg),
    boardingDocuments: [{id: "catalog-pass-1", passengerLegId: "catalog-leg-1", revision: 1, seat: "12A", token: `CATALOG-${carrier}-VIRTUAL-PASS`, outputState: "issued", synthetic: true}],
  };
  return <CatalogEnvironment consoleFrame path="/workspaces/catalog-workspace/passenger-desk/reservations/catalog-reservation/overview?runId=catalog-run" route="/workspaces/:workspaceId/passenger-desk/*" options={{state}}><PassengerDesk /></CatalogEnvironment>;
}
export const LabVirtualPass: Story = {render: () => virtualPass("LAB")};
export const LtmVirtualPass: Story = {render: () => virtualPass("LTM")};

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const RosterDeveloperMode: Story = { ...Roster, parameters: { ...Roster.parameters, developerMode: "on" } };
export const HistoryDeveloperMode: Story = { ...History, parameters: { ...History.parameters, developerMode: "on" } };
