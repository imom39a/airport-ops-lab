import { z } from "zod";

const key = z.string().min(1).max(160);
const instant = z.iso.datetime();
const nullableText = z.string().nullable();
const coverageState = z.enum(["complete", "partial", "unknown"]);
const timeZone = key.refine((zone) => { try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; } }, "Use a verified IANA time zone.");
/** Approved collection declarations. Route visibility cannot widen undeclared installation scope. */
export const stationBoardProfileSchema = z.strictObject({
  stations: z.record(key, z.strictObject({ timeZone: timeZone.optional(), departures: coverageState, arrivals: coverageState })),
  fields: z.array(z.enum(["operatingCarrier", "operatingFlightNumber", "flightNumber", "displayFlight", "originDate", "departureLocalDate", "departureStation", "arrivalStation", "scheduledDeparture", "scheduledArrival", "estimatedDeparture", "estimatedArrival", "actualDeparture", "actualArrival", "actualTakeoff", "actualLanding", "gate", "arrivalGate", "arrivalStand", "aircraftId", "layoutId", "movementStatus", "actualArrivalStation"])).max(24).optional(),
});
export type StationBoardProfile = z.infer<typeof stationBoardProfileSchema>;
export const stationBoardRequestSchema = z.strictObject({
  contractVersion: z.literal(1).default(1),
  station: key,
  direction: z.enum(["both", "departures", "arrivals"]).default("both"),
  mode: z.enum(["calendar", "upcoming"]).default("calendar"),
  date: z.iso.date().optional(),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  hours: z.union([z.literal(2), z.literal(4), z.literal(8)]).default(4),
  limit: z.number().int().min(1).max(100).default(100),
  cursor: z.string().min(1).max(2048).optional(),
}).superRefine((query, ctx) => {
  if (!!query.startTime !== !!query.endTime || query.startTime && query.endTime && query.endTime <= query.startTime)
    ctx.addIssue({ code: "custom", path: ["endTime"], message: "Choose a same-day end time after the start time." });
  if (query.mode === "upcoming" && (query.startTime || query.endTime))
    ctx.addIssue({ code: "custom", path: ["mode"], message: "Rolling windows do not use a calendar range." });
});
export type StationBoardRequest = z.infer<typeof stationBoardRequestSchema>;

export const stationReadContextRequestSchema = z.strictObject({
  contractVersion: z.literal(1).default(1), station: key, contextId: key,
});
export const stationReadContextSchema = z.strictObject({
  contractVersion: z.literal(1), workspaceId: key, station: key,
  contextId: key, generation: z.number().int().nonnegative(), runId: key.optional(),
});
export type StationReadContext = z.infer<typeof stationReadContextSchema>;

export const stationFlightReferenceSchema = z.strictObject({
  workspaceId: key, namespace: key, recordId: key, externalId: key,
  contextId: key, runId: key.optional(),
});
export type StationFlightReference = z.infer<typeof stationFlightReferenceSchema>;
export const stationMovementSchema = z.strictObject({
  reference: stationFlightReferenceSchema,
  direction: z.enum(["departures", "arrivals"]),
  group: z.enum(["dated", "upcoming", "overdue", "date-unavailable", "time-unavailable"]),
  flight: z.strictObject({
    operatingCarrier: nullableText, operatingFlightNumber: nullableText,
    displayFlight: nullableText, originDate: z.iso.date().nullable(),
    departureStation: nullableText, arrivalStation: nullableText, aircraftId: nullableText,
  }),
  movement: z.strictObject({
    semantics: z.literal("gate"), scheduled: instant.nullable(), estimated: instant.nullable(), actual: instant.nullable(),
    gate: nullableText, scheduleDate: z.iso.date().nullable(),
    local: z.strictObject({ date: z.iso.date(), time: z.string(), offset: z.string() }).nullable(),
    effective: instant.nullable(), effectiveBasis: z.enum(["estimated", "scheduled"]).nullable(),
    varianceMinutes: z.number().nullable(), varianceBasis: z.enum(["actual", "estimated"]).nullable(),
    status: z.enum(["scheduled", "canceled", "diverted"]).nullable(),
  }),
  source: z.strictObject({
    connectionId: key, namespace: key, mappingVersion: z.number().int().positive(),
    configurationVersion: z.number().int().positive(),
    observedAt: instant.nullable(), ingestedAt: instant, revision: z.number().int().positive().nullable(),
    ordering: z.enum(["per-entity", "none"]),
  }),
  workflows: z.strictObject({ gate: z.boolean(), lobby: z.boolean() }),
});
export type StationMovement = z.infer<typeof stationMovementSchema>;
const station = z.strictObject({ code: key, timeZone: nullableText });
const interval = z.strictObject({ start: instant.nullable(), end: instant.nullable() });
export const stationCoverageBindingSchema = z.strictObject({
  connectionId: key, namespace: key, airline: key, station: key,
  direction: z.enum(["departures", "arrivals"]), interval,
  mappingVersion: z.number().int().positive(), configurationVersion: z.number().int().positive(),
  declaredCoverage: coverageState, state: coverageState,
  ready: z.boolean(), ingestionPaused: z.boolean(),
  health: z.strictObject({ state: key, code: nullableText, lastSuccessAt: instant.nullable(), upstreamObservedAt: instant.nullable() }),
  freshness: z.strictObject({ ageMs: z.number().nonnegative().nullable(), maximumAgeMs: z.number().nonnegative(), stale: z.boolean() }),
});
export type StationCoverageBinding = z.infer<typeof stationCoverageBindingSchema>;
export const stationBoardEnvelopeSchema = z.strictObject({
  contractVersion: z.literal(1), workspaceId: key, sourceMode: z.enum(["emulator", "connected"]),
  contextId: key, generation: z.number().int().nonnegative(), runId: key.optional(),
  station, stations: z.array(station),
  clock: z.strictObject({ basis: z.enum(["simulation", "service"]), time: instant, state: z.enum(["paused", "running"]) }),
  query: stationBoardRequestSchema,
  rows: z.array(stationMovementSchema).max(100),
  collection: z.strictObject({ complete: z.boolean(), total: z.number().int().nonnegative(), matchedTotal: z.number().int().nonnegative(), unavailableTotal: z.number().int().nonnegative(), nextCursor: z.string().optional() }),
  coverage: z.strictObject({ state: coverageState, bindings: z.array(stationCoverageBindingSchema), interval, airlines: z.array(key), directions: z.array(z.enum(["departures", "arrivals"])) }),
});
export type StationBoardEnvelope = z.infer<typeof stationBoardEnvelopeSchema>;
export const stationFlightDetailSchema = z.strictObject({
  contractVersion: z.literal(1), contextId: key,
  movement: stationMovementSchema,
  runway: z.strictObject({ takeoff: instant.nullable(), landing: instant.nullable() }),
});
export type StationFlightDetail = z.infer<typeof stationFlightDetailSchema>;

/** Eligible named-user emulator contexts, with no operational or passenger data. */
export const productStationRunsSchema = z.strictObject({
  contractVersion: z.literal(1), workspaceId: key,
  runs: z.array(z.strictObject({
    runId: key, preset: key, kind: z.enum(["visitor", "staff"]),
    clock: z.strictObject({ basis: z.literal("simulation"), time: instant, state: z.enum(["paused", "running"]) }),
  })).max(200),
});
export type ProductStationRuns = z.infer<typeof productStationRunsSchema>;
