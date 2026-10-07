import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { time, relative, badge } from "./presentation";
import { flightWorkLimit } from "@airline/operational-client";

export function FlightHeader({ flight, pnr, state, auxiliary, clockLabel, modeLabel }: {
  flight: Flight | undefined;
  pnr: Reservation | undefined;
  state: OperationalState;
  auxiliary?: ReactNode;
  clockLabel?: string;
  modeLabel?: string;
}) {
  const context = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = context.current;
    const app = element?.closest<HTMLElement>(".app");
    if (!element || !app) return;
    const band = element.closest<HTMLElement>(".operating-context") ?? element;
    const measure = () => app.style.setProperty("--flight-context-height", `${band.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(band);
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
      {flightWorkLimit(flight) && <div className="movement-limit"><span>{flightWorkLimit(flight)}</span></div>}
      {pnr && <div className="pnr-context"><strong>{pnr.locator}</strong><span>{pnr.passengerIds.length} travellers</span></div>}
      <details className="flight-details"><summary aria-label={["Flight details", modeLabel, clockLabel].filter(Boolean).join(" · ")}><span className="flight-label-wide">Flight details</span><span className="flight-label-compact">{modeLabel === "Simulation" ? "SIM" : modeLabel ?? "Details"}</span>{clockLabel && <span className="mobile-flight-clock"> · {clockLabel}</span>}</summary>
        <div><strong>Aircraft {flight.aircraftId}</strong><span>{state.layouts.find(l => l.id === flight.layoutId)?.capacity} seats</span>
          <span>Check-in / bags close {time(relative(flight, 30), zone)}</span>
          <span>Boarding {time(relative(flight, 30), zone)}–{time(relative(flight, 5), zone)}</span>{auxiliary}</div>
      </details>
    </> : <div><strong>No dated flights</strong><span>Add a synthetic departure with staff run controls.</span></div>}
  </section>;
}
