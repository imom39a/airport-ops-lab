import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogStationView } from "../../catalog/fixtures";
import { SourceStatus } from "./SourceStatus";

const meta = {
  title: "App/Station/SourceStatus", component: SourceStatus, tags: ["autodocs"],
  parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Station source context. Clock basis, coverage and unavailable source facts use the same rendering as the app. Expand Source details to inspect the module-owned disclosure pattern." } } },
  args: { view: catalogStationView },
} satisfies Meta<typeof SourceStatus>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Complete: Story = {};
export const Partial: Story = { args: { view: { ...catalogStationView, coverage: { ...catalogStationView.coverage, state: "partial", bindings: catalogStationView.coverage.bindings.map(binding => ({ ...binding, state: "partial", freshness: { ...binding.freshness, stale: true } })) } } } };
export const Unknown: Story = { args: { view: { ...catalogStationView, coverage: { ...catalogStationView.coverage, state: "unknown", bindings: [] } } } };
export const ServiceClock: Story = { args: { view: { ...catalogStationView, sourceMode: "connected", clock: { ...catalogStationView.clock, basis: "service", state: "running" } } } };
