import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { scannerAttemptSchema } from "@airline/contracts/scanner";
import { ScannerHistory } from "./ScannerHistory";

const scan = scannerAttemptSchema.parse({
  scanId: "11111111-1111-4111-8111-111111111111", pairingId: "22222222-2222-4222-8222-222222222222", armId: "33333333-3333-4333-8333-333333333333",
  runId: "catalog-run", tenantId: "catalog", workspaceId: "catalog-workspace", actorId: "catalog-actor", workstationId: "catalog-desk", readerId: "catalog-reader", flightLegId: "catalog-flight", readerBindingRevision: 1,
  rawPayload: "SYNTHETIC MALFORMED CATALOG PAYLOAD", admittedAt: "2026-10-10T15:00:00.000Z", status: "rejected", issuedPass: null, operationId: null, receipt: null, error: { code: "MALFORMED_PAYLOAD", message: "Synthetic malformed payload example." },
});
function HistoryExample(args: ComponentProps<typeof ScannerHistory>) {
  const [action, setAction] = useState("");
  return <div className="w-full space-y-4"><ScannerHistory {...args} onRefresh={() => setAction("Sample refresh selected.")} onRecover={() => setAction("Sample recovery selected. No boarding request is sent.")} /><p role="status">{action}</p></div>;
}
const meta = {
  title: "App/Scanner/ScannerHistory", component: ScannerHistory, tags: ["autodocs"],
  parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The same owned history view used by Gate and the paired reader. Synthetic rejected scans demonstrate retained facts. Refresh and recovery buttons update only local preview feedback." } } },
  args: { history: { current: [scan], previousPairings: [] }, problem: "", recovering: [], onRefresh: () => {}, onRecover: () => {} },
  argTypes: { onRefresh: { control: false }, onRecover: { control: false } },
  render: args => <HistoryExample {...args} />,
} satisfies Meta<typeof ScannerHistory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const RetainedRejection: Story = {};
export const Empty: Story = { args: { history: { current: [], previousPairings: [] } } };
export const Unavailable: Story = { args: { history: null, problem: "Synthetic history read is unavailable. Refresh current access." } };
export const Recovering: Story = { args: { recovering: [scan.scanId] } };
