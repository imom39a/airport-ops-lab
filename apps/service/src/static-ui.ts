import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve } from "node:path";
import { HttpError } from "./auth.js";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

/** Each application owns its document, assets and SPA fallback. */
export function serveUi(req: IncomingMessage, res: ServerResponse, pathname: string, directories: { legacy?: string; platform?: string }) {
  if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(404, "NOT_FOUND", "This UI resource is not available.");
  const platform = pathname === "/app" || pathname.startsWith("/app/");
  const directory = resolve(platform ? directories.platform ?? "apps/platform-ui/dist" : directories.legacy ?? "apps/workstation/dist");
  const relative = platform ? pathname.slice(4) || "/" : pathname;
  let decoded: string;
  try { decoded = decodeURIComponent(relative); }
  catch { throw new HttpError(400, "INVALID_PATH", "This UI resource path is invalid."); }
  const candidate = resolve(directory, `.${decoded}`);
  if (candidate !== directory && !candidate.startsWith(directory + "/")) throw new HttpError(404, "NOT_FOUND", "This UI resource is not available.");
  const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
  const asset = decoded.startsWith("/assets/") || Boolean(extname(decoded));
  const file = isFile(candidate) ? candidate : asset ? undefined : resolve(directory, "index.html");
  if (!file || !isFile(file)) throw new HttpError(404, "NOT_FOUND", asset ? "This UI asset is not available." : "This application build is not available.");
  res.writeHead(200, {
    "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
    "Cache-Control": extname(file) === ".html" ? "no-store" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : readFileSync(file));
}
