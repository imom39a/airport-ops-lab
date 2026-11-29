import type { Meta, StoryObj } from "@storybook/react-vite";
import { operationalStateSchema, type BoardingDocument } from "@airline/contracts";
import { CatalogEnvironment } from "../../catalog/runtime";
import { catalogState } from "../../catalog/fixtures";
import { Documents } from "./Documents";
function Preview({ output = "succeeded", readOnly = false }: { output?: "pending" | "succeeded" | "failed"; readOnly?: boolean }) {
  const document: BoardingDocument = { id: "catalog-document", passengerLegId: "catalog-leg-1", seat: "12A", token: "SYNTHETIC-CATALOG-PASS", revision: 1, outputState: output, synthetic: true };
  const state = operationalStateSchema.parse({ ...catalogState,
    passengerLegs: catalogState.passengerLegs.map((leg, index) => index === 0 ? { ...leg, boardingDocumentId: document.id } : leg), boardingDocuments: [document],
    workstations: [{ id: "catalog-desk", mode: "lobby", station: "JFK", deviceIds: ["catalog-printer"], actorId: "catalog-actor" }],
    devices: [{ id: "catalog-printer", type: "passPrinter", state: "online", workstationId: "catalog-desk", revision: 1 }],
    printJobs: [{ id: "catalog-print-job", documentId: document.id, documentKind: "pass", documentRevision: 1, deviceId: "catalog-printer", workstationId: "catalog-desk", state: output, revision: 1, requestedAt: "2026-10-10T15:00:00.000Z", failurePlanned: false, ...(output === "failed" ? { failureReason: "Synthetic printer offline." } : {}) }],
  });
  return <CatalogEnvironment options={{ state }}><Documents state={state} leg={state.passengerLegs[0]!} name="Avery Example" canOperate={!readOnly} /></CatalogEnvironment>;
}
const meta = { title: "App/Passenger Desk/Documents", component: Documents, tags: ["autodocs"], parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The production virtual pass, issuance token and output history. A synthetic document and registered printer expose delivered, pending and failed output states. Output actions use the local catalog runtime." } } } } satisfies Meta<typeof Documents>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const Delivered: Story = { render: () => <Preview /> };
export const Pending: Story = { render: () => <Preview output="pending" /> };
export const Failed: Story = { render: () => <Preview output="failed" /> };
export const ReadOnly: Story = { render: () => <Preview readOnly /> };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const DeliveredDeveloperMode: Story = { ...Delivered, parameters: { ...Delivered.parameters, developerMode: "on" } };
