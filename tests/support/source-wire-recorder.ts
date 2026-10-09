import { createServer } from "node:http";
import { once } from "node:events";

export interface SourceWireRequest {
  sequence: number;
  method: string;
  path: string;
  command?: {
    operationId: string;
    command: string;
    externalId: string;
    expectedRevision: number;
    payload: { gate: string };
  };
  status?: number;
}

/** Independent HTTP observation. Authentication bytes are forwarded, never retained. */
export async function sourceWireRecorder(upstream: string) {
  const requests: SourceWireRequest[] = [];
  const server = createServer(async (request, response) => {
    const entry: SourceWireRequest = {
      sequence: requests.length + 1,
      method: request.method ?? "GET",
      path: request.url ?? "/",
    };
    requests.push(entry);
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 4096) throw new Error("Recorder input exceeds the controlled contract.");
        chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks);
      if (entry.method === "POST" && entry.path === "/commands") {
        const value = JSON.parse(body.toString("utf8"));
        entry.command = {
          operationId: value.operationId,
          command: value.command,
          externalId: value.externalId,
          expectedRevision: value.expectedRevision,
          payload: { gate: value.payload.gate },
        };
      }
      const forwarded = await fetch(new URL(entry.path, upstream), {
        method: entry.method,
        headers: {
          ...(request.headers.authorization ? { Authorization: request.headers.authorization } : {}),
          ...(request.headers["content-type"] ? { "Content-Type": request.headers["content-type"] } : {}),
        },
        body: body.length ? body : undefined,
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      entry.status = forwarded.status;
      response.writeHead(forwarded.status, { "Content-Type": forwarded.headers.get("content-type") ?? "application/json" });
      response.end(Buffer.from(await forwarded.arrayBuffer()));
    } catch {
      entry.status = 502;
      response.writeHead(502, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "controlled-recorder-unavailable" }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The independent recorder did not bind an ephemeral port.");
  return {
    base: `http://127.0.0.1:${address.port}`,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
