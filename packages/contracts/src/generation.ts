import { z } from "zod";

/** Reviewed pilot limits. Tighter limits deliberately expose capacity pressure. */
export const rollingTimetableSchema = z.strictObject({
  version: z.literal(1), policy: z.literal("ltm-operations-v1"),
  residentLegLimit: z.number().int().min(3).max(48),
  pendingWorkLimit: z.number().int().min(1).max(12000),
  snapshotByteLimit: z.number().int().min(1024).max(16777216),
});
export type RollingTimetable = z.infer<typeof rollingTimetableSchema>;
export const LTM_OPERATIONS_POLICY = "ltm-operations-v1";
const identity=z.string().min(1), instant=z.iso.datetime();
export const generationManifestSchema=z.strictObject({
  version:z.literal(1),datasetId:identity,referenceTime:instant,seed:z.number().int().nonnegative(),
  profile:z.literal("ltm-domestic-adults-v1"),generator:z.literal("ltm-rolling-v1"),fixture:identity,policy:z.literal("ltm-operations-v1"),
  timetable:z.array(z.strictObject({flightNumber:z.string().regex(/^\d{1,5}$/),departureStation:identity,arrivalStation:identity,departureLocalTime:z.string().regex(/^\d{2}:\d{2}$/),durationMinutes:z.number().int().positive(),gate:identity})).length(12),
  timeZones:z.array(z.strictObject({station:identity,timeZone:identity})),timeInterpretation:z.literal("unambiguous-origin-local-slots"),horizonElapsedHours:z.literal(48),legsPerLocalDay:z.literal(12),
  adopted:z.array(z.strictObject({key:identity,id:identity,scheduledDeparture:instant,departureLocalDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)})),
});
const allocation=z.strictObject({passengerLegId:identity,licensePlate:z.string().regex(/^\d{10}$/)});
const admissionBase={scheduleKey:identity,flightLegId:identity};
export const generationPlanSchema=z.strictObject({
  configuration:rollingTimetableSchema.nullable(),manifest:generationManifestSchema.nullable(),cursor:z.number().int().nonnegative().nullable(),
  totalAdmissions:z.number().int().nonnegative(),nextAfterNamespace:z.number().int().positive().nullable(),
  admissions:z.array(z.discriminatedUnion("source",[
    z.strictObject({...admissionBase,source:z.literal("canonical"),namespace:z.null(),key:identity}),
    z.strictObject({...admissionBase,source:z.literal("profile"),namespace:z.number().int().positive(),
      choices:z.strictObject({booked:z.number().int().min(18).max(96),partySizes:z.array(z.number().int().min(1).max(4)),premium:z.number().int().nonnegative(),bags:z.number().int().nonnegative(),unusable:z.number().int().nonnegative(),holds:z.number().int().nonnegative()}),
      arrivals:z.array(z.strictObject({passengerLegId:identity,dueTime:instant})),bagAllocations:z.array(allocation),baggage:z.array(allocation.extend({weightKg:z.number().positive().max(23),dueTime:instant})),
    }),
  ])).max(48),
});
export type GenerationPlan=z.infer<typeof generationPlanSchema>;
