import type { OperationalState, Passenger, Reservation, Role } from "@airline/contracts";

export const roleLabels: Record<Role, string> = { facilitator: "Facilitator", observer: "Observer", "airport-agent": "Airport agent", "visitor-agent": "Visitor agent" };

export function presetLabel(preset: string) {
  return preset.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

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
