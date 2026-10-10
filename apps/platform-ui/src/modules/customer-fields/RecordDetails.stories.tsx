import type { Meta, StoryObj } from "@storybook/react-vite";
import { customerProjectionSchema, type FieldValue } from "@airline/contracts";
import { catalogProjection } from "./catalog-fixtures";
import { RecordDetails } from "./RecordDetails";

const projection = catalogProjection;
function valueArgs(value: FieldValue) {
  const next = customerProjectionSchema.parse({ ...projection, records: projection.records.map(row => ({ ...row, fields: row.fields.map(field => ({ ...field, value })) })) });
  return { projection: next, row: next.records[0]! };
}
const meta = {
  title: "App/Customer fields/RecordDetails", component: RecordDetails, tags: ["autodocs"],
  parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The actual customer record details view. Synthetic projections use the public runtime contract. Known, unset, null, unavailable and quarantined values remain distinct. The story performs no schema reads or saves." } } },
  args: { projection, row: projection.records[0]! },
} satisfies Meta<typeof RecordDetails>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Known: Story = {};
export const EmptyText: Story = { args: valueArgs({ state: "known", value: { type: "text", value: "" } }) };
export const Unset: Story = { args: valueArgs({ state: "unset" }) };
export const Null: Story = { args: valueArgs({ state: "null" }) };
export const Unavailable: Story = { args: valueArgs({ state: "unavailable", reason: "not-provided" }) };
export const Quarantined: Story = { args: valueArgs({ state: "quarantined", code: "SYNTHETIC_INVALID_VALUE" }) };
