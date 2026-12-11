import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// End-to-end: the real Worker + Durable Object + SQLite (wrangler dev, local, no account), mock villagers,
// a fresh state directory every run. Uses the installed Chrome locally; CI installs Chromium.
const PORT = 8788;
// state lives outside the project: wrangler dev restarts the Worker when files inside the project change
const STATE = join(tmpdir(), "ai-village-e2e");
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  workers: 1,                  // one shared village: tests run one after another
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure",
         ...(process.env.CI ? {} : { channel: "chrome" }) },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 800 } }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `VITE_E2E=1 npx vite build && rm -rf ${STATE} && npx wrangler dev --port ${PORT} --var MOCK_AI:1 --persist-to ${STATE}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
