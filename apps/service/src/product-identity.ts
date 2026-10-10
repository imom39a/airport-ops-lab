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
import { productAccountInputSchema, productAccountLifecycleSchema, productAccountQuerySchema, type ProductAccount, type ProductAccountAction, type ProductAccountAudit } from "@airline/contracts";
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
interface AccountMutationGuard {
  actorId: string;
  revalidate: () => Promise<void>;
  assertCurrent: () => void;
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

  private options() {
    return {
      appName: "Airline Operations", baseURL: this.origin, basePath: "/api/auth", secret: this.config.secret,
      // Individual runtime rows cannot retain an async BEGIN across operational IO.
      // Account commits use synchronous facade transactions after password hashing.
      database: { dialect: new NodeSqliteDialect({ database: this.store.db }), type: "sqlite" as const, transaction: false },
      logger: { disabled: true },
      emailAndPassword: { enabled: true, disableSignUp: true, autoSignIn: false, minPasswordLength: 12, maxPasswordLength: 128 },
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
        enabled: true, storage: "database" as const, modelName: "product_auth_rate_limit", window: 60, max: 120,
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
    if (!store.all("PRAGMA table_info(product_actor_directory)").some(column => column.name === "authorization_revision"))
      store.db.exec("ALTER TABLE product_actor_directory ADD COLUMN authorization_revision INTEGER NOT NULL DEFAULT 1");
    store.db.exec(`CREATE TABLE IF NOT EXISTS product_account_audit (
      id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, subject_actor_id TEXT NOT NULL,
      action TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL
    );`);
    // Fail startup if the narrow canonical reader no longer matches the pinned adapter.
    for (const [table, columns] of [
      ["product_auth_session", ["id", "user_id", "expires_at"]],
      ["product_auth_user", ["id", "name", "email", "emailVerified", "username", "displayUsername", "createdAt", "updatedAt"]],
      ["product_auth_account", ["id", "accountId", "user_id", "provider_id", "password", "createdAt", "updated_at"]],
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
  /** Durable account authority, independent of a particular browser session. */
  namedAccount(actorId: string): { actorId: string; enabled: boolean; authorizationRevision: number } | undefined {
    const row = this.store.get<{ actor_id: string; enabled: number; authorization_revision: number }>("SELECT actor_id,enabled,authorization_revision FROM product_actor_directory WHERE actor_id=?", actorId);
    return row ? { actorId: row.actor_id, enabled: !!row.enabled, authorizationRevision: row.authorization_revision } : undefined;
  }
  /** Local operator lookup for explicit grants or later run assignment. Never mounted over HTTP. */
  account(usernameValue: string): { userId: string; actorId: string; username: string; enabled: boolean } | undefined {
    const user = this.store.get<{ id: string; username: string }>("SELECT id,username FROM product_auth_user WHERE username=?", usernameValue.toLowerCase());
    const directory = user && this.directory(user.id);
    return user && directory ? { userId: user.id, actorId: directory.actor_id, username: user.username, enabled: !!directory.enabled } : undefined;
  }

  /** Credential-free projection. Tenant filtering precedes pagination and disclosure. */
  accounts(input: unknown, tenantId?: string, workspaceId?: string) {
    const query = productAccountQuerySchema.safeParse(input);
    if (!query.success) throw new HttpError(400, "ACCOUNT_QUERY_INVALID", "Use a bounded account search and page.");
    const { q, offset } = query.data;
    const rows = this.store.all(`SELECT d.actor_id AS actorId,u.username,u.name,u.email,d.enabled,d.authorization_revision AS authorizationRevision
      FROM product_actor_directory d JOIN product_auth_user u ON u.id=d.user_id
      WHERE (? IS NULL OR EXISTS(SELECT 1 FROM tenant_memberships m WHERE m.tenant_id=? AND m.actor_id=d.actor_id))
      AND (? IS NULL OR EXISTS(SELECT 1 FROM workspace_grants g WHERE g.workspace_id=? AND g.actor_id=d.actor_id))
      AND (d.actor_id=? OR instr(lower(u.username),?)>0 OR instr(lower(u.name),?)>0 OR instr(lower(u.email),?)>0)
      ORDER BY u.username,d.actor_id LIMIT 101 OFFSET ?`, tenantId ?? null, tenantId ?? null, workspaceId ?? null, workspaceId ?? null, q, q.toLowerCase(), q.toLowerCase(), q.toLowerCase(), offset);
    return { accounts: rows.slice(0, 100).map(row => ({ ...row, enabled: !!row.enabled }) as ProductAccount), nextOffset: rows.length > 100 ? offset + 100 : null };
  }

  /** Resolve bounded exact subjects after applying the same native directory scope. */
  accountCandidates(selectors: readonly string[], tenantId?: string, workspaceId?: string): ProductAccount[] {
    const accounts = new Map<string, ProductAccount>();
    for (const selector of [...new Set(selectors)].slice(0, 16)) {
      const value = selector.toLowerCase();
      const rows = this.store.all(`SELECT d.actor_id AS actorId,u.username,u.name,u.email,d.enabled,d.authorization_revision AS authorizationRevision
        FROM product_actor_directory d JOIN product_auth_user u ON u.id=d.user_id
        WHERE (? IS NULL OR EXISTS(SELECT 1 FROM tenant_memberships m WHERE m.tenant_id=? AND m.actor_id=d.actor_id))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM workspace_grants g WHERE g.workspace_id=? AND g.actor_id=d.actor_id))
        AND (d.actor_id=? OR lower(u.username)=? OR lower(u.name)=? OR lower(u.email)=?)
        ORDER BY u.username,d.actor_id LIMIT 101`, tenantId ?? null, tenantId ?? null, workspaceId ?? null, workspaceId ?? null, selector, value, value, value);
      for (const row of rows) accounts.set(row.actorId as string, { ...row, enabled: !!row.enabled } as ProductAccount);
    }
    return [...accounts.values()];
  }

  accountView(actorId: string): ProductAccount {
    const row = this.store.get(`SELECT d.actor_id AS actorId,u.username,u.name,u.email,d.enabled,d.authorization_revision AS authorizationRevision
      FROM product_actor_directory d JOIN product_auth_user u ON u.id=d.user_id WHERE d.actor_id=?`, actorId);
    if (!row) throw new HttpError(404, "ACCOUNT_NOT_FOUND", "This named account was not found.");
    return { ...row, enabled: !!row.enabled } as ProductAccount;
  }

  accountHistory(): ProductAccountAudit {
    return { entries: this.store.all("SELECT actor_id AS actorId,subject_actor_id AS subjectActorId,action,source,created FROM product_account_audit ORDER BY rowid DESC LIMIT 100") };
  }

  private accountAudit(actorId: string, subjectActorId: string, action: ProductAccountAudit["entries"][number]["action"], source: "live" | "offline" | "agent") {
    this.store.run("INSERT INTO product_account_audit VALUES(?,?,?,?,?,?)", randomUUID(), actorId, subjectActorId, action, source, this.now());
    this.store.run("DELETE FROM product_account_audit WHERE id NOT IN (SELECT id FROM product_account_audit ORDER BY rowid DESC LIMIT 1000)");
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
    const hash = await (await this.runtime.$context).password.hash(account.password);
    return this.store.transaction(() => this.insertAccount(account, hash, "offline-provisioning", "offline"));
  }

  /** No async adapter transaction can span another service request. */
  async provisionLive(input: unknown, guard: AccountMutationGuard): Promise<ProductAccount> {
    guard.assertCurrent();
    const parsed = productAccountInputSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "ACCOUNT_INPUT_INVALID", "Check the username, name, work email and 12–128 character password.");
    const hash = await (await this.runtime.$context).password.hash(parsed.data.password);
    await guard.revalidate();
    const result = this.store.transaction(() => {
      guard.assertCurrent();
      return this.insertAccount(parsed.data, hash, guard.actorId, "live");
    });
    guard.assertCurrent();
    return this.accountView(result.actorId);
  }

  private insertAccount(account: Omit<z.infer<typeof accountInput>, "password">, hash: string, actorId: string, source: "live" | "offline" | "agent") {
    if (this.store.get("SELECT 1 FROM product_auth_user WHERE lower(username)=? OR lower(email)=?", account.username, account.email.toLowerCase()))
      throw new HttpError(409, "ACCOUNT_CONFLICT", "An account already uses this username or email. Resolve it explicitly before provisioning.");
    const userId = randomUUID(), targetActorId = randomUUID(), timestamp = new Date(this.now()).toISOString();
    // This pinned schema seam matches Better Auth's email/password user and credential rows.
    this.store.run('INSERT INTO product_auth_user(id,name,email,"emailVerified","createdAt","updatedAt",username,"displayUsername") VALUES(?,?,?,0,?,?,?,?)', userId, account.name, account.email.toLowerCase(), timestamp, timestamp, account.username, account.username);
    this.store.run('INSERT INTO product_auth_account(id,"accountId",provider_id,user_id,password,"createdAt",updated_at) VALUES(?,?,?,?,?,?,?)', randomUUID(), userId, "credential", userId, hash, timestamp, timestamp);
    this.store.run("INSERT INTO product_actor_directory(user_id,actor_id,enabled,created) VALUES(?,?,1,?)", userId, targetActorId, this.now());
    this.accountAudit(actorId, targetActorId, "account.created", source);
    return { userId, actorId: targetActorId, username: account.username };
  }

  async lifecycleLive(actorId: string, input: unknown, guard: AccountMutationGuard): Promise<ProductAccount> {
    guard.assertCurrent();
    const parsed = productAccountLifecycleSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "ACCOUNT_INPUT_INVALID", "Send a current account revision and a valid lifecycle action.");
    const original = this.accountView(actorId);
    const { action, expectedRevision } = parsed.data;
    if (original.authorizationRevision !== expectedRevision) throw new HttpError(409, "ACCOUNT_CHANGED", "This account changed. Refresh before submitting again.");
    const hash = action === "reset" ? await (await this.runtime.$context).password.hash(parsed.data.password) : undefined;
    await guard.revalidate();
    this.store.transaction(() => {
      guard.assertCurrent();
      if (this.accountView(actorId).authorizationRevision !== expectedRevision) throw new HttpError(409, "ACCOUNT_CHANGED", "This account changed. Refresh before submitting again.");
      const directory = this.store.get<DirectoryEntry>("SELECT user_id,actor_id,enabled FROM product_actor_directory WHERE actor_id=?", actorId)!;
      this.changeAccount(action, directory.user_id, hash);
      this.accountAudit(guard.actorId, actorId, this.lifecycleAuditAction(action), "live");
    });
    guard.assertCurrent();
    return this.accountView(actorId);
  }

  async lifecycle(action: "reset" | "disable" | "enable" | "revoke", usernameValue: string, password?: unknown) {
    const account = this.account(usernameValue);
    if (!account) throw new Error("No provisioned account matches this username.");
    const hash = action === "reset" ? await (await this.runtime.$context).password.hash(z.string().min(12).max(128).parse(password)) : undefined;
    this.store.transaction(() => {
      this.changeAccount(action, account.userId, hash);
      this.accountAudit("offline-provisioning", account.actorId, this.lifecycleAuditAction(action), "offline");
    });
    return { action, actorId: account.actorId, username: account.username };
  }

  /** Preparation is side-effect free. The task runner owns the final transaction. */
  async preparePassword(password: unknown): Promise<string> {
    const value = z.string().min(12).max(128).safeParse(password);
    if (!value.success) throw new HttpError(400, "ACCOUNT_INPUT_INVALID", "Use a 12–128 character password in the secure input.");
    return (await this.runtime.$context).password.hash(value.data);
  }
  commitAgentAccount(input: unknown, hash: string, agentActorId: string): ProductAccount {
    const account = productAccountInputSchema.omit({ password: true }).parse(input);
    const created = this.insertAccount(account, hash, agentActorId, "agent");
    return this.accountView(created.actorId);
  }
  commitAgentLifecycle(actorId: string, action: ProductAccountAction, expectedRevision: number, agentActorId: string, hash?: string): ProductAccount {
    if (this.accountView(actorId).authorizationRevision !== expectedRevision)
      throw new HttpError(409, "ACCOUNT_CHANGED", "This account changed. Review a fresh agent plan.");
    if (action === "reset" && !hash) throw new HttpError(400, "ACCOUNT_INPUT_INVALID", "Supply the password through the secure input.");
    const directory = this.store.get<DirectoryEntry>("SELECT user_id,actor_id,enabled FROM product_actor_directory WHERE actor_id=?", actorId)!;
    this.changeAccount(action, directory.user_id, hash);
    this.accountAudit(agentActorId, actorId, this.lifecycleAuditAction(action), "agent");
    return this.accountView(actorId);
  }

  private lifecycleAuditAction(action: ProductAccountAction) {
    return ({ reset: "account.reset", disable: "account.disabled", enable: "account.enabled", revoke: "account.revoked" } as const)[action];
  }
  private changeAccount(action: ProductAccountAction, userId: string, hash?: string) {
    if (hash) {
      const updated = this.store.run("UPDATE product_auth_account SET password=?,updated_at=? WHERE user_id=? AND provider_id='credential'", hash, new Date(this.now()).toISOString(), userId);
      if (updated.changes !== 1) throw new HttpError(409, "ACCOUNT_CREDENTIAL_INVALID", "This account does not have one local password credential.");
    }
    if (action === "disable" || action === "enable") this.store.run("UPDATE product_actor_directory SET enabled=? WHERE user_id=?", action === "enable" ? 1 : 0, userId);
    this.store.run("UPDATE product_actor_directory SET authorization_revision=authorization_revision+1 WHERE user_id=?", userId);
    if (action !== "enable") this.store.run("DELETE FROM product_auth_session WHERE user_id=?", userId);
  }
}
