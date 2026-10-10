import type { Meta, StoryObj } from "@storybook/react-vite";
import { Spinner } from "@airline/ui";

const meta = {
  title: "Controls/Spinner",
  component: Spinner,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Spinner from @airline/ui. Labeled loading indicator that respects reduced motion. Use Button loading for pending actions and Spinner for loading content." } } },
  args: { label: "Loading workspace" },
} satisfies Meta<typeof Spinner>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = {};
