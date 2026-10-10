import { namingHeaders, RequestError, type NamingCapture } from "./protocol";
import type { ClientRealm, ContextLease } from "./context";
import { StaleContextError } from "./context";

type TransportOptions = {
  origin?: string;
  fetch?: typeof globalThis.fetch;
  realm: ClientRealm;
  /** Modern demo admission is explicit; the retained comparison keeps its established namespace. */
  demoNamespace?: "platform";
  csrfToken: () => string;
};
export type OperationalRequest<T> = {
  path: `/${string}`;
  context: ContextLease;
  decode: (input: unknown) => T | Promise<T>;
  signal?: AbortSignal;
  /** Legacy core commands return authoritative rejected receipts with HTTP 409/422. */
  allowOutcome?: boolean;
  /** Retiring cleanup may finish dispatch after its local owner closes. Replies still require a current lease. */
  keepalive?: boolean;
} & (
  { method: "GET" }
  | { method: "POST"; body: unknown; naming: NamingCapture | null }
  | { method: "DELETE"; naming: NamingCapture | null; body?: never }
);
export type OperationalTransport = {
  readonly realm: ClientRealm;
  url(path: `/${string}`): string;
  request<T>(request: OperationalRequest<T>): Promise<T>;
};
const object = (input: unknown): input is Record<string, unknown> => !!input && typeof input === "object";
function requestPath(path: string) {
  if (!path.startsWith("/") || path.startsWith("//") || /[\\#]/.test(path)) throw new Error("Use an operational path within the selected realm.");
  const pathname = path.split("?")[0]!;
  if (pathname.split("/").some(part => {
    const decoded = decodeURIComponent(part);
    return decoded === "." || decoded === "..";
  })) throw new Error("Use an operational path within the selected realm.");
  return path;
}

/** Explicit same-origin route realm. Context metadata is not transmitted as authority. */
export function createOperationalTransport(options: TransportOptions): OperationalTransport {
  const prefix = options.realm === "named" ? "/api/v1/app/operations" : options.demoNamespace === "platform" ? "/api/v1/demo/operations" : "/api/v1";
  const fetchRequest = options.fetch ?? globalThis.fetch;
  const url = (path: `/${string}`) => options.origin
    ? new URL(prefix + requestPath(path), options.origin).href
    : prefix + requestPath(path);
  return {
    realm: options.realm,
    url,
    async request<T>(request: OperationalRequest<T>): Promise<T> {
      if (request.context.context.realm !== options.realm) throw new Error("The request context belongs to a different credential realm.");
      const signal = request.signal ? AbortSignal.any([request.context.signal, request.signal]) : request.context.signal;
      const current = () => {
        if (!request.context.isCurrent()) throw new StaleContextError();
        signal.throwIfAborted();
      };
      current();
      const headers = {
        "Content-Type": "application/json",
        ...(request.method !== "GET" ? {
          "X-CSRF-Token": options.csrfToken(),
          ...namingHeaders(request.naming),
        } : {}),
      };
      const body = request.method === "POST" ? JSON.stringify(request.body) : undefined;
      try {
        const response = await fetchRequest(url(request.path), {
          credentials: "include", method: request.method, headers, body,
          ...(request.keepalive ? { keepalive: true } : { signal }),
        });
        current();
        const data: unknown = await response.json();
        current();
        if (!response.ok && !(request.allowOutcome && object(data) && data.outcome)) {
          const message = object(data) ? data.message ?? (object(data.error) ? data.error.message : data.error) : undefined;
          throw new RequestError(typeof message === "string" ? message : "The request could not be completed. Try again.", response.status, data);
        }
        const result = await request.decode(data);
        current();
        return result;
      } catch (failure) {
        current();
        throw failure;
      }
    },
  };
}
