import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID, createHmac } from "node:crypto";
import { createPartyAuthority } from "./party-provider.js";

// This is an independent controlled wire protocol. It imports no product authority or adapter mapper.
export async function createControlledProvider(config: {
  databasePath: string;
  token: string;
  controlToken?: string;
  callbackSecret?: string;
}) {
  if (config.databasePath !== ":memory:")
    mkdirSync(dirname(config.databasePath), { recursive: true });
  const db = new DatabaseSync(config.databasePath);
  db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS changes(sequence INTEGER PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,request TEXT NOT NULL,result TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS gate_admissions(operation_id TEXT PRIMARY KEY,subject TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS effects(id INTEGER PRIMARY KEY AUTOINCREMENT,operation_id TEXT NOT NULL,external_id TEXT NOT NULL,gate TEXT NOT NULL);`);
  const meta = (key: string) =>
    (
      db.prepare("SELECT value FROM metadata WHERE key=?").get(key) as
        | { value: string }
        | undefined
    )?.value;
  const put = (key: string, value: string) =>
    db
      .prepare(
        "INSERT INTO metadata VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, value);
  if (!meta("epoch")) {
    put("epoch", randomUUID());
    put("complete", "true");
    put("behavior", "normal");
    put("delivery", "normal");
    const record = {
      externalId: "LAB102-2026-10-04-JFK-LAX",
      kind: "flightLeg",
      airline: "LAB",
      station: "JFK",
      revision: 1,
      observedAt: "2026-10-04T10:00:00.000Z",
      data: {
        operatingCarrier: "LAB",
        operatingFlightNumber: "102",
        flightNumber: "102",
        displayFlight: "LAB 102",
        originDate: "2026-10-04",
        departureLocalDate: "2026-10-04",
        departureStation: "JFK",
        arrivalStation: "LAX",
        scheduledDeparture: "2026-10-04T14:00:00.000Z",
        scheduledArrival: "2026-10-04T20:00:00.000Z",
        estimatedDeparture: "2026-10-04T14:00:00.000Z",
        estimatedArrival: "2026-10-04T20:00:00.000Z",
        gate: "A12",
        layoutId: "demo-narrowbody-120",
        aircraftId: "N-LAB102",
      },
    };
    db.prepare("INSERT INTO records VALUES(?,?)").run(
      record.externalId,
      JSON.stringify(record),
    );
  }
  const cursor = () =>
    Number(
      (
        db
          .prepare("SELECT COALESCE(MAX(sequence),0) AS n FROM changes")
          .get() as { n: number }
      ).n,
    );
  const record = (id: string) => {
    const row = db.prepare("SELECT value FROM records WHERE id=?").get(id) as
      | { value: string }
      | undefined;
    return row ? JSON.parse(row.value) : undefined;
  };
  // Admission interpretation is separate from the immutable controlled wire request.
  const gateSubject = (r: any) => {
    if (r?.kind !== "flightLeg" || r.deleted) return undefined;
    const values = [r.externalId, r.airline, r.station, r.data?.operatingCarrier,
      r.data?.operatingFlightNumber, r.data?.originDate, r.data?.departureStation];
    if (values.some(value => typeof value !== "string" || !value.length)) return undefined;
    return JSON.stringify(values);
  };
  const update = (r: any) => {
    db.prepare(
      "INSERT INTO records VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
    ).run(r.externalId, JSON.stringify(r));
    db.prepare("INSERT INTO changes VALUES(?,?)").run(
      cursor() + 1,
      JSON.stringify(r),
    );
  };
  const json = (res: any, status: number, value: any) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(value));
  };
  const parties = createPartyAuthority(db, { record, update, records: () => (db.prepare("SELECT value FROM records ORDER BY id").all() as { value: string }[]).map((row) => JSON.parse(row.value)) });
  const heldChanges: { res: any; payload: any }[] = [];
  let holdChanges = false;
  const heldOperationLookups: { res: any; payload: any }[] = [];
  let holdOperationLookup = false;
  let holdCallbacks = false;
  const heldCallbacks: { url: string; body: string }[] = [];
  const callbackResults: { eventId: string; status: number }[] = [];
  const sendCallback = async (notice: { url: string; body: string }) => {
    if (!config.callbackSecret) throw new Error("Callbacks are not configured.");
    const signature = "sha256=" + createHmac("sha256", config.callbackSecret).update(notice.body).digest("hex");
    const response = await fetch(notice.url, { method: "POST", headers: { "Content-Type": "application/json", "X-Source-Signature": signature }, body: notice.body, redirect: "error", signal: AbortSignal.timeout(3000) });
    callbackResults.push({ eventId: JSON.parse(notice.body).eventId, status: response.status });
    if (callbackResults.length > 100) callbackResults.shift();
    await response.body?.cancel();
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, "http://provider");
      const control =
        url.pathname.startsWith("/control") || url.pathname === "/inspection";
      if (
        req.headers.authorization !==
          `Bearer ${control ? config.controlToken : config.token}` ||
        (control && !config.controlToken)
      ) {
        json(res, 401, { error: "authentication-required" });
        return;
      }
      let b: any = {};
      if (req.method === "POST") {
        let text = "";
        for await (const chunk of req) {
          text += chunk;
          if (text.length > 128000) {
            json(res, 413, { error: "limit" });
            return;
          }
        }
        b = JSON.parse(text || "{}");
      }
      if (parties.handle(req, res, url.pathname, b)) return;
      if (url.pathname === "/health") {
        json(res, 200, { ok: true, protocol: "controlled-http-v1" });
        return;
      }
      if (url.pathname === "/snapshot") {
        json(res, 200, {
          epoch: meta("epoch"),
          cursor: cursor(),
          complete: meta("complete") === "true",
          records: (
            db.prepare("SELECT value FROM records").all() as { value: string }[]
          )
            .map((r) => JSON.parse(r.value))
            .filter((r) => !r.deleted),
        });
        return;
      }
      if (url.pathname === "/changes") {
        const after = Number(url.searchParams.get("after") ?? 0);
        let changes = (
          db
            .prepare(
              "SELECT sequence,value FROM changes WHERE sequence>? ORDER BY sequence",
            )
            .all(after) as { sequence: number; value: string }[]
        ).map((r) => ({ sequence: r.sequence, record: JSON.parse(r.value) }));
        const delivery = meta("delivery");
        if (delivery === "duplicate") changes = changes.flatMap((c) => [c, c]);
        if (delivery === "reorder") changes.reverse();
        if (delivery === "gap") changes = changes.slice(1);
        const payload = { epoch: meta("epoch"), cursor: cursor(), changes };
        if (holdChanges) {
          heldChanges.push({ res, payload });
          return;
        }
        json(res, 200, payload);
        return;
      }
      if (url.pathname.startsWith("/operations/")) {
        const id = url.pathname.slice(12);
        const row = db
          .prepare("SELECT result FROM operations WHERE id=?")
          .get(id) as { result: string } | undefined;
        const payload = row ? JSON.parse(row.result) : { operationId: id, status: "not-found" };
        if (holdOperationLookup) heldOperationLookups.push({ res, payload });
        else json(res, 200, payload);
        return;
      }
      if (url.pathname === "/commands" && req.method === "POST") {
        const old = db
          .prepare("SELECT request,result FROM operations WHERE id=?")
          .get(b.operationId) as
          | { request: string; result: string }
          | undefined;
        if (old) {
          json(
            res,
            200,
            old.request === JSON.stringify(b)
              ? JSON.parse(old.result)
              : {
                  operationId: b.operationId,
                  status: "rejected",
                  code: "OPERATION_ID_REUSED",
                },
          );
          return;
        }
        if (
          typeof b.operationId !== "string" ||
          b.command !== "setGate" ||
          typeof b.externalId !== "string" ||
          typeof b.payload?.gate !== "string"
        ) {
          json(res, 400, { error: "invalid-contract" });
          return;
        }
        const r = record(b.externalId);
        const behavior = meta("behavior");
        let result: any;
        db.exec("BEGIN IMMEDIATE");
        try {
          if (
            !r ||
            r.deleted ||
            r.revision !== b.expectedRevision ||
            behavior === "reject"
          )
            result = {
              operationId: b.operationId,
              status: "rejected",
              code:
                behavior === "reject"
                  ? "PROVIDER_REJECTED"
                  : "REVISION_CONFLICT",
            };
          else if (behavior === "pending")
            result = { operationId: b.operationId, status: "accepted" };
          else {
            r.data.gate = b.payload.gate;
            r.revision++;
            r.observedAt = new Date().toISOString();
            update(r);
            db.prepare(
              "INSERT INTO effects(operation_id,external_id,gate) VALUES(?,?,?)",
            ).run(b.operationId, r.externalId, r.data.gate);
            result = {
              operationId: b.operationId,
              status: "confirmed",
              record: r,
            };
          }
          db.prepare("INSERT INTO operations VALUES(?,?,?)").run(
            b.operationId,
            JSON.stringify(b),
            JSON.stringify(result),
          );
          if (result.status === "accepted") {
            const subject = gateSubject(r);
            if (subject) db.prepare("INSERT INTO gate_admissions VALUES(?,?)").run(b.operationId, subject);
          }
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        if (behavior === "hold-reply") return;
        if (behavior === "lose-reply") {
          put("behavior", "normal");
          res.destroy();
          return;
        }
        json(res, 200, result);
        return;
      }
      if (url.pathname === "/inspection") {
        json(res, 200, {
          ...parties.inspection(),
          heldChanges: heldChanges.length,
          heldOperationLookups: heldOperationLookups.length,
          heldCallbacks: heldCallbacks.length,
          callbackResults,
          records: (
            db.prepare("SELECT value FROM records").all() as { value: string }[]
          ).map((r) => JSON.parse(r.value)),
          effects: db
            .prepare(
              "SELECT operation_id AS operationId,external_id AS externalId,gate FROM effects",
            )
            .all(),
          operations: (
            db.prepare("SELECT result FROM operations").all() as {
              result: string;
            }[]
          ).map((r) => JSON.parse(r.result)),
        });
        return;
      }
      if (url.pathname === "/control" && req.method === "POST") {
        parties.control(b);
        if (typeof b.holdCallbacks === "boolean") holdCallbacks = b.holdCallbacks;
        if (b.sendCallback && config.callbackSecret) {
          const target = new URL(b.sendCallback.url);
          if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) throw new Error("Invalid controlled callback target.");
          const notice = { url: target.toString(), body: JSON.stringify({ eventId: b.sendCallback.eventId ?? randomUUID(), occurredAt: b.sendCallback.occurredAt ?? new Date().toISOString(), event: "source.changed" }) };
          if (holdCallbacks) heldCallbacks.push(notice);
          else await sendCallback(notice);
        }
        if (b.releaseCallbacks) {
          holdCallbacks = false;
          for (const notice of heldCallbacks.splice(0)) await sendCallback(notice);
        }
        if (b.fixture === "passenger-relationships") {
          // Independent synthetic conformance facts. These are not DCS transaction contracts.
          const flight = "LAB102-2026-10-04-JFK-LAX";
          const facts = [
            { externalId: "marketed-ZZ900", kind: "codeshare", data: { operatingLegId: flight, marketingCarrier: "ZZ", marketingFlightNumber: "900" } },
            { externalId: "reservation-1", kind: "reservation", data: { reservationSystem: "controlled-reservations", locator: "SYN001", passengerIds: ["passenger-1"], itinerarySegmentIds: ["segment-1"] } },
            { externalId: "segment-1", kind: "itinerarySegment", data: { reservationId: "reservation-1", operatingLegId: flight, marketedFlightId: "marketed-ZZ900", passengerId: "passenger-1" } },
            { externalId: "entitlement-1", kind: "entitlement", data: { passengerId: "passenger-1", itinerarySegmentId: "segment-1", type: "ticketless", status: "valid" } },
            { externalId: "passenger-leg-1", kind: "passengerLeg", data: { passengerId: "passenger-1", operatingLegId: flight, reservationId: "reservation-1", itinerarySegmentId: "segment-1", entitlementId: "entitlement-1" } },
            { externalId: "acceptance-1", kind: "acceptance", data: { passengerLegId: "passenger-leg-1", status: "not-accepted" } },
            { externalId: "seat-1", kind: "seat", data: { operatingLegId: flight, passengerLegId: "passenger-leg-1", label: "20A", status: "assigned" } },
            { externalId: "document-1", kind: "document", data: { passengerLegId: "passenger-leg-1", documentType: "boarding", status: "issued" } },
            { externalId: "output-1", kind: "output", data: { documentId: "document-1", status: "submitted" } },
            { externalId: "bag-1", kind: "bag", data: { passengerLegId: "passenger-leg-1", tag: "SYN-BAG-1", acceptanceStatus: "accepted" } },
            { externalId: "loading-1", kind: "loading", data: { bagId: "bag-1", operatingLegId: flight, status: "not-loaded" } },
            { externalId: "boarding-1", kind: "boarding", data: { passengerLegId: "passenger-leg-1", status: "not-boarded" } },
            { externalId: "closeout-1", kind: "closeout", data: { operatingLegId: flight, status: "open" } },
          ];
          for (const fact of facts) update({ ...fact, airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z" });
        }
        if (typeof b.holdOperationLookup === "boolean") holdOperationLookup = b.holdOperationLookup;
        if (b.releaseOperationLookups) {
          holdOperationLookup = false;
          for (const held of heldOperationLookups.splice(0)) json(held.res, 200, held.payload);
        }
        if (typeof b.holdChanges === "boolean") holdChanges = b.holdChanges;
        if (b.releaseChanges) {
          holdChanges = false;
          for (const held of heldChanges.splice(0))
            json(held.res, 200, held.payload);
        }
        if (
          ["normal", "reject", "pending", "lose-reply", "hold-reply"].includes(
            b.behavior,
          )
        )
          put("behavior", b.behavior);
        if (["normal", "duplicate", "reorder", "gap"].includes(b.delivery))
          put("delivery", b.delivery);
        if (typeof b.complete === "boolean")
          put("complete", String(b.complete));
        if (b.record) update(b.record);
        if (typeof b.omitRecordFromSnapshot === "string") db.prepare("DELETE FROM records WHERE id=?").run(b.omitRecordFromSnapshot);
        if (typeof b.forgetOperationId === "string")
          db.prepare("DELETE FROM operations WHERE id=?").run(
            b.forgetOperationId,
          );
        if (b.reset) {
          put("epoch", randomUUID());
          db.exec("DELETE FROM changes");
        }
        if (b.resolveOperationId) {
          db.exec("BEGIN IMMEDIATE");
          try {
            const row = db.prepare("SELECT request,result FROM operations WHERE id=?")
              .get(b.resolveOperationId) as { request: string; result: string } | undefined;
            // A repeated completion observes the retained outcome without another effect.
            if (row && JSON.parse(row.result).status === "accepted") {
              const request = JSON.parse(row.request);
              const admission = db.prepare("SELECT subject FROM gate_admissions WHERE operation_id=?")
                .get(b.resolveOperationId) as { subject: string } | undefined;
              const r = record(request.externalId);
              let result;
              if (!admission) {
                // Older pending rows cannot infer their admitted subject from today's record.
                result = { operationId: request.operationId, status: "unknown" };
              } else if (!r || r.deleted || r.revision !== request.expectedRevision || gateSubject(r) !== admission.subject) {
                result = { operationId: request.operationId, status: "rejected", code: "REVISION_CONFLICT" };
              } else {
                r.data.gate = request.payload.gate;
                r.revision++;
                update(r);
                db.prepare("INSERT INTO effects(operation_id,external_id,gate) VALUES(?,?,?)")
                  .run(request.operationId, r.externalId, r.data.gate);
                result = { operationId: request.operationId, status: "confirmed", record: r };
              }
              db.prepare("UPDATE operations SET result=? WHERE id=?")
                .run(JSON.stringify(result), request.operationId);
            }
            db.exec("COMMIT");
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        }
        json(res, 200, { ok: true });
        return;
      }
      json(res, 404, { error: "not-found" });
    } catch {
      if (!res.headersSent)
        json(res, 500, { error: "controlled-provider-failed" });
      else res.end();
    }
  });
  return {
    server,
    close: async () => {
      if (server.listening)
        await new Promise<void>((resolve, reject) =>
          server.close((e) => (e ? reject(e) : resolve())),
        );
      db.close();
    },
  };
}
