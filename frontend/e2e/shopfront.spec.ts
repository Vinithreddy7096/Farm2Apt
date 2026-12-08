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

  // Both packs reach the cart, which still drives checkout.
  await details.getByRole("button", { name: "← Back to produce" }).click();
  const cart = page.getByRole("region", { name: "Your cart" });
  await expect(cart.getByText("Hybrid Farm Tomatoes")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});
