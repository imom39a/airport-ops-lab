import type { Meta, StoryObj } from "@storybook/react-vite";
import { RadioGroup } from "@airline/ui";

const meta = {
  title: "Controls/RadioGroup",
  component: RadioGroup,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import RadioGroup from @airline/ui. Single choice field with an accessible group label and arrow key navigation. Use Select for a longer list of choices." } } },
  args: { label: "View density", defaultValue: "comfortable", options: [{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }, { value: "unavailable", label: "Unavailable", disabled: true }] },
} satisfies Meta<typeof RadioGroup>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
