import { defineConfig, devices } from "@playwright/test";

const remote = Boolean(process.env.PLAYWRIGHT_BASE_URL);

export default defineConfig({
  testDir: "./e2e",
  timeout: remote ? 60_000 : 30_000,
  expect: { timeout: remote ? 20_000 : 5_000 },
  use: {
    ...devices["Pixel 7"],
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:5173",
    trace: remote ? "off" : "retain-on-failure",
  },
});
