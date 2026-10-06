import { createServer } from "node:http";
import { once } from "node:events";

/** Independent flat inventory fixture. It has no product mappings, event log, revision or write API. */
export async function snapshotProvider(port = 0) {
  let publication: { publicationId: string; coverage: "complete" | "partial"; inventory: unknown[] } = {
    publicationId: "opaque:Yg/4?batch", coverage: "complete", inventory: [
      { key: "inventory-401", category: "flight", carrier: "LAB", airport: "JFK", flightNo: "401", businessDate: "2026-10-05", origin: "JFK", destination: "LAX", stand: "Q2", equipment: "inventory-aircraft" },
      { key: "inventory-402", category: "flight", carrier: "LAB", airport: "JFK", flightNo: "402", businessDate: "2026-10-05", origin: "JFK", stand: "Q3" },
    ],
  };
  let available = true;
  let holdNextInventory = false;
  const heldInventories: (() => void)[] = [];
  const requests: { method: string; path: string }[] = [];
  const server = createServer(async (req, res) => {
    const reply = (status: number, value: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    try {
      const path = new URL(req.url ?? "/", "http://fixture").pathname;
      if (path === "/control" || path === "/inspection") {
        if (req.headers["x-control-key"] !== "independent-inventory-control") return reply(401, { error: "control authorization required" });
        if (path === "/inspection") return reply(200, { publication, available, requests, heldInventories: heldInventories.length, effects: [] });
        if (req.method !== "POST") return reply(405, { error: "control method" });
        let body = "";
        for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 65536) return reply(413, { error: "control body limit" }); }
        const input = JSON.parse(body);
        if (input.publication) publication = input.publication;
        if (typeof input.available === "boolean") available = input.available;
        if (typeof input.holdNextInventory === "boolean") holdNextInventory = input.holdNextInventory;
        if (input.releaseInventories) for (const release of heldInventories.splice(0)) release();
        return reply(200, { publication, available });
      }
      requests.push({ method: req.method ?? "GET", path });
      if (req.headers["x-inventory-key"] !== "independent-inventory-secret") return reply(401, { error: "inventory key required" });
      if (!available) return reply(503, { error: "inventory unavailable" });
      if (req.method === "GET" && path === "/inventory") {
        if (holdNextInventory) {
          holdNextInventory = false;
          const captured = JSON.parse(JSON.stringify(publication));
          heldInventories.push(() => reply(200, captured));
          return;
        }
        return reply(200, publication);
      }
      if (req.method === "GET" && path === "/readiness") return reply(200, { available: true, dialect: "inventory/v1" });
      return reply(404, { error: "This inventory protocol has no replay or operational commands." });
    } catch { reply(400, { error: "invalid control publication" }); }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const control = async (input?: unknown) => {
    const result = await fetch(base + (input === undefined ? "/inspection" : "/control"), { method: input === undefined ? "GET" : "POST", headers: { "X-Control-Key": "independent-inventory-control", "Content-Type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
    if (!result.ok) throw new Error("Independent inventory control failed.");
    return result.json();
  };
  return { base, control, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}
