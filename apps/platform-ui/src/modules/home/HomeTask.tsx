import type { OperationalState, Reservation } from "@airline/contracts";
import { Notice } from "@airline/ui";
import type { OperatingSelectionController, SelectionState } from "../../runtime";
import { FlightContext } from "./FlightContext";
import { ReservationPicker } from "./ReservationPicker";
import { ReservationSelection } from "./ReservationSelection";

export function HomeTask({ destination, state, selection, controller, openReservation }: { destination: string; state: OperationalState; selection: SelectionState; controller: OperatingSelectionController; openReservation: (reservation: Reservation) => void }) {
  const [kind, id, task, extra] = destination.split("/");
  const reservation = kind === "reservations" && task === "lobby" && id === selection.reservationId ? state.reservations.find(candidate => candidate.id === id) : undefined;
  const flight = state.flights.find(candidate => candidate.id === selection.flightId);
  const exactFlight = kind === "flights" && id === flight?.id && (task === "lobby" || task === "gate");
  const current = !extra && selection.task === task && (exactFlight || reservation);
  if (!current || !flight || reservation && !state.passengerLegs.some(leg => leg.flightLegId === flight.id && reservation.passengerIds.includes(leg.passengerId))) return <Notice title="Selected context unavailable">Choose the exact dated flight or reservation from Home. The current operation has no matching selection for this address.</Notice>;
  return <><FlightContext flight={flight} reservation={reservation} state={state} />{task === "lobby" && !reservation ? <ReservationPicker flight={flight} state={state} openReservation={openReservation} /> : task === "lobby" && reservation ? <><ReservationSelection flight={flight} reservation={reservation} state={state} selection={selection} controller={controller} /><Notice title="Passenger Desk unavailable">Passenger Desk is unavailable in this workspace. Choose another reservation or return to Home.</Notice></> : <Notice title="Gate unavailable">Gate is unavailable in this workspace. The exact dated flight remains selected.</Notice>}</>;
}
