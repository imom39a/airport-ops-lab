import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogStationView } from "../../catalog/fixtures";
import { Movements } from "./Movements";

function MovementExample(args: ComponentProps<typeof Movements>) {
  const [selected, setSelected] = useState("");
  return <div className="w-full space-y-4"><Movements {...args} open={row => setSelected(row.reference.externalId)} /><p role="status">{selected ? `Selected synthetic flight: ${selected}` : "Choose a synthetic movement."}</p></div>;
}
const meta = {
  title: "App/Station/Movements", component: Movements, tags: ["autodocs"],
  parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Station Board movement tables and CSS Module, composed with shared Table and Button controls. Flight selection stays local to this preview. Native table semantics, named scroll regions and the flight button ref remain available." } } },
  args: { view: catalogStationView, disabled: false, open: () => {} },
  argTypes: { open: { control: false } },
  render: args => <MovementExample {...args} />,
} satisfies Meta<typeof Movements>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ArrivalsAndDepartures: Story = {};
export const ReadOnly: Story = { args: { disabled: true } };
export const Empty: Story = { args: { view: { ...catalogStationView, rows: [], collection: { complete: true, total: 0, matchedTotal: 0, unavailableTotal: 0 } } } };
export const PartialCoverage: Story = { args: { view: { ...catalogStationView, rows: [], coverage: { ...catalogStationView.coverage, state: "partial" }, collection: { complete: true, total: 0, matchedTotal: 0, unavailableTotal: 0 } } } };
export const UnavailableTimes: Story = { args: { view: { ...catalogStationView, rows: catalogStationView.rows.map(row => ({ ...row, group: "time-unavailable", movement: { ...row.movement, scheduled: null, estimated: null, effective: null, effectiveBasis: null, local: null, varianceMinutes: null, varianceBasis: null } })) } } };
