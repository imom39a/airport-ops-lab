import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
export async function serveCatalog() {
  const root = resolve("packages/ui/storybook-static");
  const server = createServer(async (req, res) => {
    const path = resolve(root, "." + new URL(req.url ?? "/", "http://catalog.invalid").pathname);
    try {
      if (!path.startsWith(root + "/")) throw new Error("Outside catalog.");
      const bytes = await readFile(path);
      res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" } as Record<string, string>)[extname(path)] ?? "application/octet-stream" });
      res.end(bytes);
    } catch { res.writeHead(404); res.end("Catalog resource not found."); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const close = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); };
  const address = server.address();
  if (!address || typeof address === "string") { await close(); throw new Error("No catalog address."); }
  return { origin: `http://127.0.0.1:${address.port}`, close };
}

