import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  use: {
    ...devices["Pixel 7"],
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:5173",
    trace: process.env.PLAYWRIGHT_BASE_URL ? "off" : "retain-on-failure",
  },
});
