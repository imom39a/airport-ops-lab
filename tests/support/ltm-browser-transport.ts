import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import type { Server, ServerResponse } from "node:http";

/** Invocation-owned transport loss. This is never a service endpoint or business effect. */
export async function ltmBrowserTransport(server: Server, directory: string) {
  let sequence = 0, revision = 0, reading = false;
  const responses = new Map<ServerResponse, { responseId: number; runId: string; workstationId: string }>();
  const request = (incoming: import("node:http").IncomingMessage, response: ServerResponse) => {
    const url = new URL(incoming.url ?? "/", "http://127.0.0.1"), match = /^\/api\/v1\/app\/operations\/runs\/([^/]+)\/events$/.exec(url.pathname), workstationId = url.searchParams.get("workstationId");
    if (incoming.method !== "GET" || !match || !workstationId) return;
    responses.set(response, { responseId: ++sequence, runId: match[1]!, workstationId });
    response.once("close", () => responses.delete(response));
  };
  server.on("request", request);
  await writeFile(join(directory, "transport-ack.json"), JSON.stringify({ revision, matched: [], closed: [] }), { mode: 0o600 });
  const timer = setInterval(async () => {
    if (reading) return;
    reading = true;
    try {
      const command = JSON.parse(await readFile(join(directory, "transport-command.json"), "utf8"));
      if (!Number.isSafeInteger(command.revision) || command.revision <= revision) return;
      if (typeof command.runId !== "string" || !Array.isArray(command.workstationIds) || command.workstationIds.length !== 2 || command.workstationIds.some((id: unknown) => typeof id !== "string") || new Set(command.workstationIds).size !== 2) throw Error("Transport cut requires two exact invocation-owned workstation identities.");
      revision = command.revision;
      const matched = [...responses].filter(([response, identity]) => identity.runId === command.runId && command.workstationIds.includes(identity.workstationId) && response.headersSent && response.statusCode === 200 && !response.destroyed), closed: number[] = [];
      await Promise.all(matched.map(([response, identity]) => new Promise<void>(resolve => { response.once("close", () => { closed.push(identity.responseId); resolve(); }); response.destroy(); })));
      await writeFile(join(directory, "transport-ack.tmp"), JSON.stringify({ revision, runId: command.runId, workstationIds: command.workstationIds, matched: matched.map(([, identity]) => identity), closed }), { mode: 0o600 });
      await rename(join(directory, "transport-ack.tmp"), join(directory, "transport-ack.json"));
    } catch (failure) {
      if (!(failure instanceof Error && "code" in failure && failure.code === "ENOENT")) console.error("Invocation-owned browser transport control failed.");
    } finally { reading = false; }
  }, 50);
  timer.unref();
  return () => { clearInterval(timer); server.off("request", request); };
}
