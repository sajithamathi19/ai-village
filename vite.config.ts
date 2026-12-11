/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// dev: Vite serves the game with hot reload and forwards the WebSocket and API to `wrangler dev`
export default defineConfig({
  define: { __BUILD__: JSON.stringify(process.env.BUILD_ID ?? "dev") },
  test: { include: ["tests/**/*.test.ts"] },   // tests/e2e/*.spec.ts run in Playwright, not Vitest
  server: {
    proxy: {
      "/ws": { target: "ws://localhost:8787", ws: true },
      "/api": "http://localhost:8787",
    },
  },
});
