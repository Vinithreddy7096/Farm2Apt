import { expect, test, type Page, type Route } from "@playwright/test";

const resident = { id: 42, roles: ["resident"], scopes: { apartment_ids: [9], supplier_ids: [] } };
const apartment = { id: 9, name: "My Home Bhooja" };
const start = new Date(Date.now() + 30 * 3600_000);
const windowFixture = {
  id: 7, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3 * 3600_000).toISOString(), delivery_fee_paise: 1500,
};

function pack(id: number, product: number, productName: string, name: string, price: number, extra: object = {}) {
  return {
    id, product_id: product, product_name: productName, name, description: "", unit: "kg", inventory_quantity: "1.000",
    price_paise: price, price_version: "v" + id, available_packs: 6, category: "vegetables", organic: false, grade: "",
    origin: "", distance_km: null, storage_tip: "", image_url: "", mrp_paise: null, ...extra,
  };
}

const packs = [
  pack(1, 10, "Hybrid Farm Tomatoes", "500 g", 1800, { origin: "Zaheerabad", distance_km: 38, grade: "A", mrp_paise: 2400,
    storage_tip: "Keep in a cool dry place, refrigerate after 2 days." }),
  pack(2, 10, "Hybrid Farm Tomatoes", "1 kg", 3400, { origin: "Zaheerabad", distance_km: 38, grade: "A", mrp_paise: 4600 }),
  pack(3, 11, "Red Onions", "1 kg", 4200, { origin: "Siddipet" }),
  pack(4, 12, "Organic Palak", "1 bunch", 2500, { category: "leafy", organic: true, origin: "Shamshabad" }),
  pack(5, 13, "Baby Corn", "250 g", 3000, { available_packs: 0 }),
];

const quote = {
  apartment_id: 9, apartment_name: apartment.name, window_id: 7, starts_at: windowFixture.starts_at, ends_at: windowFixture.ends_at,
  quote_version: "a".repeat(64), subtotal_paise: 1800, delivery_fee_paise: 1500, total_paise: 3300,
  items: [{ pack_id: 1, quantity: 1, product_name: "Hybrid Farm Tomatoes", name: "500 g", price_paise: 1800, price_version: "v1", line_total_paise: 1800 }],
};
let placed: unknown;

async function mockShop(page: Page) {
  const fulfill = (route: Route, json: unknown) => route.fulfill({ json });
  await page.context().addCookies([{ name: "csrftoken", value: "shop-test-token", url: new URL("/", test.info().project.use.baseURL).origin }]);
  await page.route("**/api/v1/**", (route) => {
    switch (new URL(route.request().url()).pathname.slice("/api/v1/".length)) {
      case "me/": return fulfill(route, resident);
      case "auth/csrf/": return fulfill(route, {});
      case "campaigns/": return fulfill(route, { campaigns: [] });
      case "catalog/": return fulfill(route, { packs });
      case "communities/": return fulfill(route, { communities: [apartment] });
      case "communities/9/delivery-windows/": return fulfill(route, { windows: [windowFixture] });
      case "orders/": return fulfill(route, { orders: [] });
      case "checkout/quote/": return fulfill(route, quote);
      case "checkout/":
        placed = route.request().postDataJSON();
        return fulfill(route, { ...quote, id: 31, status: "staged", created_at: new Date().toISOString(), cancelled_at: null,
          preferences: { handover: "lobby", handover_note: "MyGate 4821", if_unavailable: "call" } });
      default: return route.fulfill({ status: 404, json: {} });
    }
  });
}

test("residents browse the shopfront by category and pick a pack size on the product page", async ({ page }) => {
  await mockShop(page);
  await page.goto("/workspaces/resident");

  // The delivery card leads with the next slot and the order cutoff.
  await expect(page.getByText("Delivering to")).toContainText("My Home Bhooja");
  await expect(page.getByText("Next scheduled delivery")).toBeVisible();
  await expect(page.getByText(/Order closes in (1d 6h|1d 5h|30h|29h)/)).toBeVisible();

  // One card per product, led by its cheapest pack, with origin and MRP savings.
  const produce = page.getByRole("region", { name: "This week’s fresh produce" });
  const tomatoCard = produce.getByRole("listitem").filter({ hasText: "Hybrid Farm Tomatoes" });
  await expect(tomatoCard).toHaveCount(1);
  await expect(tomatoCard.getByText("Zaheerabad")).toBeVisible();
  await expect(tomatoCard.getByText("Save 25%")).toBeVisible();
  await expect(produce.getByRole("listitem").filter({ hasText: "Baby Corn" }).getByText("Sold out")).toBeVisible();

  // Category chips only list categories that have produce.
  const chips = page.getByRole("group", { name: "Categories" }).getByRole("button");
  await expect(chips).toHaveText(["All", "Vegetables", "Leafy Greens"]);
  await chips.filter({ hasText: "Leafy Greens" }).click();
  await expect(produce.getByRole("heading", { level: 3 })).toHaveText(["Organic Palak"]);
  await chips.filter({ hasText: "All" }).click();

  // Adding from a card turns its button into a stepper without renaming it.
  await page.getByRole("button", { name: "Add 500 g of Hybrid Farm Tomatoes" }).click();
  await expect(tomatoCard.getByLabel("1 in cart")).toBeVisible();
  await page.getByRole("button", { name: "Add 500 g of Hybrid Farm Tomatoes" }).click();
  await expect(tomatoCard.getByLabel("2 in cart")).toBeVisible();
  await page.getByRole("button", { name: "Decrease 500 g of Hybrid Farm Tomatoes" }).click();
  await expect(tomatoCard.getByLabel("1 in cart")).toBeVisible();

  // The product page offers every pack size, sourcing, storage and related produce.
  await produce.getByRole("button", { name: "Hybrid Farm Tomatoes", exact: true }).click();
  const details = page.getByRole("article", { name: "Hybrid Farm Tomatoes" });
  await expect(details.getByRole("heading", { name: "Hybrid Farm Tomatoes", level: 2 })).toBeFocused();
  await expect(details.getByText("Zaheerabad · 38 km from your city")).toBeVisible();
  await expect(details.getByText("Keep in a cool dry place, refrigerate after 2 days.")).toBeVisible();
  await details.getByRole("radio", { name: "1 kg – ₹34.00" }).check();
  await expect(details.getByText("Save 26%")).toBeVisible();
  await details.getByRole("button", { name: "Add 1 kg of Hybrid Farm Tomatoes" }).click();
  await expect(details.getByText("₹34.00 in your cart")).toBeVisible();
  await expect(details.getByRole("region", { name: "Related produce" }).getByRole("heading", { name: "Red Onions" })).toBeVisible();

  // Both packs reach the cart page, then checkout records delivery preferences.
  await details.getByRole("button", { name: "← Back to produce" }).click();
  await page.getByRole("button", { name: "View cart" }).click();
  const cart = page.getByRole("list", { name: "Items in your cart" });
  await expect(cart.getByText("Hybrid Farm Tomatoes")).toHaveCount(2);
  await expect(page.getByRole("navigation", { name: "Shop sections" }).getByRole("button", { name: /^Cart/ })).toContainText("2");
  await cart.getByRole("button", { name: "Remove Hybrid Farm Tomatoes 1 kg from cart" }).click();
  await expect(cart.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Proceed to checkout" }).click();
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await page.getByRole("radio", { name: /Tower lobby crate/ }).check();
  await page.getByLabel("Gate pass or security note (optional)").fill("MyGate 4821");
  await page.getByRole("radio", { name: /Call me first/ }).check();
  await page.getByLabel("Delivery window").selectOption(String(windowFixture.id));
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByRole("heading", { name: "Review your order" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Delivery preferences" })).toContainText("Tower lobby crate · MyGate 4821");
  await page.getByRole("button", { name: "Place staged order" }).click();
  await expect.poll(() => placed).toMatchObject({ handover: "lobby", handover_note: "MyGate 4821", if_unavailable: "call" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});
