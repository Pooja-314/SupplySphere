import { defineConfig, devices } from "@playwright/test";

// Boots the real stack (API + analytics + static web) against the seeded test database.
const api = process.env.E2E_API_URL || "http://localhost:4000";
export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: "http://localhost:3000", trace: "retain-on-failure", screenshot: "only-on-failure", ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined },
  webServer: process.env.E2E_NO_SERVER ? undefined : [
    { command: "npx tsx src/server.ts", cwd: "../api", url: `${api}/ready`, reuseExistingServer: true, timeout: 60_000 },
    { command: "python3 -m uvicorn app.main:app --port 8000", cwd: "../../services/analytics", url: "http://localhost:8000/ready", reuseExistingServer: true, timeout: 60_000 },
    { command: "npx serve out -l 3000", url: "http://localhost:3000/login/", reuseExistingServer: true, timeout: 60_000 },
  ],
});
