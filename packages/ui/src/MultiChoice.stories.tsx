import type { Meta, StoryObj } from "@storybook/react-vite";
import { MultiChoice } from "@airline/ui";

const meta = {
  title: "Controls/MultiChoice",
  component: MultiChoice,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import MultiChoice from @airline/ui. Multiple choice field used for customer columns and access capabilities. Read repeated native values with FormData.getAll. The feature owns selection policy." } } },
  args: { label: "Visible columns", name: "columns", defaultValue: ["flight"], options: [{ value: "flight", label: "Flight" }, { value: "gate", label: "Gate" }, { value: "source", label: "Source", disabled: true }] },
} satisfies Meta<typeof MultiChoice>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const EmptySelection: Story = { args: { defaultValue: [] } };
export const Disabled: Story = { args: { disabled: true } };
