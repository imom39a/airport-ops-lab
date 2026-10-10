import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusBadge } from "@airline/ui";

const meta = {
  title: "Controls/StatusBadge",
  component: StatusBadge,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import StatusBadge from @airline/ui. Shared status treatment used throughout the platform. Include explicit text so status does not rely on color." } } },
  args: { tone: "neutral", children: "Read only" },
  argTypes: { tone: { control: "select", options: ["neutral", "success", "warning", "danger"] } },
} satisfies Meta<typeof StatusBadge>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Neutral: Story = {};
export const Success: Story = { args: { tone: "success", children: "Available" } };
export const Warning: Story = { args: { tone: "warning", children: "Partial coverage" } };
export const Danger: Story = { args: { tone: "danger", children: "Unavailable" } };
