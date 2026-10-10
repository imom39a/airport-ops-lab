import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogFlight, catalogState } from "../../catalog/fixtures";
import { ReservationPicker } from "./ReservationPicker";

function PickerExample(args: ComponentProps<typeof ReservationPicker>) {
  const [selected, setSelected] = useState("");
  return <div className="space-y-4"><ReservationPicker {...args} openReservation={reservation => setSelected(reservation.locator)} /><p role="status">{selected ? `Selected synthetic PNR: ${selected}` : "Choose a synthetic reservation."}</p></div>;
}
const meta = {
  title: "App/Home/ReservationPicker", component: ReservationPicker, tags: ["autodocs"],
  parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Home reservation picker and styles. Opening a PNR updates only this story's local selection. It does not navigate or call an API." } } },
  args: { flight: catalogFlight, state: catalogState, openReservation: () => {} },
  argTypes: { openReservation: { control: false } },
  render: args => <PickerExample {...args} />,
} satisfies Meta<typeof ReservationPicker>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Populated: Story = {};
export const Empty: Story = { args: { state: { ...catalogState, reservations: [] } } };
