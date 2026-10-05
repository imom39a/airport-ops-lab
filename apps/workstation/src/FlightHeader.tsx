import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { useLayoutEffect, useRef } from "react";
import { time, relative, badge } from "./presentation";

export function FlightHeader({ flight, pnr, state }: {
  flight: Flight | undefined;
  pnr: Reservation | undefined;
  state: OperationalState;
}) {
  const context = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = context.current;
    const app = element?.closest<HTMLElement>(".app");
    if (!element || !app) return;
    const measure = () => app.style.setProperty("--flight-context-height", `${element.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => { observer.disconnect(); app.style.removeProperty("--flight-context-height"); };
  }, []);
  const zone = state.stations.find(s => s.code === flight?.departureStation)?.timeZone;
  return <section ref={context} className="contextbar compact-context" aria-label="Flight and reservation context">
    {flight ? <>
      <div className="flight-identity"><strong className="flight-number">{flight.displayFlight}</strong>
        <span>{flight.departureLocalDate ?? flight.originDate}</span></div>
      <div className="route-context"><strong>{flight.departureStation} → {flight.arrivalStation}</strong>
        <span>{time(flight.estimatedDeparture, zone)} departure</span></div>
      <div className="gate-context"><strong>Gate {flight.gate}</strong>{badge(flight.mode)}</div>
      {pnr && <div className="pnr-context"><strong>{pnr.locator}</strong><span>{pnr.passengerIds.length} travellers</span></div>}
      <details className="flight-details"><summary>Flight details</summary>
        <div><strong>Aircraft {flight.aircraftId}</strong><span>{state.layouts.find(l => l.id === flight.layoutId)?.capacity} seats</span>
          <span>Check-in / bags close {time(relative(flight, 30), zone)}</span>
          <span>Boarding {time(relative(flight, 30), zone)}–{time(relative(flight, 5), zone)}</span></div>
      </details>
    </> : <div><strong>No dated flights</strong><span>Add a synthetic departure with staff run controls.</span></div>}
  </section>;
}
