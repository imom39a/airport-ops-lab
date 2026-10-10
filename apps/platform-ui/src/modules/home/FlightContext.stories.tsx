import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogFlight, catalogReservation, catalogState } from "../../catalog/fixtures";
import { FlightContext } from "./FlightContext";

const meta = {
  title: "App/Home/FlightContext", component: FlightContext, tags: ["autodocs"],
  parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Home context panel, including its CSS Module. Fixed synthetic data demonstrates dated flight facts and expandable details. Owned by modules/home; use shared Panel and StatusBadge for other contexts." } } },
  args: { flight: catalogFlight, reservation: catalogReservation, state: catalogState },
} satisfies Meta<typeof FlightContext>;
export default meta;
type Story = StoryObj<typeof meta>;
export const WithReservation: Story = {};
export const FlightOnly: Story = { args: { reservation: undefined } };
export const MissingLayout: Story = { args: { state: { ...catalogState, layouts: [] } } };
export const ClosedFlight: Story = { args: { flight: { ...catalogFlight, mode: "closed" } } };
