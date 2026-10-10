import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { scannerStateSchema } from "@airline/contracts/scanner";
import { catalogScannerState, catalogUncertainScan } from "../../scanner/catalog-fixtures";
import { catalogActionMessage } from "../../catalog/runtime";
import { ReaderControls, type GateReaderControlsModel } from "./ReaderControls";
import type { GateReaderFrame } from "./reader-controller";

function Preview({ armed = false, unresolved = false, disconnected = false, readOnly = false }: { armed?: boolean; unresolved?: boolean; disconnected?: boolean; readOnly?: boolean }) {
  const [message, setMessage] = useState("");
  const [frame, setFrame] = useState<GateReaderFrame>({
    enrollment: { gateContextId: catalogScannerState.gateContextId, gateToken: "synthetic-gate-token", workstationId: "catalog-desk", readerId: "catalog-reader" },
    state: scannerStateSchema.parse({ ...catalogScannerState, armed, armId: armed ? catalogScannerState.armId : null, canScan: armed && !unresolved, unresolvedScanId: unresolved ? catalogUncertainScan.scanId : null }),
    connection: disconnected ? "Disconnected" : "Connected", retainedPairing: null, history: { current: unresolved ? [catalogUncertainScan] : [], previousPairings: [] }, result: unresolved ? catalogUncertainScan : null, busy: false, error: disconnected ? "Synthetic connection unavailable." : null,
  });
  const reader: GateReaderControlsModel = {
    launch: () => { setMessage(catalogActionMessage); }, needsPause: () => unresolved,
    arm: async () => { setFrame(value => ({ ...value, state: catalogScannerState })); setMessage(catalogActionMessage); },
    pause: async () => { setFrame(value => ({ ...value, state: scannerStateSchema.parse({ ...(value.state ?? catalogScannerState), armed: false, armId: null, canScan: false }) })); setMessage(catalogActionMessage); return true; },
    recover: async () => { setMessage(catalogActionMessage); },
  };
  return <><ReaderControls reader={reader} frame={frame} flightId="catalog-flight" active readOnly={readOnly} reconnect={() => setMessage(catalogActionMessage)} /><p role="status">{message}</p></>;
}
const meta = { title: "App/Gate/Reader controls", component: ReaderControls, tags: ["autodocs"], parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The production Gate pairing, arm, pause and original-scan controls. Buttons update local preview state without enrollment, navigation or operational writes." } } } } satisfies Meta<typeof ReaderControls>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const Paused: Story = { render: () => <Preview /> };
export const Armed: Story = { render: () => <Preview armed /> };
export const OriginalUnresolved: Story = { render: () => <Preview unresolved /> };
export const Disconnected: Story = { render: () => <Preview disconnected /> };
export const ReadOnly: Story = { render: () => <Preview readOnly /> };
