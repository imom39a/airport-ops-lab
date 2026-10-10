import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { extname } from "node:path";
const serviceOrigin = `http://127.0.0.1:${process.env.OPS_PORT ?? "4318"}`;
export default defineConfig({
  appType: "mpa",
  plugins: [react(), {
    name: "workstation-document-routes",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const pathname = new URL(req.url ?? "/", "http://dev.invalid").pathname;
        if (["GET", "HEAD"].includes(req.method ?? "") && !extname(pathname) && !/^\/(?:@|src\/|node_modules\/|api\/|health|app(?:\/|$))/.test(pathname)) req.url = "/index.html";
        next();
      });
    },
  }],
  server: {
    proxy: {
      "^/app(?:/|$)": { target: `http://127.0.0.1:${process.env.OPS_PLATFORM_UI_PORT ?? "4319"}`, ws: true },
      "/api": { target: serviceOrigin, ws: true },
      "/health": serviceOrigin,
    },
  },
});
