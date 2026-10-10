import type { Meta, StoryObj } from "@storybook/react-vite";
import { Panel, Button } from "@airline/ui";

const meta = {
  title: "Controls/Panel",
  component: Panel,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Panel from @airline/ui. Labeled section used for context, forms, recovery and traveller details. Heading and actions wrap on narrow displays. See App entries for real compositions." } } },
  args: { title: "Flight context", description: "Synthetic departure context.", children: <p>LAB123 · JFK → BOS · Gate B12</p> },
} satisfies Meta<typeof Panel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithActions: Story = { args: { actions: <Button variant="secondary">Refresh</Button> } };
export const LongHeading: Story = { args: { title: "Current dated flight and reservation context for a synthetic departure", actions: <><Button variant="secondary">Refresh</Button><Button>Review</Button></> } };
