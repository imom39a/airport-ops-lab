import type { OperationalState, Reservation } from "@airline/contracts";
import { Button, Notice } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OperatingSelectionController, SelectionState } from "../../runtime";
import { FlightContext } from "./FlightContext";
import { ReservationPicker } from "./ReservationPicker";
import { ReservationSelection } from "./ReservationSelection";

export function HomeTask({ destination, state, selection, controller, openReservation, openPassenger }: { destination: string; state: OperationalState; selection: SelectionState; controller: OperatingSelectionController; openReservation: (reservation: Reservation) => void; openPassenger: () => void }) {
  const { workspace } = useModuleContext();
  const [kind, id, task, extra] = destination.split("/");
  const reservation = kind === "reservations" && task === "lobby" && id === selection.reservationId ? state.reservations.find(candidate => candidate.id === id) : undefined;
  const flight = state.flights.find(candidate => candidate.id === selection.flightId);
  const exactFlight = kind === "flights" && id === flight?.id && (task === "lobby" || task === "gate");
  const current = !extra && selection.task === task && (exactFlight || reservation);
  if (!current || !flight || reservation && !state.passengerLegs.some(leg => leg.flightLegId === flight.id && reservation.passengerIds.includes(leg.passengerId))) return <Notice title="This record is not open">Return to search and open the flight or reservation again.</Notice>;
  const passengerReady = workspace.modules.some(module => module.id === "passenger-desk" && module.status === "ready");
  return <><FlightContext flight={flight} reservation={reservation} state={state} />{task === "lobby" ? <>{reservation ? <ReservationSelection flight={flight} reservation={reservation} state={state} selection={selection} controller={controller} /> : <ReservationPicker flight={flight} state={state} openReservation={openReservation} />}{passengerReady ? <Button onClick={openPassenger}>Open in Lobby</Button> : <Notice title="Lobby unavailable">Lobby is unavailable in this workspace. Choose another reservation or return to search.</Notice>}</> : <Notice title="Gate unavailable">Gate is unavailable in this workspace. The exact dated flight remains selected.</Notice>}</>;
}
