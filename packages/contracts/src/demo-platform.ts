import { z } from "zod";
import { productBootstrapSchema, productModuleAdmissionSchema, productWorkspaceSchema, type ProductBootstrap } from "./product-platform.js";

export const demoWorkspaceSchema = productWorkspaceSchema.extend({ role: z.enum(["visitor-agent", "observer", "airport-agent", "facilitator", "administrator"]) });
export const demoBootstrapSchema = productBootstrapSchema.extend({
  realm: z.literal("demo"), identity: z.strictObject({ actorId: z.string().min(1).max(160), name: z.string() }), staff: z.boolean(),
  tenants: z.array(z.strictObject({ id: z.string().min(1).max(160), name: z.string(), role: z.enum(["visitor", "member", "tenant-admin"]) })),
  workspaces: z.array(demoWorkspaceSchema),
});
export const demoModuleAdmissionSchema = productModuleAdmissionSchema.extend({ workspace: demoWorkspaceSchema });
/** The deliberately selected demo credential is presented without a named account. */
export type DemoBootstrap = z.infer<typeof demoBootstrapSchema>;
export type PlatformBootstrap = ProductBootstrap | DemoBootstrap;
