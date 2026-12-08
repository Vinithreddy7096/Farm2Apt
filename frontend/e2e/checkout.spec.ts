import { expect, test, type Page, type Route } from "@playwright/test";

const startsAt = "2027-01-06T10:30:00Z";
const endsAt = "2027-01-06T11:30:00Z";
const resident = { id: 42, roles: ["resident"], scopes: { apartment_ids: [9], supplier_ids: [] } };
const apartment = { id: 9, name: "Gulmohar Residency" };
const windowFixture = { id: 7, starts_at: startsAt, ends_at: endsAt, delivery_fee_paise: 600 };
const orderRequest = { apartment_id: apartment.id, window_id: windowFixture.id, items: [{ pack_id: 3, quantity: 1 }] };

function quote(price: number, version: string) {
  return {
    apartment_id: apartment.id,
    apartment_name: apartment.name,
    window_id: windowFixture.id,
    starts_at: startsAt,
    ends_at: endsAt,
    quote_version: version,
    items: [
      { pack_id: 3, quantity: 1, product_name: "Farm tomatoes", name: "500 g pack", price_paise: price, price_version: version, line_total_paise: price },
    ],
    subtotal_paise: price,
    delivery_fee_paise: windowFixture.delivery_fee_paise,
    total_paise: price + windowFixture.delivery_fee_paise,
  };
}

const initial = quote(4500, "initial");
const revised = quote(5050, "revised");
const order = { ...revised, id: 19, status: "staged", created_at: "2027-01-05T09:30:00Z", cancelled_at: null };

async function mockShop(page: Page, submit: (route: Route) => Promise<void>) {
  let signedIn = true;
  const fulfill = (route: Route, json: unknown, status = 200) => route.fulfill({ json, status });
  await page.context().addCookies([{ name: "csrftoken", value: "checkout-test-token", url: new URL("/", test.info().project.use.baseURL).origin }]);
  await page.route("**/api/v1/**", (route) => {
    const resource = new URL(route.request().url()).pathname.slice("/api/v1/".length);
    switch (resource) {
      case "me/": return signedIn ? fulfill(route, resident) : fulfill(route, {}, 403);
      case "auth/csrf/": return fulfill(route, {});
      case "auth/logout/":
        signedIn = false;
        return fulfill(route, {});
      case "catalog/": return fulfill(route, {
        packs: [
          { id: 3, product_name: "Farm tomatoes", name: "500 g pack", description: "Vine-ripened tomatoes", unit: "kg", inventory_quantity: "0.500", price_paise: 4500, price_version: "initial", available_packs: 5 },
          { id: 4, product_name: "Tender okra", name: "250 g pack", description: "", unit: "kg", inventory_quantity: "0.250", price_paise: 2900, price_version: "initial", available_packs: 0 },
        ],
      });
      case "communities/": return fulfill(route, { communities: [apartment] });
      case "communities/9/delivery-windows/": return fulfill(route, { windows: [windowFixture] });
      case "checkout/quote/":
        expect(route.request().postDataJSON()).toEqual(orderRequest);
        return fulfill(route, initial);
      case "checkout/": return submit(route);
      case "orders/": return fulfill(route, { orders: [order] });
      case "orders/19/": return fulfill(route, order);
      default: return route.continue();
    }
  });
}

async function reviewTomatoes(page: Page) {
  await page.goto("/?sign-in");
  await expect(page.getByRole("heading", { name: "Resident workspace" })).toBeVisible();
  await expect(page.getByText("Sold out", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add 500 g pack of Farm tomatoes" }).click();
  await page.getByRole("button", { name: "View cart" }).click();
  await page.getByRole("button", { name: "Proceed to checkout" }).click();
  await page.getByLabel("Delivery window").selectOption(String(windowFixture.id));
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByRole("heading", { name: "Review your order" })).toBeVisible();
}

test("resident reconfirms a changed price and safely retries a lost placement response", async ({ page, context }) => {
  const requests: Array<{ quote_version: string; request_key: string }> = [];
  await mockShop(page, async (route) => {
    const payload = route.request().postDataJSON();
    requests.push(payload);
    if (requests.length === 1) {
      await route.fulfill({ status: 409, json: { code: "quote_changed", detail: "Price changed.", quote: revised } });
    } else if (requests.length === 2) {
      await context.setOffline(true);
      await route.abort("internetdisconnected");
    } else {
      await route.fulfill({ json: order });
    }
  });
  await reviewTomatoes(page);
  await expect(page.getByText("₹51.00", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Place staged order" }).click();
  await expect(page.getByText("Price changed.", { exact: true })).toBeVisible();
  await expect(page.getByText("₹56.50", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Place staged order" }).click();
  await expect(page.getByText("We could not confirm whether your order was placed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry same order" })).toBeDisabled();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Retry same order" }).click();
  await expect(page.getByRole("heading", { name: "Order #19" })).toBeVisible();
  await expect(page.getByText("No payment collected.", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(3);
  expect(requests[0].quote_version).toBe("initial");
  expect(requests[1].quote_version).toBe("revised");
  expect(requests[1].request_key).not.toBe(requests[0].request_key);
  expect(requests[2]).toEqual(requests[1]);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Order #19" })).toHaveCount(0);
});

test("an unavailable slot sends the resident back to select a new window", async ({ page }) => {
  await mockShop(page, (route) => route.fulfill({ status: 409, json: { code: "window_unavailable", detail: "This delivery window is no longer available." } }));
  await reviewTomatoes(page);
  await page.getByRole("button", { name: "Place staged order" }).click();
  await expect(page.getByText("This delivery window is no longer available.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Delivery window")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Review order" })).toBeDisabled();
});

test("after reloading an uncertain checkout, the resident checks order history first", async ({ page }) => {
  await mockShop(page, (route) => route.abort("failed"));
  await reviewTomatoes(page);
  await page.getByRole("button", { name: "Place staged order" }).click();
  await expect(page.getByRole("button", { name: "Retry same order" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Check your orders first" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your orders" }).getByText("Order #19", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add 500 g pack of Farm tomatoes" })).toBeDisabled();
  await page.getByRole("button", { name: "I checked my orders" }).click();
  await expect(page.getByRole("button", { name: "Add 500 g pack of Farm tomatoes" })).toBeEnabled();
});

test("installable production shell reveals no resident information offline", async ({ page, context }) => {
  const { build, preview } = await import("vite");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const outDir = await mkdtemp(join(tmpdir(), "farm2apt-pwa-"));
  const values = {
    VITE_AUTH0_DOMAIN: "auth.example.invalid",
    VITE_AUTH0_CLIENT_ID: "pwa-installability-test",
    VITE_AUTH0_AUDIENCE: "https://api.example.invalid",
  };
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, values);
    await build({ build: { outDir }, logLevel: "silent" });
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  const server = await preview({ build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
  const listen = server.httpServer.address();
  if (!listen || typeof listen === "string") throw new Error("Preview did not bind to a port.");
  const base = "http://127.0.0.1:" + listen.port;
  try {
    await mockShop(page, (route) => route.abort());
    await page.goto(base + "/workspaces/resident");
    await expect(page.getByText("Gulmohar Residency", { exact: true }).first()).toBeAttached();
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
    const cdp = await context.newCDPSession(page);
    const installability = await cdp.send("Page.getInstallabilityErrors");
    expect(installability.installabilityErrors).toEqual([]);
    const cachedPaths = await page.evaluate(async () => {
      const names = await caches.keys();
      const entries = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
      return entries.flat().map((entry) => new URL(entry.url).pathname);
    });
    expect(cachedPaths).toContain("/");
    expect(cachedPaths.some((path) => path.startsWith("/api/"))).toBe(false);

    await page.unroute("**/api/v1/**");
    await new Promise<void>((resolve, reject) => {
      server.httpServer.close((error) => error ? reject(error) : resolve());
      if ("closeAllConnections" in server.httpServer) server.httpServer.closeAllConnections();
    });
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Farm fresh. Community powered." })).toBeVisible();
    await expect(page.getByText("You’re offline. Connect to sign in or submit an order.", { exact: true })).toBeVisible();
    await expect(page.getByText("Gulmohar Residency", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Your orders" })).toHaveCount(0);
    await expect(page.getByText("Farm tomatoes", { exact: true })).toHaveCount(0);
  } finally {
    if (server.httpServer.listening) {
      await new Promise<void>((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
    await rm(outDir, { recursive: true, force: true });
  }
});
