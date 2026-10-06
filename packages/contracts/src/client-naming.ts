import { z } from "zod";

const id = z.string().min(1).max(200);
const label = z.string().min(1).max(200);
const mutation = { operationId: z.string().uuid() };
const stations = z.array(z.string().regex(/^(?:[A-Z]{3}|\*)$/)).min(1).max(50);
export const profileInputSchema = z.object({
  ...mutation, kind: z.enum(["fixed", "portable"]), friendlyLabel: label.optional(),
  servicePositionId: id.optional(), stations: stations.optional(),
}).strict();
export const profileUpdateInputSchema = z.object({
  ...mutation, expectedRevision: z.number().int().positive(), friendlyLabel: label.nullable().optional(), servicePositionId: id.optional(),
}).strict();
export const namingRetireInputSchema = z.object({ ...mutation, expectedRevision: z.number().int().positive() }).strict();
export const associationInputSchema = z.object({
  ...mutation, profileId: id, station: z.string().regex(/^[A-Z]{3}$/), associationId: id.optional(),
  expectedRevision: z.number().int().positive().optional(), expectedBrowserRevision: z.number().int().nonnegative(),
}).strict();
export const forgetAssociationInputSchema = z.object({
  ...mutation, expectedAssociationId: id.nullable().optional(), expectedRevision: z.number().int().positive().optional(),
  expectedBrowserRevision: z.number().int().nonnegative(),
}).strict();
export const fixedPositionInputSchema = z.object({
  ...mutation, station: z.string().regex(/^[A-Z]{3}$/), terminalId: id, terminalLabel: label,
  terminalAlias: z.string().regex(/^T[A-Z0-9]{2}$/), locationId: id, locationLabel: label,
  locationKind: z.enum(["gate", "lobby"]), locationAlias: z.string().regex(/^[A-Z0-9]{5}$/),
  position: z.number().int().min(1).max(99),
}).strict();
export interface NamingAirport { code: string; name: string; timeZone: string }
export interface TerminalMapping { id: string; station: string; label: string; alias: string }
export interface LocationMapping { id: string; station: string; terminalId: string; label: string; kind: "gate" | "lobby"; alias: string }
export interface ServicePosition {
  id: string; tenantId: string; station: string; terminalId: string; terminalLabel: string; terminalAlias: string;
  locationId: string; locationLabel: string; locationKind: "gate" | "lobby"; locationAlias: string;
  position: number; code: string; lifecycle: "active" | "retired"; revision: number;
}
export interface ClientProfile {
  id: string; tenantId: string; kind: "fixed" | "portable"; code: string; friendlyLabel?: string;
  servicePositionId?: string; stations: string[]; lifecycle: "active" | "retired"; revision: number;
}
export interface ClientAssociation {
  associationId: string; workspaceId: string; revision: number; profile: ClientProfile; position: ServicePosition | null;
  station: string; captureReference: string;
  browserReferenceId?: string; bindingRevision?: number;
}
export interface ClientAttribution {
  tenantId: string; profileId: string; kind: "fixed" | "portable"; code: string; friendlyLabel?: string;
  servicePositionId?: string; associationId: string; associationRevision: number; station: string;
  terminalId?: string; terminalLabel?: string; locationId?: string; locationLabel?: string;
}
export interface NamingRegistry {
  contractVersion: 1; airports: NamingAirport[]; terminals: TerminalMapping[]; locations: LocationMapping[];
  positions: ServicePosition[]; profiles: ClientProfile[]; canAdmin: boolean; canRegister: boolean;
}
export interface ForgottenAssociation { forgottenAssociationId: string | null }
export interface BrowserNamingReference { browserReferenceId: string; bindingRevision: number; associationId: string | null; revision: number | null }
export interface NamingMutationReceipt { operationId: string; action: string; value: ServicePosition | ClientProfile | ClientAssociation | ForgottenAssociation }
