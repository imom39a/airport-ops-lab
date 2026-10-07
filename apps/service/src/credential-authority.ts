import type { IncomingMessage } from "node:http";
import { z } from "zod";
import { digest, HttpError } from "./auth.js";
import type { Store } from "./store.js";
import type { TenantSession } from "./tenancy.js";
import { ProductIdentity, type ProductPrincipal } from "./product-identity.js";

const referenceSchema = z.strictObject({
  realm: z.enum(["legacy", "product"]), actorId: z.string().min(1).max(160), id: z.string().min(1).max(200),
});
/** Internal admission pointer. Never a bearer token or an HTTP authentication input. */
export type CredentialReference = z.infer<typeof referenceSchema>;
export type ProductCredentialReference = CredentialReference & { realm: "product" };
export interface LegacySession extends TenantSession { csrf: string; expires: number; token_hash: string }
export interface CredentialAuthority {
  readonly reference: Readonly<CredentialReference>;
  current(): TenantSession;
  assertMutation(request: IncomingMessage): void;
}

/** Strict realm adapters retain the admitted credential across every application await. */
export class CredentialAuthorities {
  constructor(
    private readonly store: Store,
    private readonly identity: ProductIdentity | undefined,
    private readonly origin: string,
    private readonly now: () => number,
  ) {}

  legacySession(request: IncomingMessage): LegacySession | undefined {
    const token = request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith("ops_session="))?.slice(12);
    if (!token) return undefined;
    const session = this.store.get<LegacySession>("SELECT * FROM sessions WHERE token_hash=?", digest(token));
    return session && session.expires > this.now() ? session : undefined;
  }

  legacy(session: LegacySession): CredentialAuthority {
    const reference = Object.freeze({ realm: "legacy" as const, actorId: session.actor_id, id: session.token_hash });
    const current = () => {
      const live = this.store.get<LegacySession>("SELECT * FROM sessions WHERE token_hash=? AND actor_id=?", reference.id, reference.actorId);
      if (!live || live.expires <= this.now()) throw new HttpError(401, "SESSION_REQUIRED", "Your workstation session ended. Open a new session.");
      return live;
    };
    current();
    return this.hold(reference, current, () => current().csrf);
  }

  async product(request: IncomingMessage): Promise<CredentialAuthority> {
    const identity = this.requireProduct();
    return this.productPrincipal(identity, await identity.admit(request));
  }

  /**
   * Restore only a pointer saved by application admission. Workers still apply
   * current scope, ownership and mandatory facts; a different device is never selected.
   * This method must not be mounted as an authenticate-by-reference HTTP route.
   */
  restore(saved: CredentialReference): CredentialAuthority {
    const reference = referenceSchema.parse(saved);
    if (reference.realm === "product") {
      const identity = this.requireProduct();
      return this.productPrincipal(identity, identity.restore({ ...reference, realm: "product" }));
    }
    const session = this.store.get<LegacySession>("SELECT * FROM sessions WHERE token_hash=? AND actor_id=?", reference.id, reference.actorId);
    if (!session) throw new HttpError(401, "SESSION_REQUIRED", "The original workstation credential ended.");
    return this.legacy(session);
  }

  private requireProduct() {
    if (!this.identity) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
    return this.identity;
  }
  private productPrincipal(identity: ProductIdentity, principal: ProductPrincipal) {
    return this.hold(identity.reference(principal), () => identity.assertCurrent(principal), () => identity.view(principal).csrfToken);
  }
  private hold(reference: Readonly<CredentialReference>, current: () => TenantSession, csrf: () => string): CredentialAuthority {
    return Object.freeze({
      reference,
      current,
      assertMutation: (request: IncomingMessage) => {
        current();
        if (request.headers.origin !== this.origin) throw new HttpError(403, "ORIGIN_REJECTED", "Use the configured application origin.");
        if (request.headers["x-csrf-token"] !== csrf()) throw new HttpError(403, "CSRF_REJECTED", "Refresh the session before continuing.");
      },
    });
  }
}
