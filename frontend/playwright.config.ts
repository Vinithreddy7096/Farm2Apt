import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:5173";
const remote = !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname);

export default defineConfig({
  testDir: "./e2e",
  timeout: remote ? 60_000 : 30_000,
  expect: { timeout: remote ? 20_000 : 5_000 },
  use: {
    ...devices["Pixel 7"],
    baseURL,
    trace: remote ? "off" : "retain-on-failure",
  },
});
