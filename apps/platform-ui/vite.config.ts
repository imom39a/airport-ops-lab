import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { extname } from "node:path";

export default defineConfig({
  base: "/app/",
  appType: "mpa",
  plugins: [react(), tailwindcss(), {
    name: "platform-document-routes",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url ?? "/", "http://dev.invalid").pathname;
        if (pathname === "/" && ["GET", "HEAD"].includes(req.method ?? "")) {
          res.writeHead(302, { Location: "/app/" + new URL(req.url ?? "/", "http://dev.invalid").search, "Cache-Control": "no-store" });
          res.end();
          return;
        }
        const local = pathname === "/app" ? "/" : pathname.startsWith("/app/") ? pathname.slice(4) : pathname;
        // Rewrite document routes only. Vite's ordinary 404 then handles missing
        // files instead of returning the SPA document for an asset request.
        if ((pathname === "/app" || pathname.startsWith("/app/")) && ["GET", "HEAD"].includes(req.method ?? "") && !extname(local) && !/^\/(?:@|assets(?:\/|$)|src\/|node_modules\/|api\/|health)/.test(local)) req.url = "/app/index.html";
        next();
      });
    },
  }],
  build: {
    rolldownOptions: {
      onLog(level, log, handler) {
        // This application is entirely client rendered. Radix's RSC marker has
        // no server/client boundary to preserve here; retain every other warning.
        if (log.code === "MODULE_LEVEL_DIRECTIVE" && log.message.includes("use client") && log.message.includes("@radix-ui")) return;
        handler(level, log);
      },
    },
  },
  server: {
    hmr: { path: "hmr", clientPort: Number(process.env.OPS_UI_PORT ?? "4317") },
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.OPS_PORT ?? "4318"}`, ws: true },
      "/health": `http://127.0.0.1:${process.env.OPS_PORT ?? "4318"}`,
    },
  },
});
