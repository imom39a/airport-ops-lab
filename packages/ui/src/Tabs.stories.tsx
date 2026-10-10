import type { Meta, StoryObj } from "@storybook/react-vite";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@airline/ui";

const meta = {
  title: "Controls/Tabs",
  component: Tabs,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Tabs from @airline/ui. Compound task navigation: Tabs, TabsList, TabsTrigger and TabsContent. Used in Passenger Desk, Gate and administration. Manual activation moves focus with arrows and selects with Enter or Space. Keep workflow controllers outside tab panels." } } },
  subcomponents: { TabsList, TabsTrigger, TabsContent },
  args: { defaultValue: "overview", activationMode: "manual" },
  render: args => <Tabs {...args} className="w-80"><TabsList aria-label="Worklist task"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="history">History</TabsTrigger><TabsTrigger value="unavailable" disabled>Unavailable</TabsTrigger></TabsList><TabsContent value="overview">Current synthetic worklist.</TabsContent><TabsContent value="history">No retained operations.</TabsContent></Tabs>,
} satisfies Meta<typeof Tabs>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ManualActivation: Story = {};
export const AutomaticActivation: Story = { args: { activationMode: "automatic" } };
