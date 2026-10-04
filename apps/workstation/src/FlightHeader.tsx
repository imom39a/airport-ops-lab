import type {
  PassengerLeg,
  Flight,
  OperationalState,
  Passenger,
  Reservation,
} from "@airline/contracts";
import { time, relative } from "./presentation";

export function FlightHeader({
  flight,
  pnr,
  state,
}: {
  flight: Flight | undefined;
  pnr: Reservation | undefined;
  state: OperationalState;
}) {
  const departureZone = state.stations.find(
    (s) => s.code === flight?.departureStation,
  )?.timeZone;
  return (
    <section className="contextbar" aria-label="Flight and reservation context">
      {flight ? (
        <>
          <div>
            <span className="eyebrow">DATED FLIGHT LEG</span>
            <strong className="flight-number">{flight.displayFlight}</strong>
            <small>
              {flight.departureLocalDate ?? flight.originDate} ·{" "}
              {flight.departureStation} origin date
            </small>
          </div>
          <div>
            <strong>
              {flight.departureStation} <span className="muted">→</span>{" "}
              {flight.arrivalStation}
            </strong>
            <small>
              {time(
                flight.estimatedDeparture,
                state.stations.find((s) => s.code === flight.departureStation)
                  ?.timeZone,
              )}{" "}
              departure
            </small>
          </div>
          <div>
            <span className="eyebrow">GATE / AIRCRAFT</span>
            <strong>
              {flight.gate} / {flight.aircraftId}
            </strong>
            <small>
              {state.layouts.find((l) => l.id === flight.layoutId)?.capacity}{" "}
              seats · {flight.mode}
            </small>
          </div>
          <div>
            <span className="eyebrow">CHECK-IN / BAGS CLOSE</span>
            <strong>{time(relative(flight, 30), departureZone)}</strong>
            <small>
              Board {time(relative(flight, 30), departureZone)}–
              {time(relative(flight, 5), departureZone)}
            </small>
          </div>
        </>
      ) : (
        <div>
          <span className="eyebrow">EMPTY LAB</span>
          <strong>No dated flights</strong>
          <small>Add a synthetic departure with staff run controls.</small>
        </div>
      )}
      <div className="pnr-context">
        <span className="eyebrow">RESERVATION CONTEXT</span>
        <strong>{pnr?.locator ?? "No PNR selected"}</strong>
        {pnr && <small>{pnr.passengerIds.length} adults</small>}
      </div>
    </section>
  );
}
