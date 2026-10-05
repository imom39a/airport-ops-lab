import { z } from "zod";
export const workspaceModeSchema = z.enum(["demo", "training", "connected"]);
export const workspaceRoleSchema = z.enum([
  "observer",
  "airport-agent",
  "facilitator",
  "administrator",
]);
export type WorkspaceMode = z.infer<typeof workspaceModeSchema>;
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
export interface WorkspaceContext {
  id: string;
  tenantId: string;
  name: string;
  mode: WorkspaceMode;
  role: WorkspaceRole | "visitor-agent";
  airlines: string[];
  stations: string[];
  sourceGeneration: number;
  capabilities?: string[];
}
export interface PlatformContext {
  operator: boolean;
  tenants: {
    id: string;
    name: string;
    role: "tenant-admin" | "member" | "visitor";
  }[];
  workspaces: WorkspaceContext[];
}
const name = z.string().trim().min(1).max(120);
const scope = z
  .array(
    z
      .string()
      .trim()
      .regex(/^(\*|[A-Z0-9]{2,4})$/),
  )
  .min(1)
  .max(50);
export const tenantInputSchema = z.strictObject({
  name,
  administratorActorId: z.string().min(1).optional(),
});
export const workspaceInputSchema = z.strictObject({
  name,
  mode: workspaceModeSchema,
  airlines: scope,
  stations: scope,
});
export const grantInputSchema = z.strictObject({
  actorId: z.string().min(1),
  role: workspaceRoleSchema,
  airlines: scope,
  stations: scope,
  capabilities: z.array(z.string().min(1).max(160)).max(20).optional(),
});
export const workspaceInvitationInputSchema = grantInputSchema.omit({
  actorId: true,
});
export const tenantMembershipInputSchema = z.strictObject({
  actorId: z.string().min(1),
  role: z.enum(["tenant-admin", "member"]),
});

export const trainingFlightInputSchema = z.object({
  flightNumber: z.string().regex(/^\d{1,4}$/),
  departureStation: z.string().regex(/^[A-Z]{3}$/),
  arrivalStation: z.string().regex(/^[A-Z]{3}$/),
  scheduledDeparture: z.iso.datetime(),
  scheduledArrival: z.iso.datetime(),
  estimatedDeparture: z.iso.datetime(),
  estimatedArrival: z.iso.datetime(),
  gate: z.string().trim().min(1).max(12),
  layoutId: z.literal("demo-narrowbody-120"),
  aircraftId: z.string().min(1).max(80).optional(),
});

export const trainingApplyInputSchema = z.strictObject({
  operationId: z.uuid(),
  workstationId: z.string().min(1).max(160),
  expected: z.strictObject({ flightRevision: z.number().int().positive() }),
});
