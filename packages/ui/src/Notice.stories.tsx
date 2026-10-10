import type { Meta, StoryObj } from "@storybook/react-vite";
import { Notice, Button } from "@airline/ui";

const meta = {
  title: "Controls/Notice",
  component: Notice,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Notice from @airline/ui. Shared feedback message with optional content and action. Danger uses role=alert; other tones use role=status. Operational interpretation remains with the caller." } } },
  args: { tone: "neutral", title: "Current workspace", children: "Synthetic records are available." },
  argTypes: { tone: { control: "select", options: ["neutral", "success", "warning", "danger"] } },
} satisfies Meta<typeof Notice>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Neutral: Story = {};
export const Success: Story = { args: { tone: "success", title: "Sample saved" } };
export const Warning: Story = { args: { tone: "warning", title: "Result unconfirmed", children: "Resolve this original request before another action." } };
export const Danger: Story = { args: { tone: "danger", title: "Unable to load workspace", children: "Refresh current access and try again." } };
export const WithAction: Story = { args: { action: <Button variant="secondary">Refresh</Button> } };
