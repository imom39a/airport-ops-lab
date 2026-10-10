import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createService, type ServiceConfig } from "../../apps/service/src/service.js";
import { testOrigin, testPassword } from "../api/helpers.js";

export const productSecret = "Synthetic-product-secret-for-tests-2026-only";
export const employee = { username: "station.reader", email: "reader@example.invalid", name: "Synthetic Station Reader", password: "Synthetic-named-user-password-2026" };

export function identityCommand(databasePath: string, action: string, input?: unknown, username = employee.username, environment: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/product-identity.ts", action, "--username", username], {
    encoding: "utf8", input: input === undefined ? undefined : JSON.stringify(input),
    env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret, ...environment },
  });
}

export async function productLab() {
  const directory = await mkdtemp(join(tmpdir(), "airline-product-identity-"));
  const databasePath = join(directory, "operations.sqlite");
  let service: Awaited<ReturnType<typeof createService>> | undefined;
  let base = "";
  return {
    directory, databasePath,
    async start(options: Partial<ServiceConfig> = {}) {
      service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: (await import("../../apps/service/src/auth.js")).hashStaffPassword(testPassword), productIdentity: { secret: productSecret }, schedulerIntervalMs: 100000, legacyAdministrationTestMode: true, ...options });
      service.server.listen(0, "127.0.0.1");
      await once(service.server, "listening");
      base = `http://127.0.0.1:${(service.server.address() as { port: number }).port}`;
      return base;
    },
    get base() { return base; },
    async stop() { await service?.close(); service = undefined; },
    async dispose() { await service?.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

export class ProductClient {
  cookie = "";
  constructor(public base: string, readonly origin = testOrigin) {}
  async request(path: string, input?: unknown, extra: RequestInit = {}) {
    const response = await fetch(this.base + path, {
      ...extra, method: extra.method ?? (input === undefined ? "GET" : "POST"),
      headers: { Origin: this.origin, Cookie: this.cookie, "Content-Type": "application/json", ...extra.headers },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const jar = new Map(this.cookie.split(";").map(v => v.trim()).filter(Boolean).map(v => [v.slice(0, v.indexOf("=")), v]));
    for (const header of response.headers.getSetCookie()) { const pair = header.split(";")[0]!; jar.set(pair.slice(0, pair.indexOf("=")), pair); }
    this.cookie = [...jar.values()].join("; ");
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  login(username = employee.username, password = employee.password) { return this.request("/api/auth/sign-in/username", { username, password }); }
  session() { return this.request("/api/v1/app/session"); }
}
