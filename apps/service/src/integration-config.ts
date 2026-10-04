import { readFileSync, statSync } from "node:fs";
import { z } from "zod";
import { connectionNamespaceSchema } from "@airline/contracts";
import type { IntegrationProfile } from "./integrations/runtime.js";

const identifier = z.string().min(1).max(160);
const profileSchema = z
  .strictObject({
    id: identifier,
    label: z.string().min(1).max(120),
    namespace: connectionNamespaceSchema,
    tenantIds: z.array(identifier).min(1).max(100),
    baseUrl: z.url().refine((value) => {
      const url = new URL(value);
      return (
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    }),
    secretRef: identifier,
    secrets: z.record(identifier, z.string().min(1).max(4096)),
    capabilities: z.array(identifier).min(1).max(20),
    airlines: z.array(identifier).min(1).max(50),
    stations: z.array(identifier).min(1).max(50),
    timeoutMs: z.number().int().min(100).max(30000).optional(),
    pollIntervalMs: z.number().int().min(100).max(60000).optional(),
    maxRequestsPerMinute: z.number().int().min(1).max(10000).optional(),
  })
  .refine((profile) => Object.hasOwn(profile.secrets, profile.secretRef));

export function loadIntegrationProfiles(
  path: string | undefined,
): IntegrationProfile[] {
  if (!path) return [];
  try {
    if (statSync(path).size > 262144)
      throw new Error("Configuration is too large.");
    const profiles = z
      .array(profileSchema)
      .max(50)
      .parse(JSON.parse(readFileSync(path, "utf8")));
    if (new Set(profiles.map((profile) => profile.id)).size !== profiles.length)
      throw new Error("Duplicate profile identity.");
    return profiles;
  } catch {
    throw new Error(
      "Approved source configuration is invalid. Check the protected profiles file, required tenant grants, namespaces, and credential references.",
    );
  }
}
