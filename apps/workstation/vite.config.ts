import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
const serviceOrigin = `http://127.0.0.1:${process.env.OPS_PORT ?? "4318"}`;
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target: serviceOrigin, ws: true },
      "/health": serviceOrigin,
    },
  },
});
