import { demoBootstrapSchema, demoModuleAdmissionSchema, productBootstrapSchema, productGlobalModuleAdmissionSchema, productInvitationAdmissionSchema, productModuleAdmissionSchema } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";
export class PlatformError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
async function request(path: string, signal?: AbortSignal, body?: unknown, csrfToken?: string): Promise<unknown> {
  let response: Response;
  try { response = await fetch(path, { method: body === undefined ? "GET" : "POST", credentials: "same-origin", signal, headers: body === undefined ? undefined : { "Content-Type": "application/json", ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (error) { if (signal?.aborted) throw error; throw new PlatformError(0, "NETWORK_UNAVAILABLE", "The application could not connect. Try again."); }
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new PlatformError(response.status, value?.error?.code ?? "REQUEST_FAILED", value?.error?.message ?? "The application could not complete this request. Try again.");
  if (value === null) throw new PlatformError(502, "RESPONSE_UNAVAILABLE", "The application returned an unreadable response. Try again.");
  return value;
}
function decode<T>(parse: (value: unknown) => T, value: unknown): T {
  try { return parse(value); } catch { throw new PlatformError(502, "RESPONSE_UNAVAILABLE", "The application returned an unreadable response. Try again."); }
}
export const productApi = {
  bootstrap: async (signal?: AbortSignal) => decode(productBootstrapSchema.parse, await request("/api/v1/app/bootstrap", signal)),
  login: (username: string, password: string) => request("/api/auth/sign-in/username", undefined, { username, password }),
  logout: () => request("/api/auth/sign-out", undefined, {}),
  module: async (workspaceId: string, moduleId: string, signal?: AbortSignal) => decode(productModuleAdmissionSchema.parse, await request(`/api/v1/app/workspaces/${encodeURIComponent(workspaceId)}/modules/${encodeURIComponent(moduleId)}`, signal)),
  globalModule: (transport: OperationalTransport, context: ContextLease, signal: AbortSignal) => transport.request({ method: "GET", path: "/platform/admission", context, signal, decode: productGlobalModuleAdmissionSchema.parse }),
  invitation: (transport: OperationalTransport, context: ContextLease, signal: AbortSignal) => transport.request({ method: "GET", path: "/platform/invitations/admission", context, signal, decode: productInvitationAdmissionSchema.parse }),
};

/** Only the deliberately selected demo entry allocates its existing demo session. */
export const demoApi = {
  open: (signal?: AbortSignal) => request("/api/v1/session", signal),
  bootstrap: async (signal?: AbortSignal) => decode(demoBootstrapSchema.parse, await request("/api/v1/demo/bootstrap", signal)),
  module: async (workspaceId: string, moduleId: string, signal?: AbortSignal) => decode(demoModuleAdmissionSchema.parse, await request(`/api/v1/demo/workspaces/${encodeURIComponent(workspaceId)}/modules/${encodeURIComponent(moduleId)}`, signal)),
  staff: (password: string, csrfToken: string, signal?: AbortSignal) => request("/api/v1/session/staff", signal, { password }, csrfToken),
  logout: (csrfToken: string) => request("/api/v1/session/signout", undefined, {}, csrfToken),
};
