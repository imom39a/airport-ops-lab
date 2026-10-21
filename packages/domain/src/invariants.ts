import { nativeOperatingCarrier, type OperationalState } from "@airline/contracts";
import { STATION_FIXTURE_ID, STATION_FLIGHT_LIMIT } from "./station-scenario.ts";
/** Package-private, closed data inspection. It cannot provide or skip validation rules. */
export interface GraphInspection { inspect(state: OperationalState): boolean }
export function assertInvariants(s: OperationalState): void { validateInvariants(s); }
export function validateInvariants(s: OperationalState, inspection?: GraphInspection): void {
  const lookup = inspection?.inspect(s) ? indexedLookups(s) : undefined;
  if (!Number.isSafeInteger(s.seed) || s.seed < 0)
    throw new Error("Invalid fixture seed");
  for (const collection of [
    "layouts",
    "flights",
    "reservations",
    "passengers",
    "segments",
    "coupons",
    "passengerLegs",
    "boardingDocuments",
    "bags",
    "devices",
    "seats",
    "printJobs",
    "readiness",
    "workstations",
    "audit",
  ] as const) {
    const ids = new Set<string>();
    for (const entity of s[collection]) {
      if (ids.has(entity.id))
        throw new Error(`Duplicate ${collection} identity`);
      ids.add(entity.id);
    }
  }
  const stations = new Set<string>();
  for (const station of s.stations) {
    if (stations.has(station.code)) throw new Error("Duplicate station identity");
    stations.add(station.code);
  }
  assertDisplayIdentities(s);
  const layouts = new Map(s.layouts.map((x) => [x.id, x]));
  const flights = new Map(s.flights.map((x) => [x.id, x]));
  const reservations = new Map(s.reservations.map((x) => [x.id, x]));
  const passengers = new Map(s.passengers.map((x) => [x.id, x]));
  const segments = new Map(s.segments.map((x) => [x.id, x]));
  const coupons = new Map(s.coupons.map((x) => [x.id, x]));
  const legs = new Map(s.passengerLegs.map((x) => [x.id, x]));
  const documents = new Map(s.boardingDocuments.map((x) => [x.id, x]));
  const bags = new Map(s.bags.map((x) => [x.id, x]));
  const devices = new Map(s.devices.map((x) => [x.id, x]));
  const workstations = new Map(s.workstations.map((x) => [x.id, x]));
  for (const layout of s.layouts) {
    const labels = new Set<string>();
    const coordinates = new Set<string>();
    for (const seat of layout.seats) {
      const coordinate = JSON.stringify([seat.row, seat.column]);
      if (labels.has(seat.label) || coordinates.has(coordinate))
        throw new Error("Duplicate layout seat identity");
      labels.add(seat.label);
      coordinates.add(coordinate);
    }
    if (layout.capacity !== layout.seats.length)
      throw new Error("Layout capacity differs from seat inventory");
  }
  const inventory = new Set<string>();
  for (const seat of s.seats) {
    const flight = flights.get(seat.flightLegId);
    const layoutSeat = flight &&
      (lookup ? lookup.layoutSeat(layouts.get(flight.layoutId), seat) : layouts.get(flight.layoutId)?.seats.find((x) => x.label === seat.label));
    if (!layoutSeat || layoutSeat.cabin !== seat.cabin)
      throw new Error("Seat layout identity mismatch");
    const key = JSON.stringify([seat.flightLegId, seat.label]);
    if (inventory.has(key)) throw new Error("Duplicate flight seat identity");
    inventory.add(key);
  }
  if (s.flights.length > (s.versions.residentPolicy === "ltm-operations-v1" ? 48 : s.versions.fixtureId === STATION_FIXTURE_ID ? STATION_FLIGHT_LIMIT : 3)) throw new Error("Flight limit exceeded");
  for (const f of s.flights) {
    if (!/^[A-Z0-9]{2,3}$/.test(nativeOperatingCarrier(f))) throw new Error("Flight carrier identity invalid");
    const layout = layouts.get(f.layoutId);
    if (
      !layout ||
      (lookup ? lookup.manifestCount(f) : s.passengerLegs.filter((p) => p.flightLegId === f.id).length) >
        Math.min(200, layout.capacity)
    )
      throw new Error("Manifest exceeds layout capacity");
    if (
      !stations.has(f.departureStation) ||
      !stations.has(f.arrivalStation) ||
      f.departureStation === f.arrivalStation
    )
      throw new Error("Flight station identity mismatch");
    if (
      (lookup ? lookup.inventoryCount(f) : s.seats.filter((x) => x.flightLegId === f.id).length) !==
      layout.seats.length
    )
      throw new Error("Flight seat inventory incomplete");
  }
  for (const reservation of s.reservations) {
    const members = new Set<string>();
    for (const passengerId of reservation.passengerIds) {
      if (
        members.has(passengerId) ||
        passengers.get(passengerId)?.reservationId !== reservation.id
      )
        throw new Error("Reservation passenger identity mismatch");
      members.add(passengerId);
    }
  }
  for (const p of s.passengers) {
    const reservation = reservations.get(p.reservationId);
    if (!reservation?.passengerIds.includes(p.id))
      throw new Error("Reservation passenger identity mismatch");
  }
  for (const segment of s.segments) {
    const passenger = passengers.get(segment.passengerId);
    if (
      !passenger ||
      passenger.reservationId !== segment.reservationId ||
      !reservations.has(segment.reservationId) ||
      !flights.has(segment.flightLegId)
    )
      throw new Error("Segment journey identity mismatch");
  }
  for (const coupon of s.coupons)
    if (!segments.has(coupon.segmentId))
      throw new Error("Coupon segment identity mismatch");
  const participation = new Set<string>();
  for (const leg of s.passengerLegs) {
    const segment = segments.get(leg.segmentId);
    if (
      !segment ||
      !passengers.has(leg.passengerId) ||
      segment.passengerId !== leg.passengerId ||
      segment.flightLegId !== leg.flightLegId ||
      !flights.has(leg.flightLegId)
    )
      throw new Error("Passenger segment identity mismatch");
    const key = JSON.stringify([leg.passengerId, leg.flightLegId]);
    if (participation.has(key))
      throw new Error("Duplicate passenger flight participation");
    participation.add(key);
    if (leg.boardingDocumentId !== null) {
      const document = documents.get(leg.boardingDocumentId);
      if (!document || document.passengerLegId !== leg.id)
        throw new Error("Passenger boarding document identity mismatch");
    }
    if (leg.accepted) {
      const document = documents.get(leg.boardingDocumentId!);
      if (
        !document ||
        document.passengerLegId !== leg.id ||
        document.seat !== leg.seat ||
        !document.token.startsWith(`SIM:${s.runId}:`)
      )
        throw new Error("Accepted passenger document mismatch");
    }
  }
  for (const document of s.boardingDocuments) {
    if (!legs.has(document.passengerLegId))
      throw new Error("Boarding document passenger identity mismatch");
    if (document.token !== `SIM:${s.runId}:${document.id}:${document.revision}`)
      throw new Error("Boarding document token identity mismatch");
  }
  const occupied = new Set<string>();
  for (const p of s.passengerLegs) {
    if (p.boarded && (!p.accepted || !p.seat))
      throw new Error("Boarded traveller must retain acceptance and seat");
    if (p.seat) {
      const key = `${p.flightLegId}:${p.seat}`;
      if (occupied.has(key)) throw new Error("Double seat occupancy");
      occupied.add(key);
      if (
        !(lookup ? lookup.assignedSeatExists(p) : s.seats.some(
          (x) =>
            x.flightLegId === p.flightLegId &&
            x.label === p.seat &&
            x.passengerLegId === p.id,
        ))
      )
        throw new Error("Seat assignment mismatch");
    }
    const coupon = coupons.get(p.couponId);
    if (!coupon || coupon.segmentId !== p.segmentId)
      throw new Error("Passenger coupon identity mismatch");
  }
  for (const seat of s.seats)
    if (
      seat.passengerLegId &&
      !(lookup ? lookup.occupiedLegExists(seat) : s.passengerLegs.some(
        (p) =>
          p.id === seat.passengerLegId &&
          p.seat === seat.label &&
          p.flightLegId === seat.flightLegId,
      ))
    )
      throw new Error("Seat occupant mismatch");
  for (const b of s.bags) {
    const passengerLeg = legs.get(b.passengerLegId);
    if (!passengerLeg || (b.accepted && !passengerLeg.accepted))
      throw new Error("Bag passenger acceptance identity mismatch");
    if (b.loaded && (!b.accepted || !passengerLeg.boarded))
      throw new Error("Bag loading requires boarded passenger");
  }
  for (const workstation of s.workstations) {
    if (!stations.has(workstation.station))
      throw new Error("Workstation station identity mismatch");
    const assigned = new Set<string>();
    for (const deviceId of workstation.deviceIds) {
      const device = devices.get(deviceId);
      if (
        !device ||
        assigned.has(deviceId) ||
        (device.workstationId && device.workstationId !== workstation.id)
      )
        throw new Error("Workstation device identity mismatch");
      assigned.add(deviceId);
    }
  }
  for (const device of s.devices) {
    if (device.flightLegId && !flights.has(device.flightLegId))
      throw new Error("Device flight identity mismatch");
    if (
      device.workstationId &&
      !workstations.get(device.workstationId)?.deviceIds.includes(device.id)
    )
      throw new Error("Device workstation identity mismatch");
  }
  for (const job of s.printJobs) {
    const document = job.documentKind === "pass"
      ? documents.get(job.documentId)
      : bags.get(job.documentId);
    const device = devices.get(job.deviceId);
    const workstation = workstations.get(job.workstationId);
    // Pending and completed output can refer to an older document revision.
    if (
      !document ||
      job.documentRevision > document.revision ||
      !device ||
      device.type !== (job.documentKind === "pass"
        ? "passPrinter" : "bagTagPrinter") ||
      !workstation?.deviceIds.includes(job.deviceId) ||
      (device.workstationId && device.workstationId !== workstation.id)
    )
      throw new Error("Print job output identity mismatch");
  }
  const readinessContexts = new Set<string>();
  for (const readiness of s.readiness) {
    const workstation = workstations.get(readiness.workstationId);
    const reader = devices.get(readiness.readerId);
    const key = JSON.stringify([readiness.flightLegId, readiness.workstationId]);
    // Old gate, aircraft, and reader acknowledgements remain as stale context.
    if (
      !flights.has(readiness.flightLegId) ||
      !workstation ||
      workstation.mode !== "gate" ||
      !reader ||
      reader.type !== "reader" ||
      !workstation.deviceIds.includes(reader.id) ||
      reader.workstationId !== workstation.id ||
      readinessContexts.has(key)
    )
      throw new Error("Readiness context identity mismatch");
    readinessContexts.add(key);
  }
}

export function assertDisplayIdentities(
  records: Pick<OperationalState, "bags" | "reservations" | "coupons" | "segments">,
) {
  const plates = new Set<string>();
  for (const bag of records.bags) {
    if (plates.has(bag.licensePlate)) throw new Error("Duplicate bag license plate");
    plates.add(bag.licensePlate);
  }
  const locators = new Set<string>();
  for (const reservation of records.reservations) {
    const locator = reservation.locator.toUpperCase();
    if (locators.has(locator)) throw new Error("Duplicate reservation locator");
    locators.add(locator);
  }
  const passengersBySegment = new Map(records.segments.map(s => [s.id, s.passengerId]));
  const ticketOwners = new Map<string, string>();
  for (const coupon of records.coupons) {
    const passengerId = passengersBySegment.get(coupon.segmentId);
    if (!passengerId) throw new Error("Coupon segment identity mismatch");
    const owner = ticketOwners.get(coupon.displayTicketNumber);
    if (owner && owner !== passengerId)
      throw new Error("Ticket identity shared by different passengers");
    ticketOwners.set(coupon.displayTicketNumber, passengerId);
  }
}


/** All indexes are lazy and invocation-local. Original loops still own every error. */
function indexedLookups(state: OperationalState) {
  let layouts: Map<OperationalState['layouts'][number], Map<string, OperationalState['layouts'][number]['seats'][number]>> | undefined;
  let manifests: Map<string, number> | undefined;
  let inventories: Map<string, number> | undefined;
  let assigned: Map<string, Map<string, Set<string>>> | undefined;
  let occupied: Map<string, Map<string, Set<string>>> | undefined;
  function add(index: Map<string, Map<string, Set<string>>>, a: string, b: string, c: string) {
    let middle = index.get(a); if (!middle) { middle = new Map(); index.set(a, middle); }
    let values = middle.get(b); if (!values) { values = new Set(); middle.set(b, values); }
    values.add(c);
  }
  return {
    layoutSeat(layout: OperationalState['layouts'][number] | undefined, seat: OperationalState['seats'][number]) {
      if (!layout) return undefined;
      layouts ??= new Map();
      let labels = layouts.get(layout);
      if (!labels) { labels = new Map(); for (const seat of layout.seats) if (!labels.has(seat.label)) labels.set(seat.label, seat); layouts.set(layout, labels); }
      return labels.get(seat.label);
    },
    manifestCount(flight: OperationalState['flights'][number]) {
      if (!manifests) { manifests = new Map(); for (const p of state.passengerLegs) manifests.set(p.flightLegId, (manifests.get(p.flightLegId) ?? 0) + 1); }
      return manifests.get(flight.id) ?? 0;
    },
    inventoryCount(flight: OperationalState['flights'][number]) {
      if (!inventories) { inventories = new Map(); for (const seat of state.seats) inventories.set(seat.flightLegId, (inventories.get(seat.flightLegId) ?? 0) + 1); }
      return inventories.get(flight.id) ?? 0;
    },
    assignedSeatExists(p: OperationalState['passengerLegs'][number]) {
      if (!assigned) { assigned = new Map(); for (const seat of state.seats) if (seat.passengerLegId !== null) add(assigned, seat.flightLegId, seat.label, seat.passengerLegId); }
      return p.seat !== null && !!assigned.get(p.flightLegId)?.get(p.seat)?.has(p.id);
    },
    occupiedLegExists(seat: OperationalState['seats'][number]) {
      if (!occupied) { occupied = new Map(); for (const p of state.passengerLegs) if (p.seat !== null) add(occupied, p.flightLegId, p.seat, p.id); }
      return seat.passengerLegId !== null && !!occupied.get(seat.flightLegId)?.get(seat.label)?.has(seat.passengerLegId);
    },
  };
}
