import { associationInputSchema, browserNamingReferenceSchema, clientAssociationSchema, currentNamingSchema, fixedPositionInputSchema, forgetAssociationInputSchema, namingMutationReceiptSchema, namingRejectionSchema, namingRequestSchema, namingRegistrySchema, namingRetireInputSchema, originalNamingResultSchema, profileInputSchema, profileUpdateInputSchema, type NamingRequest } from "@airline/contracts";
import { RequestError, type ContextLease, type OperationalTransport } from "@airline/operational-client";

export type NamingMutationRoute = "/positions" | "/profiles" | "/associations" | "/associations/forget" | `/profiles/${string}/update` | `/profiles/${string}/retire` | `/positions/${string}/retire`;
export function namingRoute(request: NamingRequest): NamingMutationRoute {
  switch (request.action) {
    case "position.create": return "/positions";
    case "position.retire": return `/positions/${encodeURIComponent(request.targetId)}/retire`;
    case "profile.create.fixed": case "profile.create.portable": return "/profiles";
    case "profile.update": return `/profiles/${encodeURIComponent(request.targetId)}/update`;
    case "profile.retire": return `/profiles/${encodeURIComponent(request.targetId)}/retire`;
    case "association.save": return "/associations";
    case "association.forget": return "/associations/forget";
  }
}
export function namingInput(route: NamingMutationRoute, input: unknown) {
  if (route === "/positions") return fixedPositionInputSchema.parse(input);
  if (route === "/profiles") return profileInputSchema.parse(input);
  if (route === "/associations") return associationInputSchema.parse(input);
  if (route === "/associations/forget") return forgetAssociationInputSchema.parse(input);
  if (route.endsWith("/update")) return profileUpdateInputSchema.parse(input);
  return namingRetireInputSchema.parse(input);
}
export function matchedNamingRejection(failure: unknown, request: NamingRequest) {
  if (!(failure instanceof RequestError) || !failure.response || typeof failure.response !== "object" || !("namingRejection" in failure.response)) return null;
  const parsed = namingRejectionSchema.safeParse(failure.response.namingRejection);
  if (!parsed.success) return null;
  const { effect: _, operationId, ...rejected } = parsed.data;
  return operationId === request.input.operationId && JSON.stringify(namingRequestSchema.parse(rejected)) === JSON.stringify(namingRequestSchema.parse(request)) ? parsed.data : null;
}

/** A workspace registry has no simulator run or operating registration. */
export function namingApi(transport: OperationalTransport, workspaceId: string) {
  const root = `/platform/workspaces/${encodeURIComponent(workspaceId)}/client-naming` as const;
  return {
    registry: (context: ContextLease) => transport.request({ method: "GET", path: root, context, decode: namingRegistrySchema.parse }),
    current: (context: ContextLease) => transport.request({ method: "GET", path: `${root}/current`, context, decode: currentNamingSchema.parse }),
    /** Replaces a browser reference this workspace no longer holds. A current reference is refused. */
    resetReference: (context: ContextLease) => transport.request({ method: "POST", path: `${root}/browser-reference/reset`, body: {}, naming: null, context, decode: browserNamingReferenceSchema.parse }),
    reference: (context: ContextLease) => transport.request({ method: "GET", path: `${root}/browser-reference`, context, decode: browserNamingReferenceSchema.parse }),
    association: (context: ContextLease, associationId: string) => transport.request({ method: "GET", path: `${root}/associations/${encodeURIComponent(associationId)}`, context, decode: clientAssociationSchema.parse }),
    mutation: (context: ContextLease, route: NamingMutationRoute, input: unknown) => transport.request({ method: "POST", path: `${root}${route}`, body: namingInput(route, input), naming: null, context, decode: namingMutationReceiptSchema.parse }),
    original: (context: ContextLease, operationId: string) => transport.request({ method: "GET", path: `${root}/operations/${encodeURIComponent(operationId)}?original=1`, context, decode: originalNamingResultSchema.parse }),
  };
}
