import type { Meta, StoryObj } from "@storybook/react-vite";
import { Table } from "@airline/ui";

const meta = {
  title: "Controls/Table",
  component: Table,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Table from @airline/ui. Native table in a keyboard reachable scroll region. Used by rosters, manifests and registry worklists. Features supply row structure; caption names the table and its region. See Controls/Workflows/Scroll Restoration for retained view intent." } } },
  args: { caption: "Synthetic flight worklist", children: <><thead><tr><th scope="col">Flight</th><th scope="col">Route</th><th scope="col">Gate</th></tr></thead><tbody><tr><th scope="row">LAB123</th><td>JFK → BOS</td><td>B12</td></tr><tr><th scope="row">LAB456</th><td>JFK → ORD</td><td>B14</td></tr></tbody></> },
} satisfies Meta<typeof Table>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Populated: Story = {};
export const Empty: Story = { args: { children: <><thead><tr><th scope="col">Flight</th></tr></thead><tbody><tr><td>No matching synthetic flights.</td></tr></tbody></> } };
export const Overflow: Story = { args: { className: "min-w-[64rem]", regionClassName: "max-h-48", children: <><thead><tr><th scope="col">Flight</th><th scope="col">Details</th><th scope="col">Gate</th></tr></thead><tbody>{Array.from({ length: 20 }, (_, index) => <tr key={index}><th scope="row">LAB{index + 100}</th><td>Synthetic station worklist record</td><td>B12</td></tr>)}</tbody></> } };
