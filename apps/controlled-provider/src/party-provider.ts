import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

interface Authority { record(id: string): any; records(): any[]; update(record: any): void }
/** Independent synthetic authority; deliberately imports no application schemas or rules. */
export function createPartyAuthority(db: DatabaseSync, authority: Authority) {
  db.exec("CREATE TABLE IF NOT EXISTS party_requests(id TEXT PRIMARY KEY,request TEXT NOT NULL,result TEXT NOT NULL); CREATE TABLE IF NOT EXISTS party_effects(id INTEGER PRIMARY KEY AUTOINCREMENT,operation_id TEXT NOT NULL,item_id TEXT NOT NULL,external_id TEXT NOT NULL,operating_leg_id TEXT NOT NULL,action TEXT NOT NULL,UNIQUE(operation_id,item_id));");
  let behavior: Record<string, string> = {};
  let loseReply = false, omitReplyItems: string[] = [], holdLookup = false;
  const lookups: { res: any; result: any }[] = [];
  const json = (res: any, status: number, value: unknown) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); };
  const canonical = (value: any): string => JSON.stringify(value && typeof value === "object" ? Array.isArray(value) ? value.map((item) => JSON.parse(canonical(item))) : Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, JSON.parse(canonical(value[key]))])) : value);
  const requestHash = (request: any) => createHash("sha256").update(canonical({ action: request.action, items: request.items })).digest("hex");
  const effectFact = (item: any, kind: string, status: string) => authority.records().find((record) => !record.deleted && record.kind === kind && record.airline === item.airline && record.station === item.station && record.data.passengerLegId === item.externalId && record.data.status === status);
  const completedCode = (request: any, item: any) => {
    const checkIn = request.action === "checkIn";
    return effectFact(item, checkIn ? "acceptance" : "boarding", checkIn ? "accepted" : "boarded") ? checkIn ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED" : undefined;
  };
  const effect = (request: any, item: any) => {
    const old = db.prepare("SELECT 1 FROM party_effects WHERE operation_id=? AND item_id=?").get(request.operationId, item.itemId);
    if (old) return;
    const passenger = authority.record(item.externalId);
    const now = new Date().toISOString();
    passenger.revision++; passenger.observedAt = now; authority.update(passenger);
    const id = (request.action === "checkIn" ? "acceptance-" : "boarding-") + item.externalId;
    const former = authority.record(id);
    authority.update({ externalId: id, kind: request.action === "checkIn" ? "acceptance" : "boarding", airline: item.airline, station: item.station, revision: (former?.revision ?? 0) + 1, observedAt: now, data: { passengerLegId: item.externalId, status: request.action === "checkIn" ? "accepted" : "boarded", ...(request.action === "checkIn" ? { acceptedAt: now } : { boardedAt: now }) } });
    db.prepare("INSERT INTO party_effects(operation_id,item_id,external_id,operating_leg_id,action) VALUES(?,?,?,?,?)").run(request.operationId, item.itemId, item.externalId, item.operatingLegId, request.action);
  };
  const resultItem = (request: any, item: any, mode: string) => {
    const passenger = authority.record(item.externalId), flight = authority.record(item.operatingLegId);
    const acceptance = effectFact(item, "acceptance", "accepted");
    const entitlement = passenger?.data.entitlementId ? authority.record(passenger.data.entitlementId) : undefined;
    const segment = entitlement?.data.itinerarySegmentId ? authority.record(entitlement.data.itinerarySegmentId) : undefined;
    const traveller = passenger?.data.passengerId ? authority.record(passenger.data.passengerId) : undefined;
    const live = (record: any, kind: string) => !!record && !record.deleted && record.kind === kind && record.airline === item.airline && record.station === item.station;
    const target = { itemId: item.itemId, externalId: item.externalId, operatingLegId: item.operatingLegId, airline: item.airline, station: item.station };
    const reject = () => ({ ...target, status: "rejected", code: "PROVIDER_PRECONDITION_FAILED" });
    if (!live(passenger, "passengerLeg") || passenger.data.operatingLegId !== item.operatingLegId || passenger.revision !== item.expectedRevision || !live(flight, "flightLeg") || !live(traveller, "passenger") || !live(entitlement, "entitlement") || !live(segment, "itinerarySegment")) return reject();
    const datedFlight = ["operatingCarrier", "operatingFlightNumber", "originDate", "departureStation"].every((field) => typeof flight.data[field] === "string" && flight.data[field].length > 0);
    const sameJourney = entitlement.data.status === "valid" && entitlement.data.passengerId === passenger.data.passengerId && segment.data.operatingLegId === item.operatingLegId
      && (passenger.data.itinerarySegmentId === undefined || passenger.data.itinerarySegmentId === entitlement.data.itinerarySegmentId)
      && (segment.data.passengerId === undefined || segment.data.passengerId === passenger.data.passengerId)
      && (passenger.data.reservationId === undefined || passenger.data.reservationId === segment.data.reservationId);
    const accepted = request.action !== "board" || live(acceptance, "acceptance") && acceptance.data.passengerLegId === item.externalId && acceptance.data.status === "accepted";
    if (!datedFlight || !sameJourney || !accepted) return reject();
    const completed = completedCode(request, item);
    if (completed) return { ...target, status: "rejected", code: completed };
    if (mode === "reject") return { ...target, status: "rejected", code: "CONTROLLED_DOCUMENT_REVIEW" };
    if (mode === "pending") return { ...target, status: "accepted" };
    effect(request, item);
    return { ...target, status: "confirmed", revision: authority.record(item.externalId).revision };
  };
  return {
    handle(req: any, res: any, path: string, body: any) {
      if (path.startsWith("/party-operations/") && req.method === "GET") {
        const id = decodeURIComponent(path.slice("/party-operations/".length));
        const row = db.prepare("SELECT result FROM party_requests WHERE id=?").get(id) as { result: string } | undefined;
        const result = row ? JSON.parse(row.result) : { operationId: id, status: "not-found" };
        if (holdLookup) lookups.push({ res, result }); else json(res, 200, result);
        return true;
      }
      if (path !== "/party-commands" || req.method !== "POST") return false;
      if (typeof body.operationId !== "string" || !["checkIn", "board"].includes(body.action) || !Array.isArray(body.items) || !body.items.length || body.items.length > 100 || typeof body.requestHash !== "string" || requestHash(body) !== body.requestHash || new Set(body.items.map((item: any) => item.itemId)).size !== body.items.length || body.items.some((item: any) => !item.itemId || !item.externalId || !item.operatingLegId || !item.airline || !item.station || !Number.isInteger(item.expectedRevision) || item.expectedRevision < 1)) {
        json(res, 400, { error: "invalid-party-contract" }); return true;
      }
      const old = db.prepare("SELECT request,result FROM party_requests WHERE id=?").get(body.operationId) as { request: string; result: string } | undefined;
      if (old) { json(res, old.request === canonical(body) ? 200 : 409, old.request === canonical(body) ? JSON.parse(old.result) : { error: "party-key-reused" }); return true; }
      let result: any;
      db.exec("BEGIN IMMEDIATE");
      try {
        result = { operationId: body.operationId, requestHash: body.requestHash, status: "known", items: body.items.map((item: any) => resultItem(body, item, behavior[item.itemId] ?? "confirm")) };
        db.prepare("INSERT INTO party_requests VALUES(?,?,?)").run(body.operationId, canonical(body), JSON.stringify(result));
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      if (loseReply) { loseReply = false; res.destroy(); return true; }
      json(res, 200, { ...result, items: result.items.filter((item: any) => !omitReplyItems.includes(item.itemId)) }); return true;
    },
    control(body: any) {
      if (body.fixture === "party-passengers") {
        const flight = "LAB102-2026-10-04-JFK-LAX", now = "2026-10-04T10:00:00.000Z";
        const put = (externalId: string, kind: string, data: any, attributes?: any) => authority.update({ externalId, kind, airline: "LAB", station: "JFK", revision: 1, observedAt: now, data, ...(attributes ? { attributes } : {}) });
        put("party-reservation", "reservation", { reservationSystem: "controlled-reservations", locator: "SYN-PARTY" });
        for (let n = 1; n <= 3; n++) {
          const passenger = "party-passenger-" + n, leg = "party-leg-" + n, segment = "party-segment-" + n, entitlement = "party-entitlement-" + n;
          put(passenger, "passenger", {});
          put("party-membership-" + n, "reservationMembership", { passengerId: passenger, reservationId: "party-reservation", status: "active" });
          put(segment, "itinerarySegment", { reservationId: "party-reservation", operatingLegId: flight, passengerId: passenger });
          put(entitlement, "entitlement", { passengerId: passenger, itinerarySegmentId: segment, type: "ticketless", status: "valid" });
          put(leg, "passengerLeg", { passengerId: passenger, operatingLegId: flight, reservationId: "party-reservation", itinerarySegmentId: segment, entitlementId: entitlement }, n === 1 ? { handlingContract: "SYN-HANDLER-A" } : n === 2 ? { agreementCode: "SYN-HANDLER-B" } : undefined);
          put("acceptance-" + leg, "acceptance", { passengerLegId: leg, status: "not-accepted" });
          put("boarding-" + leg, "boarding", { passengerLegId: leg, status: "not-boarded" });
        }
      }
      if (body.partyBehavior && typeof body.partyBehavior === "object") behavior = body.partyBehavior;
      if (typeof body.partyLoseReply === "boolean") loseReply = body.partyLoseReply;
      if (Array.isArray(body.partyOmitReplyItems)) omitReplyItems = body.partyOmitReplyItems;
      if (typeof body.holdPartyLookup === "boolean") holdLookup = body.holdPartyLookup;
      if (body.releasePartyLookups) { holdLookup = false; for (const held of lookups.splice(0)) json(held.res, 200, held.result); }
      if (body.resolvePartyOperation) {
        const row = db.prepare("SELECT request,result FROM party_requests WHERE id=?").get(body.resolvePartyOperation.operationId) as { request: string; result: string } | undefined;
        if (row) {
          const request = JSON.parse(row.request), result = JSON.parse(row.result);
          db.exec("BEGIN IMMEDIATE");
          try {
            for (const selected of body.resolvePartyOperation.itemIds ?? request.items.map((item: any) => item.itemId)) {
              const item = request.items.find((item: any) => item.itemId === selected), stored = result.items.find((item: any) => item.itemId === selected);
              if (!item || stored.status !== "accepted") continue;
              const completed = completedCode(request, item);
              if (completed) { stored.status = "rejected"; stored.code = completed; continue; }
              effect(request, item); stored.status = "confirmed"; stored.revision = authority.record(item.externalId).revision;
            }
            db.prepare("UPDATE party_requests SET result=? WHERE id=?").run(JSON.stringify(result), request.operationId); db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
        }
      }
    },
    inspection() {
      return { heldPartyLookups: lookups.length, partyEffects: db.prepare("SELECT operation_id AS operationId,item_id AS itemId,external_id AS externalId,operating_leg_id AS operatingLegId,action FROM party_effects ORDER BY id").all(), partyOperations: (db.prepare("SELECT request,result FROM party_requests").all() as { request: string; result: string }[]).map((row) => ({ request: JSON.parse(row.request), result: JSON.parse(row.result) })) };
    },
  };
}
