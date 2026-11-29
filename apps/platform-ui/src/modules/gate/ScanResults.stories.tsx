import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { commandEnvelopeSchema, receiptSchema, retainedRunSummarySchema, snapshotSchema } from "@airline/contracts";
import { catalogSnapshot, catalogActionMessage } from "../../catalog/runtime";
import { LatestBoardingResult } from "./ScanResults";
import type { OriginalRunOperation } from "../../runtime";

const operationId = "10000000-0000-4000-8000-000000000009";
const document = { id: "catalog-document", passengerLegId: "catalog-leg-1", revision: 1, seat: "12A", token: "SIM:catalog-run:catalog-document:1", outputState: "fixture-delivered", synthetic: true };
const snapshot = snapshotSchema.parse({ ...catalogSnapshot, state: { ...catalogSnapshot.state, boardingDocuments: [document] } });
const envelope = commandEnvelopeSchema.parse({ operationId, command: "boardPassenger", workstationId: "catalog-desk", expected: { passengerLegRevision: 1, documentRevision: 1, readerBindingRevision: 1 }, payload: { flightLegId: "catalog-flight", readerId: "catalog-reader", token: document.token } });
function Preview({ code = "ALREADY_BOARDED", message = "This traveller has already boarded this dated flight.", uncertain = false }: { code?: string; message?: string; uncertain?: boolean }) {
  const [action, setAction] = useState("");
  const status = code === "BOARDED" ? "committed" : "rejected";
  const latest: OriginalRunOperation = { ...retainedRunSummarySchema.parse({ kind: "run-command", realm: "named", actorId: "catalog-actor", tenantId: "catalog-tenant", workspaceId: "catalog-workspace", runId: "catalog-run", sourceGeneration: 1, naming: null, envelope, state: uncertain ? "uncertain" : "terminal", ...(uncertain ? {} : { outcome: { status } }) }), envelope, message: uncertain ? "The reply was lost. Recover this exact original before presenting another pass." : message, ...(uncertain ? {} : { receipt: receiptSchema.parse({ schemaVersion: 1, runId: "catalog-run", operationId, command: "boardPassenger", outcome: { status, code, message }, committedCursor: snapshot.cursor, changes: { updates: [], tombstones: [] }, simulationTime: snapshot.clock.simulationTime, wallTime: snapshot.clock.simulationTime }) }) };
  return <><LatestBoardingResult latest={latest} snapshot={snapshot} busy={false} resolve={() => setAction(catalogActionMessage)} /><p role="status">{action}</p></>;
}
const meta = { title: "App/Gate/Boarding results", component: LatestBoardingResult, tags: ["autodocs"], parameters: { docs: { description: { component: "The actual latest SIM result keeps the business outcome, reason, traveller and seat visible. Only the exact technical Original identity uses a disclosure. Uncertainty and original recovery remain prominent. Local preview actions do not dispatch operational requests." } } } } satisfies Meta<typeof LatestBoardingResult>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const AlreadyBoarded: Story = { render: () => <Preview /> };
export const WrongFlight: Story = { render: () => <Preview code="WRONG_FLIGHT" message="This pass belongs to another dated flight." /> };
export const Outdated: Story = { render: () => <Preview code="DOCUMENT_OUTDATED" message="This boarding pass is outdated. Use the current issued document." /> };
export const Malformed: Story = { render: () => <Preview code="MALFORMED_TOKEN" message="This virtual token is malformed. Review the original input before scanning again." /> };
export const Completed: Story = { render: () => <Preview code="BOARDED" message="Boarding completed for this traveller." /> };
export const Unconfirmed: Story = { render: () => <Preview uncertain /> };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const CompletedDeveloperMode: Story = { ...Completed, parameters: { ...Completed.parameters, developerMode: "on" } };
export const UnconfirmedDeveloperMode: Story = { ...Unconfirmed, parameters: { ...Unconfirmed.parameters, developerMode: "on" } };
