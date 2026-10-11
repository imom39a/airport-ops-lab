import type { FlightPreview, OperationalState } from "@airline/contracts";
import { operationalStateSchema } from "@airline/contracts";
import { assertInvariants, encodeNativeBoardingDocument, localTimeToInstant } from "./index.js";

export interface TimetableSlot {
  flightNumber: string; departureStation: string; arrivalStation: string;
  departureLocalTime: string; durationMinutes: number; gate: string;
}
/** Twelve origin-local slots. No ambiguous/nonexistent DST times occur. */
export const LTM_TIMETABLE_V1: readonly TimetableSlot[] = Array.from({length: 12}, (_, index) => {
  const stations = ["JFK", "BOS", "ORD", "ATL"];
  return {flightNumber: String(600 + index), departureStation: stations[index % 4]!, arrivalStation: stations[(index + 1) % 4]!,
    departureLocalTime: index === 11 ? "23:30" : `${String(6 + index).padStart(2,"0")}:30`, durationMinutes: index === 11 ? 180 : 75 + (index % 3) * 30, gate: `B${10 + index}`};
});
export const localDate = (instant: string, zone: string) => new Intl.DateTimeFormat("en-CA", {timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date(instant));
export const scheduleKey = (flight: {operatingCarrier?: string; flightNumber: string; departureLocalDate?: string; originDate: string; departureStation: string}) =>
  JSON.stringify([flight.operatingCarrier, flight.flightNumber, flight.departureLocalDate ?? flight.originDate, flight.departureStation]);

function stream(seed: number, key: string, purpose: string) {
  let state = 2166136261 ^ seed;
  for (const value of `${key}:${purpose}`) state = Math.imul(state ^ value.charCodeAt(0), 16777619) >>> 0;
  return () => { state += 0x6d2b79f5; let t = state; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export interface GeneratedLeg {
  records: FlightPreview["records"] & Pick<OperationalState,"devices"|"workstations">;
  arrivals: {passengerLegId: string; dueTime: string}[];
  bagAllocations: {passengerLegId:string;licensePlate:string}[];
  baggage: {passengerLegId:string;weightKg:number;licensePlate:string;dueTime:string}[];
  choices: {booked: number; partySizes: number[]; premium: number; bags: number; unusable: number; holds: number};
}
/** Independent streams preserve timetable/disruption choices when names or bags change. */
export function generateAdultLeg(state: OperationalState, input: {slot: TimetableSlot; date: string; namespace: number; seed: number; datasetId: string}): GeneratedLeg {
  const station = state.stations.find(s => s.code === input.slot.departureStation);
  if (!station || !state.stations.some(s => s.code === input.slot.arrivalStation)) throw Error("GENERATION_SCOPE_INVALID");
  const departure = localTimeToInstant(input.date, input.slot.departureLocalTime, station.timeZone);
  const key = JSON.stringify(["LTM", input.slot.flightNumber, input.date, input.slot.departureStation]);
  const population = stream(input.seed, key, "population-v1"), arrivals = stream(input.seed, key, "arrivals-v1"), baggage = stream(input.seed, key, "baggage-v1"), disruptions = stream(input.seed, key, "disruptions-v1");
  const booked = 18 + Math.floor(population() * 79), layout = state.layouts.find(l => l.capacity === 120);
  if (!layout) throw Error("GENERATION_LAYOUT_INVALID");
  const prefix = `generated-${input.datasetId}-${input.namespace}`, flightId = `${prefix}-leg`;
  const delay = disruptions() < 0.12 ? 15 * 60000 : 0;
  const arrival = new Date(Date.parse(departure) + input.slot.durationMinutes * 60000).toISOString();
  const workstationId=`synthetic-servicing:${input.datasetId}:${input.slot.departureStation}`,printerId=`${workstationId}:bag-printer`,passPrinterId=`${workstationId}:pass-printer`;
  const records: GeneratedLeg["records"] = {flights: [{id: flightId, operatingCarrier: "LTM", flightNumber: input.slot.flightNumber, displayFlight: `LTM${input.slot.flightNumber}`,
    originDate: input.date, departureLocalDate: input.date, departureStation: input.slot.departureStation, arrivalStation: input.slot.arrivalStation,
    scheduledDeparture: departure, estimatedDeparture: new Date(Date.parse(departure) + delay).toISOString(), scheduledArrival: arrival, estimatedArrival: new Date(Date.parse(arrival) + delay).toISOString(),
    gate: input.slot.gate, layoutId: layout.id, aircraftId: `SIM-${input.namespace}`, mode: "preparation", revision: 1,
    readiness: {crewReady: true, gatePrepared: false, aircraftAcknowledged: false, readerAcknowledged: false}}], reservations: [], passengers: [], segments: [], coupons: [], passengerLegs: [], boardingDocuments: [], bags: [],
    devices:[...(state.devices.some(d=>d.id===printerId)?[]:[{id:printerId,type:"bagTagPrinter" as const,state:"online" as const,workstationId,revision:1}]),...(state.devices.some(d=>d.id===passPrinterId)?[]:[{id:passPrinterId,type:"passPrinter" as const,state:"online" as const,workstationId,revision:1}])],
    workstations:state.workstations.some(w=>w.id===workstationId)?[]:[{id:workstationId,mode:"lobby",station:input.slot.departureStation,deviceIds:[printerId,passPrinterId]}],
    seats: layout.seats.map(s => ({id: `${flightId}:seat:${s.label}`, flightLegId: flightId, label: s.label, cabin: s.cabin, passengerLegId: null, revision: 1}))};
  const available = {Premium: layout.seats.filter(s => s.cabin === "Premium"), Main: layout.seats.filter(s => s.cabin === "Main")};
  const bagAllocations:GeneratedLeg["bagAllocations"]=[],bagChoices:GeneratedLeg["baggage"]=[];
  const schedule: GeneratedLeg["arrivals"] = [], partySizes: number[] = [];
  let premium = 0, unusable = 0, holds = 0;
  for (let index = 0, party = 0; index < booked; party++) {
    const size = Math.min(booked - index, 1 + Math.floor(population() * 4)); partySizes.push(size);
    const reservationId = `${prefix}-pnr-${party}`, locator = `Z${(input.namespace * 100 + party).toString(36).toUpperCase().padStart(5,"0")}`;
    if (locator.length !== 6) throw Error("GENERATION_NAMESPACE_EXHAUSTED");
    const reservation = {id: reservationId, locator, passengerIds: [] as string[], synthetic: true as const, revision: 1}; records.reservations.push(reservation);
    const cabin = population() < 0.2 && available.Premium.length >= size ? "Premium" : "Main";
    const wave = Math.floor(arrivals() * 4), partyArrival = Date.parse(departure) - (180 - wave * 35) * 60000;
    for (let member = 0; member < size; member++, index++) {
      const passengerId = `${prefix}-pax-${index}`, segmentId = `${prefix}-segment-${index}`, couponId = `${prefix}-coupon-${index}`, legId = `${prefix}-paxleg-${index}`;
      reservation.passengerIds.push(passengerId);
      records.passengers.push({id: passengerId, reservationId, givenName: ["Avery","Morgan","Jordan","Riley","Casey","Taylor"][Math.floor(population()*6)]!, familyName: `Synthetic${party}`, type: "adult", synthetic: true, ssrs: []});
      records.segments.push({id: segmentId, reservationId, passengerId, flightLegId: flightId, bookingStatus: "confirmed"});
      const status = disruptions() < 0.08 ? "unusable" : "usable", held = disruptions() < 0.06;
      if (status === "unusable") unusable++; if (held) holds++; if (cabin === "Premium") premium++;
      records.coupons.push({id: couponId, segmentId, displayTicketNumber: String(9100000000000 + input.namespace * 1000 + index), cabin, status});
      const seat = available[cabin].shift(); if (!seat) throw Error("GENERATION_CABIN_CAPACITY");
      const accepted = false;
      const documentId = accepted ? `${prefix}-pass-${index}` : null;
      records.passengerLegs.push({id: legId, passengerId, segmentId, couponId, flightLegId: flightId, seat: seat.label, accepted, boarded: false,
        hold: held ? {code:"REVIEW_REQUIRED",kind:"synthetic",reason:"Designed synthetic eligibility review"} : null, boardingDocumentId: documentId, revision: 1});
      records.seats.find(s => s.label === seat.label)!.passengerLegId = legId;
      if (documentId) records.boardingDocuments.push({id: documentId, passengerLegId: legId, revision: 1, seat: seat.label, token: `SIM:${state.runId}:${documentId}:1`, outputState: "fixture-delivered", synthetic: true});
      bagAllocations.push({passengerLegId:legId,licensePlate:String(8000000000 + input.namespace * 1000 + index)});
      const hasBag = baggage() < 0.55, weight = 12 + Math.floor(baggage() * 12);
      if (hasBag) bagChoices.push({passengerLegId:legId,licensePlate:String(8000000000 + input.namespace * 1000 + index),weightKg:weight,dueTime:new Date(partyArrival + member * 1000 + 60000).toISOString()});
      if (!accepted) schedule.push({passengerLegId:legId,dueTime:new Date(partyArrival + member * 1000).toISOString()});
    }
  }
  return {records, arrivals:schedule, baggage:bagChoices, bagAllocations, choices:{booked,partySizes,premium,bags:bagChoices.length,unusable,holds}};
}

/** Complete admission; its result retains all existing records byte-for-byte. */
export function admitGeneratedLeg(initial: OperationalState, leg: GeneratedLeg, simulationTime: string): OperationalState {
  const state = structuredClone(initial); state.versions.residentPolicy = "ltm-operations-v1";
  for (const collection of Object.keys(leg.records) as (keyof GeneratedLeg["records"])[]) (state[collection] as unknown[]).push(...structuredClone(leg.records[collection]));
  operationalStateSchema.parse(state); assertInvariants(state);
  for (const flight of leg.records.flights) {
    const station = state.stations.find(s => s.code === flight.departureStation)!;
    if (localDate(flight.scheduledDeparture, station.timeZone) !== flight.departureLocalDate || Date.parse(flight.scheduledArrival!) <= Date.parse(flight.scheduledDeparture)) throw Error("GENERATION_DATE_INVALID");
    if (initial.flights.some(f => scheduleKey(f) === scheduleKey(flight))) throw Error("GENERATION_SCHEDULE_COLLISION");
  }
  for (const passenger of leg.records.passengerLegs) {
    const coupon = state.coupons.find(c => c.id === passenger.couponId)!;
    const seat = state.seats.find(s => s.flightLegId === passenger.flightLegId && s.label === passenger.seat);
    if (seat?.cabin !== coupon.cabin || passenger.accepted && (coupon.status !== "usable" || passenger.hold)) throw Error("GENERATION_ELIGIBILITY_INVALID");
    encodeNativeBoardingDocument(state, {id:"validation",passengerLegId:passenger.id,revision:1,seat:passenger.seat!,token:"validation",outputState:"issued",synthetic:true},simulationTime,"00000000000000000000000000000000");
  }
  return state;
}
