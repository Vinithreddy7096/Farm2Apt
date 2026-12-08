import { expect, test, type Page, type Route } from "@playwright/test";

const resident = { id: 42, roles: ["resident"], scopes: { apartment_ids: [9], supplier_ids: [] } };
const start = new Date(Date.now() + 30 * 3600_000);
const windowFixture = { id: 7, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3 * 3600_000).toISOString(), delivery_fee_paise: 1500 };
const pack = (id: number, productName: string, name: string, price: number, available: number) => ({
  id, product_id: id, product_name: productName, name, description: "", unit: "kg", inventory_quantity: "1.000",
  price_paise: price, price_version: "v" + id, available_packs: available, category: "vegetables",
});
const packs = [pack(1, "Hybrid Farm Tomatoes", "1 kg", 3400, 5), pack(2, "Tender Bhindi", "500 g", 4800, 1)];

function order(id: number, state: string, extra: object = {}) {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const reached = { ready: 1, picked: 2, packed: 3, dispatched: 4, delivered: 5, failed: 5 }[state]!;
  const keys = ["confirmed", "pick", "pack", "dispatch", state === "failed" ? "failed" : "delivered"];
  return {
    id, status: "staged", apartment_id: 9, apartment_name: "My Home Bhooja", window_id: 7,
    starts_at: windowFixture.starts_at, ends_at: windowFixture.ends_at, created_at: at(600), cancelled_at: null,
    subtotal_paise: 11600, delivery_fee_paise: 1500, total_paise: 13100, quote_version: "q",
    items: [
      { pack_id: 1, quantity: 2, product_name: "Hybrid Farm Tomatoes", name: "1 kg", unit: "kg", inventory_quantity: "1.000", price_paise: 3400, price_version: "v1", line_total_paise: 6800 },
      { pack_id: 2, quantity: 2, product_name: "Tender Bhindi", name: "500 g", unit: "kg", inventory_quantity: "0.500", price_paise: 4800, price_version: "v2", line_total_paise: 9600 },
    ],
    preferences: { handover: "lobby", handover_note: "", if_unavailable: "refund" },
    tracking: { state, refund_paise: 0, steps: keys.map((key, index) => ({ key, at: index < reached ? at(500 - index * 60) : null })) },
    ...extra,
  };
}

const orders = [
  order(21, "dispatched", { pickup_pin: "0472" }),
  order(18, "delivered"),
  order(15, "delivered", { tracking: { ...order(15, "delivered").tracking, refund_paise: 4800 } }),
  { ...order(12, "ready"), status: "cancelled", cancelled_at: new Date().toISOString() },
];

async function mockShop(page: Page) {
  const fulfill = (route: Route, json: unknown) => route.fulfill({ json });
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/".length);
    const detail = /^orders\/(\d+)\/$/.exec(path);
    if (detail) return fulfill(route, orders.find((entry) => entry.id === Number(detail[1])));
    switch (path) {
      case "me/": return fulfill(route, resident);
      case "auth/csrf/": return fulfill(route, {});
      case "campaigns/": return fulfill(route, { campaigns: [] });
      case "catalog/": return fulfill(route, { packs });
      case "communities/": return fulfill(route, { communities: [{ id: 9, name: "My Home Bhooja" }] });
      case "communities/9/delivery-windows/": return fulfill(route, { windows: [windowFixture] });
      case "orders/": return fulfill(route, { orders });
      default: return route.fulfill({ status: 404, json: {} });
    }
  });
}

test("residents track orders, show a pickup pass, and reorder a past basket", async ({ page }) => {
  await mockShop(page);
  await page.goto("/workspaces/resident");

  // The shop page keeps a short list of recent orders.
  const recent = page.getByRole("region", { name: "Your orders" });
  await expect(recent.getByRole("listitem", { name: /^Order \d+$/ })).toHaveCount(3);
  await recent.getByRole("button", { name: "See all 4 orders" }).click();

  const lists = page.getByRole("group", { name: "Order lists" }).getByRole("button");
  await expect(lists).toHaveText(["Active (1)", "Past orders (1)", "Cancelled & refunds (2)"]);
  const active = page.getByRole("list", { name: "Active" }).getByRole("listitem", { name: "Order 21" });
  await expect(active.getByText("Out for delivery").first()).toBeVisible();
  await expect(active.getByRole("list", { name: "Delivery progress" }).locator("[aria-current=step]")).toHaveText("Out for delivery");

  await lists.filter({ hasText: "Cancelled & refunds" }).click();
  const closed = page.getByRole("list", { name: "Cancelled & refunds" });
  await expect(closed.getByRole("listitem", { name: "Order 15" }).getByText("₹48.00 refunded")).toBeVisible();
  await expect(closed.getByRole("listitem", { name: "Order 12" }).getByText("Cancelled")).toBeVisible();

  // Tracking shows the five-stage timeline and the pickup pass.
  await lists.filter({ hasText: "Active" }).click();
  await active.getByRole("button", { name: "View order 21" }).click();
  await expect(page.getByRole("heading", { name: "Order #21" })).toBeVisible();
  const timeline = page.getByRole("list", { name: "Delivery progress" });
  await expect(timeline.getByRole("listitem")).toHaveText([/Order confirmed/, /Picked at hub/, /Packed in crate/, /Out for delivery/, /Delivered.*Up next/]);
  const pass = page.getByRole("region", { name: "Delivery pickup pass" });
  await expect(pass.getByLabel("Pickup PIN 0 4 7 2")).toHaveText("0472");
  await expect(pass.getByRole("img", { name: "Pickup QR code for order 21" })).toBeVisible();

  // Reorder brings a past basket back, trimmed to today's stock.
  await page.getByRole("navigation", { name: "Shop sections" }).getByRole("button", { name: "Orders" }).click();
  await lists.filter({ hasText: "Past orders" }).click();
  await page.getByRole("listitem", { name: "Order 18" }).getByRole("button", { name: "Reorder basket" }).click();
  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  await expect(page.getByText("1 item is unavailable or short this week and was left out or reduced.")).toBeVisible();
  const cart = page.getByRole("list", { name: "Items in your cart" });
  await expect(cart.getByLabel("Quantity 2")).toBeVisible();
  await expect(cart.getByLabel("Quantity 1")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});
