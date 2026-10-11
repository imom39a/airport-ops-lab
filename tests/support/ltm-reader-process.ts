import { WebSocket } from "ws";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { ProductClient } from "./product-identity.js";
import { testOrigin } from "../api/helpers.js";
import { operationsPath } from "./ltm-environment-fixture.js";
export async function namedReaderPeer(client: ProductClient, runId: string, query: Record<string, string>) {
  const socket = new WebSocket(client.base.replace(/^http/, "ws") + `${operationsPath}/runs/${runId}/scanner/socket?` + new URLSearchParams(query), {
      headers: {
        Cookie: client.cookie,
        Origin: testOrigin
      }
    }),
    messages: any[] = [];
  socket.on("message", data => messages.push(JSON.parse(String(data))));
  socket.on("error", () => {});
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
    socket.once("unexpected-response", (_request, response) => {
      socket.terminate();
      reject(Error(`Named reader upgrade rejected: ${response.statusCode}`));
    });
  });
  return {
    socket,
    send(value: unknown) {
      socket.send(JSON.stringify(value));
    },
    async waitFor(predicate: (value: any) => boolean) {
      const until = Date.now() + 10000;
      for (;;) {
        const result = messages.find(predicate);
        if (result) return result;
        assert.ok(Date.now() < until, "Expected named reader frame: " + JSON.stringify(messages));
        await delay(10);
      }
    },
    close() {
      socket.terminate();
    }
  };
}
