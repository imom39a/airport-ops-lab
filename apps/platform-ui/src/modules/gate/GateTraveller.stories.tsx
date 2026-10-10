import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogFlight, catalogState } from "../../catalog/fixtures";
import { GateTraveller } from "./GateTraveller";

const leg = catalogState.passengerLegs[0]!;
const meta = {
  title: "App/Gate/GateTraveller", component: GateTraveller, tags: ["autodocs"],
  parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The actual Gate traveller panel. Uses a shared Panel with module-owned fact layout. Synthetic examples retain the difference between acceptance, boarding, holds and bag observations." } } },
  args: { state: catalogState, flight: catalogFlight, leg },
} satisfies Meta<typeof GateTraveller>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Accepted: Story = {};
export const Boarded: Story = { args: { leg: { ...leg, boarded: true } } };
export const ReviewHold: Story = { args: { leg: { ...leg, hold: { code: "SYNTHETIC_REVIEW", kind: "synthetic", reason: "Synthetic review required" } } } };
export const NoSelection: Story = { args: { leg: undefined } };
export const MissingFacts: Story = { args: { state: { ...catalogState, passengers: [], reservations: [], coupons: [] } } };
