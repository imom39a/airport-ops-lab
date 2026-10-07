import { createHmac, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { username } from "better-auth/plugins";
import { NodeSqliteDialect } from "@better-auth/kysely-adapter/node-sqlite-dialect";
import { z } from "zod";
import { HttpError } from "./auth.js";
import type { Store } from "./store.js";
import type { ProductCredentialReference } from "./credential-authority.js";

export interface ProductIdentityConfig { secret: string }
export interface ProductPrincipal { readonly sessionId: string; readonly userId: string; readonly actorId: string }
interface DirectoryEntry { user_id: string; actor_id: string; enabled: number }
export interface ProductSessionView {
  contractVersion: 1;
  identity: { userId: string; actorId: string; name: string; username: string };
  expiresAt: string;
  csrfToken: string;
}
const accountInput = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_.]+$/).transform(value => value.toLowerCase()),
  email: z.email().max(254), name: z.string().trim().min(1).max(100), password: z.string().min(12).max(128),
});

export function productIdentityConfiguration(environment: NodeJS.ProcessEnv = process.env): ProductIdentityConfig | undefined {
  if (environment.OPS_PRODUCT_AUTH_ENABLED !== "true") return undefined;
  const secret = environment.OPS_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Configure a persistent OPS_AUTH_SECRET with at least 32 characters before enabling product identity.");
  return { secret };
}

/** Owns the pinned Better Auth schema seam. Operational modules never read auth tables. */
export class ProductIdentity {
  private readonly handles = new WeakSet<ProductPrincipal>();
  private constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly config: ProductIdentityConfig,
    private readonly origin: string,
    private readonly secureCookies: boolean,
  ) {}

  private options(provisioning = false) {
    return {
      appName: "Airline Operations", baseURL: this.origin, basePath: "/api/auth", secret: this.config.secret,
      // Individual runtime rows cannot retain an async BEGIN across operational IO.
      // Lifecycle operations run offline under the same writer lease.
      database: { dialect: new NodeSqliteDialect({ database: this.store.db }), type: "sqlite" as const, transaction: provisioning },
      logger: { disabled: true },
      emailAndPassword: { enabled: true, disableSignUp: !provisioning, autoSignIn: false, minPasswordLength: 12, maxPasswordLength: 128 },
      plugins: [username()],
      user: { modelName: "product_auth_user" },
      session: {
        modelName: "product_auth_session", cookieCache: { enabled: false }, expiresIn: 7 * 86400,
        fields: { userId: "user_id", expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at", ipAddress: "ip_address", userAgent: "user_agent" },
      },
      account: { modelName: "product_auth_account", fields: { userId: "user_id", providerId: "provider_id", updatedAt: "updated_at" } },
      verification: { modelName: "product_auth_verification" },
      trustedOrigins: [this.origin],
      advanced: {
        cookiePrefix: "ops_product", useSecureCookies: this.secureCookies || this.origin.startsWith("https:"),
        ipAddress: { ipAddressHeaders: ["x-ops-peer-address"] },
      },
      rateLimit: {
        enabled: !provisioning, storage: "database" as const, modelName: "product_auth_rate_limit", window: 60, max: 120,
        customRules: { "/sign-in/username": { window: 900, max: 5 } },
      },
      databaseHooks: { session: { create: { before: async (session: { userId: string }) => {
        // Better Auth requires a Promise here; the account check performs no async IO or writes.
        if (!this.directory(session.userId)?.enabled) throw new APIError("UNAUTHORIZED", { code: "INVALID_USERNAME_OR_PASSWORD", message: "Invalid username or password." });
        return { data: session };
      } } } },
    };
  }

  private auth = () => betterAuth(this.options());
  private runtime!: ReturnType<ProductIdentity["auth"]>;
  private handler!: ReturnType<typeof toNodeHandler>;

  static async create(store: Store, config: ProductIdentityConfig, origin: string, now = Date.now, secureCookies = false) {
    if (config.secret.length < 32) throw new Error("Product authentication needs a persistent secret of at least 32 characters.");
    const url = new URL(origin);
    if (url.origin !== origin || !["http:", "https:"].includes(url.protocol)) throw new Error("Product authentication requires one explicit HTTP origin.");
    const identity = new ProductIdentity(store, now, config, origin, secureCookies);
    const options = identity.options();
    const migrations = await getMigrations(options);
    if (migrations.schemaProblems.length || migrations.unsafeChanges.length) throw new Error("Product authentication schema requires operator review before startup.");
    if (migrations.toBeCreated.length && !store.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='product_auth_user'")) {
      const generated = (await migrations.compileMigrations()).trim();
      const pinned = readFileSync(new URL("./product-auth-schema.sql", import.meta.url), "utf8").trim();
      if (generated !== pinned) throw new Error("Product authentication migration differs from its reviewed pinned schema.");
    }
    await migrations.runMigrations();
    store.db.exec(`CREATE TABLE IF NOT EXISTS product_actor_directory (
      user_id TEXT PRIMARY KEY REFERENCES product_auth_user(id), actor_id TEXT UNIQUE NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created INTEGER NOT NULL
    );`);
    // Fail startup if the narrow canonical reader no longer matches the pinned adapter.
    for (const [table, columns] of [
      ["product_auth_session", ["id", "user_id", "expires_at"]],
      ["product_auth_account", ["user_id", "provider_id", "password", "updated_at"]],
    ] as const) {
      const actual = new Set(store.all(`PRAGMA table_info(${table})`).map(column => column.name));
      if (columns.some(column => !actual.has(column))) throw new Error("Product authentication schema does not match the pinned canonical reader.");
    }
    identity.runtime = identity.auth();
    identity.handler = toNodeHandler(async request => identity.authResponse(request));
    return identity;
  }

  private directory(userId: string) {
    return this.store.get<DirectoryEntry>("SELECT user_id,actor_id,enabled FROM product_actor_directory WHERE user_id=?", userId);
  }
  actorExists(actorId: string) { return !!this.store.get("SELECT 1 FROM product_actor_directory WHERE actor_id=?", actorId); }
  /** Local operator lookup for explicit grants or later run assignment. Never mounted over HTTP. */
  account(usernameValue: string): { userId: string; actorId: string; username: string; enabled: boolean } | undefined {
    const user = this.store.get<{ id: string; username: string }>("SELECT id,username FROM product_auth_user WHERE username=?", usernameValue.toLowerCase());
    const directory = user && this.directory(user.id);
    return user && directory ? { userId: user.id, actorId: directory.actor_id, username: user.username, enabled: !!directory.enabled } : undefined;
  }

  async admit(req: IncomingMessage): Promise<ProductPrincipal> {
    const result = await this.runtime.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true, disableRefresh: true } });
    if (!result) throw new HttpError(401, "PRODUCT_SESSION_REQUIRED", "Sign in to the application before continuing.");
    const directory = this.directory(result.user.id);
    if (!directory?.enabled) throw new HttpError(401, "PRODUCT_SESSION_REQUIRED", "Sign in to the application before continuing.");
    const principal = Object.freeze({ sessionId: result.session.id, userId: result.user.id, actorId: directory.actor_id });
    this.handles.add(principal);
    this.assertCurrent(principal);
    return principal;
  }

  /** Rechecks the same canonical row synchronously at current authority boundaries. */
  assertCurrent(principal: ProductPrincipal): { actor_id: string; staff: 0 } {
    if (!this.handles.has(principal)) throw new HttpError(401, "PRODUCT_SESSION_REQUIRED", "Sign in to the application before continuing.");
    const session = this.store.get<{ user_id: string; expires_at: string }>("SELECT user_id,expires_at FROM product_auth_session WHERE id=?", principal.sessionId);
    const directory = this.directory(principal.userId);
    const expires = session ? Date.parse(session.expires_at) : NaN;
    if (!session || session.user_id !== principal.userId || !Number.isFinite(expires) || expires <= this.now() || !directory?.enabled || directory.actor_id !== principal.actorId)
      throw new HttpError(401, "PRODUCT_SESSION_REQUIRED", "Your application session ended. Sign in again.");
    return { actor_id: principal.actorId, staff: 0 };
  }

  /** Internal durable pointer, captured only after canonical admission. */
  reference(principal: ProductPrincipal): Readonly<ProductCredentialReference> {
    this.assertCurrent(principal);
    return Object.freeze({ realm: "product", actorId: principal.actorId, id: principal.sessionId });
  }

  /** Server-only restoration of a saved original; no alternate live actor session is selected. */
  restore(reference: ProductCredentialReference): ProductPrincipal {
    const session = this.store.get<{ user_id: string }>("SELECT user_id FROM product_auth_session WHERE id=?", reference.id);
    if (!session) throw new HttpError(401, "PRODUCT_SESSION_REQUIRED", "The original application credential ended.");
    const principal = Object.freeze({ sessionId: reference.id, userId: session.user_id, actorId: reference.actorId });
    this.handles.add(principal);
    this.assertCurrent(principal);
    return principal;
  }

  view(principal: ProductPrincipal): ProductSessionView {
    this.assertCurrent(principal);
    const user = this.store.get<{ name: string; username: string }>("SELECT name,username FROM product_auth_user WHERE id=?", principal.userId)!;
    const session = this.store.get<{ expires_at: string }>("SELECT expires_at FROM product_auth_session WHERE id=?", principal.sessionId)!;
    return {
      contractVersion: 1, identity: { userId: principal.userId, actorId: principal.actorId, name: user.name, username: user.username },
      expiresAt: new Date(session.expires_at).toISOString(), csrfToken: createHmac("sha256", this.config.secret).update(`product-csrf:${principal.sessionId}`).digest("hex"),
    };
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? "/", this.origin).pathname;
    const allowed = (path === "/api/auth/sign-in/username" && req.method === "POST") || (path === "/api/auth/sign-out" && req.method === "POST") || (path === "/api/auth/get-session" && req.method === "GET");
    if (!allowed) throw new HttpError(404, "NOT_FOUND", "This authentication endpoint is unavailable.");
    if (req.method !== "GET" && req.headers.origin !== this.origin) throw new HttpError(403, "ORIGIN_REJECTED", "Use the configured application origin.");
    // Clients and untrusted proxies cannot choose their rate-limit address.
    req.headers["x-ops-peer-address"] = req.socket.remoteAddress ?? "local";
    res.setHeader("Cache-Control", "no-store");
    await this.handler(req, res);
  }

  private async authResponse(request: Request): Promise<Response> {
    if (request.method === "POST" && request.body) {
      const chunks: Uint8Array[] = []; let bytes = 0;
      const reader = request.body.getReader();
      // Drain an overlarge request so the caller can receive a typed response.
      for (;;) {
        const result = await reader.read();
        if (result.done) break;
        bytes += result.value.byteLength;
        if (bytes <= 4096) chunks.push(result.value);
      }
      if (bytes > 4096) throw new HttpError(413, "BODY_TOO_LARGE", "The authentication request is too large.");
      const headers = new Headers(request.headers); headers.delete("Content-Length");
      request = new Request(request, { headers, body: Buffer.concat(chunks).toString("utf8") });
    }
    const path = new URL(request.url).pathname;
    const current = path === "/api/auth/sign-out" ? await this.runtime.api.getSession({ headers: request.headers, query: { disableCookieCache: true, disableRefresh: true } }) : undefined;
    const response = await this.runtime.handler(request);
    if (path === "/api/auth/sign-out" && response.ok && current && this.store.get("SELECT 1 FROM product_auth_session WHERE id=?", current.session.id))
      throw new HttpError(503, "LOGOUT_UNCONFIRMED", "The session could not be ended. Retry signing out.");
    if (path === "/api/auth/sign-in/username" && [400, 401, 403, 422].includes(response.status))
      return new Response(JSON.stringify({ error: { code: "INVALID_CREDENTIALS", message: "The username or password did not match." } }), { status: 401, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    if (path === "/api/auth/sign-in/username" && response.status === 429)
      return new Response(JSON.stringify({ error: { code: "LOGIN_RATE_LIMITED", message: "Wait before trying to sign in again." } }), { status: 429, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": response.headers.get("X-Retry-After") ?? "900" } });
    if (!response.ok || path === "/api/auth/sign-out") return response;
    const data = await response.json();
    // Browser auth responses need no bearer token, email, account model or session ID.
    const value = path === "/api/auth/sign-in/username" ? { success: true } : data ? { authenticated: true } : { authenticated: false };
    const headers = new Headers(response.headers); headers.delete("Content-Length");
    return new Response(JSON.stringify(value), { status: response.status, headers });
  }

  async provision(input: unknown) {
    const account = accountInput.parse(input);
    if (this.store.get("SELECT 1 FROM product_auth_user WHERE username=? OR email=?", account.username, account.email.toLowerCase())) throw new Error("An account already uses this username or email. Resolve it explicitly before provisioning.");
    const provisioning = betterAuth(this.options(true));
    const created = await provisioning.api.signUpEmail({ body: account });
    const actorId = randomUUID();
    this.store.run("INSERT INTO product_actor_directory(user_id,actor_id,enabled,created) VALUES(?,?,1,?)", created.user.id, actorId, this.now());
    return { userId: created.user.id, actorId, username: account.username };
  }

  async lifecycle(action: "reset" | "disable" | "enable" | "revoke", usernameValue: string, password?: unknown) {
    const account = this.account(usernameValue);
    if (!account) throw new Error("No provisioned account matches this username.");
    const hash = action === "reset" ? await (await this.runtime.$context).password.hash(z.string().min(12).max(128).parse(password)) : undefined;
    this.store.transaction(() => {
      if (hash) {
        const updated = this.store.run("UPDATE product_auth_account SET password=?,updated_at=? WHERE user_id=? AND provider_id='credential'", hash, new Date(this.now()).toISOString(), account.userId);
        if (updated.changes !== 1) throw new Error("This account does not have one local password credential.");
      }
      if (action === "disable" || action === "enable") this.store.run("UPDATE product_actor_directory SET enabled=? WHERE user_id=?", action === "enable" ? 1 : 0, account.userId);
      if (action !== "enable") this.store.run("DELETE FROM product_auth_session WHERE user_id=?", account.userId);
    });
    return { action, actorId: account.actorId, username: account.username };
  }
}
