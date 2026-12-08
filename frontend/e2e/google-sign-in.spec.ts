import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { build, preview } from "vite";

test("the Stitch sign-in page sends Google sign-in to the configured Auth0 connection", async ({ page }) => {
  const temp = await realpath(tmpdir());
  const output = await mkdtemp(join(temp, "farm2apt-google-sign-in-"));
  const config = {
    VITE_AUTH0_DOMAIN: "login.example.invalid",
    VITE_AUTH0_CLIENT_ID: "portal-test-client",
    VITE_AUTH0_AUDIENCE: "https://api.example.invalid",
  };
  const original = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  try {
    try {
      Object.assign(process.env, config);
      await build({ build: { outDir: output }, logLevel: "silent" });
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }

    const server = await preview({ build: { outDir: output }, preview: { host: "127.0.0.1", port: 0 } });
    try {
      const address = server.httpServer.address();
      if (!address || typeof address === "string") throw new Error("Sign-in preview did not bind to a port.");
      const base = "http://127.0.0.1:" + address.port;
      const signedIn = { id: 1, roles: [], scopes: { apartment_ids: [], supplier_ids: [] } };
      await page.route("**/api/v1/me/", (route) => route.fulfill({ json: signedIn }));
      await page.goto(base + "/workspaces/procurement");
      await expect(page.getByRole("heading", { name: "No workspace assigned" })).toBeVisible();
      await page.getByRole("link", { name: "Farm2Apartment", exact: true }).click();
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading", { name: "Farm fresh. Community powered." })).toBeVisible();
      await page.unroute("**/api/v1/me/");
      await page.route("**/api/v1/me/", (route) => route.fulfill({ status: 403 }));
      await page.route("https://login.example.invalid/**", (route) => route.fulfill({ body: "Auth0 test page" }));
      await page.goto(base + "/workspaces/procurement");
      await expect(page.getByRole("heading", { name: "Sign in to Procurement", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Create account", exact: true })).toHaveCount(0);

      const googleButton = page.getByRole("button", { name: "Continue with Google", exact: true });
      await expect(googleButton).toBeVisible();
      const authorization = page.waitForRequest("https://login.example.invalid/authorize?**");
      await googleButton.click();
      const params = new URL((await authorization).url()).searchParams;
      expect(params.get("connection")).toBe("google-oauth2");
      expect(params.get("redirect_uri")).toBe(base);
      expect(params.get("code_challenge_method")).toBe("S256");
    } finally {
      await new Promise<void>((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    if (dirname(await realpath(output)) === temp) await rm(output, { recursive: true, force: true });
  }
});
