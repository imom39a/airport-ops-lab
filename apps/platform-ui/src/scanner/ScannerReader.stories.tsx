import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { scannerStateSchema } from "@airline/contracts/scanner";
import { Notice } from "@airline/ui";
import { catalogActionMessage } from "../catalog/runtime";
import { ScannerReaderView, type ScannerReaderModel } from "./ScannerDocument";
import type { ReaderView } from "./reader-controller";
import { catalogArmId, catalogIssuedPass, catalogPairingId, catalogRejectedScan, catalogRoster, catalogScannerState, catalogUncertainScan } from "./catalog-fixtures";

type Scenario = "armed" | "paused" | "rejected" | "unknown" | "expired" | "disconnected" | "newer-pass" | "history-only";
class CatalogReader implements ScannerReaderModel {
  readonly facilitator = true;
  readonly launch = { realm: "demo" as const, workspaceId: "catalog-workspace", runId: "catalog-run", pairingId: catalogPairingId, token: "synthetic-catalog-token" };
  private listeners = new Set<() => void>();
  private view: ReaderView;
  constructor(scenario: Scenario) {
    const pending = scenario === "unknown" ? { scanId: catalogUncertainScan.scanId, pairingId: catalogPairingId, armId: catalogArmId, rawPayload: catalogIssuedPass.rawPayload } : null;
    const stopped = ["paused", "unknown", "expired", "history-only"].includes(scenario);
    this.view = {
      phase: scenario === "expired" ? "expired" : scenario === "history-only" ? "history-only" : "ready",
      connection: scenario === "disconnected" ? "Disconnected" : "Connected",
      state: scannerStateSchema.parse({ ...catalogScannerState, ...(stopped ? { armed: false, armId: null, canScan: false } : {}), ...(scenario === "unknown" ? { unresolvedScanId: catalogUncertainScan.scanId, reason: "ORIGINAL_UNRESOLVED" } : {}) }),
      roster: scenario === "history-only" ? null : scenario === "newer-pass" ? { ...catalogRoster, passengers: catalogRoster.passengers.map(row => ({ ...row, currentIssuedReference: row.currentIssuedReference ? "B".repeat(32) : null })) } : catalogRoster,
      loaded: scenario === "history-only" ? null : catalogIssuedPass, loadedPayload: scenario === "history-only" ? null : catalogIssuedPass.rawPayload, selectedId: "catalog-leg-1", busy: false,
      error: scenario === "expired" ? "Synthetic reader access ended. Restore the original actor before continuing." : scenario === "history-only" ? "New reader input is unavailable. Original history remains visible." : "",
      presentation: pending, lastPresentation: pending, result: scenario === "rejected" ? catalogRejectedScan : scenario === "unknown" ? catalogUncertainScan : null, scanStatus: scenario === "unknown" ? "Outcome unknown" : null,
      history: { current: [scenario === "unknown" ? catalogUncertainScan : catalogRejectedScan], previousPairings: [] }, historyProblem: "", recovering: [], faulting: [], faultNotice: "",
    };
  }
  snapshot = () => this.view;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<ReaderView>) { this.view = { ...this.view, ...patch }; this.listeners.forEach(listener => listener()); }
  load = async () => { this.publish({ loaded: catalogIssuedPass, loadedPayload: catalogIssuedPass.rawPayload, error: catalogActionMessage }); };
  scan = () => {
    const presentation = { scanId: catalogUncertainScan.scanId, pairingId: catalogPairingId, armId: catalogArmId, rawPayload: catalogIssuedPass.rawPayload };
    this.publish({ state: scannerStateSchema.parse({ ...catalogScannerState, armed: false, armId: null, canScan: false, unresolvedScanId: presentation.scanId }), result: catalogUncertainScan, presentation, lastPresentation: presentation, history: { current: [catalogUncertainScan, ...this.view.history?.current.filter(scan => scan.scanId !== presentation.scanId) ?? []], previousPairings: this.view.history?.previousPairings ?? [] }, scanStatus: "Outcome unknown", error: catalogActionMessage });
  };
  recover = async () => { this.publish({ error: catalogActionMessage }); };
  fault: ScannerReaderModel["fault"] = async fault => { this.publish({ faultNotice: `Local ${fault} preview selected. No scan was dispatched.` }); };
  refreshHistory = async () => { this.publish({ historyProblem: catalogActionMessage }); };
}
function Preview({ scenario = "armed" }: { scenario?: Scenario }) {
  const [controller] = useState(() => new CatalogReader(scenario)), [message, setMessage] = useState("");
  return <><Notice title="Synthetic catalog preview">Reader state and callbacks are local. No socket or operational request opens.</Notice>{message && <p role="status">{message}</p>}<ScannerReaderView controller={controller} returnToGate={() => setMessage(catalogActionMessage)} /></>;
}
const meta = { title: "App/Scanner/Reader", component: ScannerReaderView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The production reader screen with paired roster, frozen issued pass, scan feedback, original recovery, facilitator faults and history. Launch and authorization stay in the production route adapter. Catalog state and actions are local." } } } } satisfies Meta<typeof ScannerReaderView>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const Armed: Story = { render: () => <Preview /> };
export const Paused: Story = { render: () => <Preview scenario="paused" /> };
export const Rejected: Story = { render: () => <Preview scenario="rejected" /> };
export const OutcomeUnknown: Story = { render: () => <Preview scenario="unknown" /> };
export const AccessEnded: Story = { render: () => <Preview scenario="expired" /> };
export const Disconnected: Story = { render: () => <Preview scenario="disconnected" /> };
export const NewerPassAvailable: Story = { render: () => <Preview scenario="newer-pass" /> };
export const HistoryOnly: Story = { render: () => <Preview scenario="history-only" /> };
