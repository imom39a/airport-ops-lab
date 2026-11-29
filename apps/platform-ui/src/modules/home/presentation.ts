import type { OperationalState, Passenger, Reservation } from "@airline/contracts";

export { roleLabels } from "../../runtime/operating-role";

export { presetLabel } from "../../run-presentation";

export function passengerName(passenger: Passenger | undefined) {
  return passenger ? `${passenger.givenName} ${passenger.familyName}` : "Unavailable";
}

export function reservationNames(reservation: Reservation, state: OperationalState) {
  return reservation.passengerIds.map(id => passengerName(state.passengers.find(passenger => passenger.id === id))).join(" · ");
}

export function stationTime(instant: string, timeZone: string | undefined) {
  if (!timeZone) return "Unavailable";
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(instant));
}
