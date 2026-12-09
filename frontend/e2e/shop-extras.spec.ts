import { expect, test, type Page, type Route } from "@playwright/test";

const resident = { id: 42, roles: ["resident"], scopes: { apartment_ids: [9], supplier_ids: [] } };
const start = new Date(Date.now() + 30 * 3600_000);
const windowFixture = {
  id: 7, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3 * 3600_000).toISOString(), delivery_fee_paise: 1500,
};
const packs = [
  {
    id: 1, product_id: 10, product_name: "Hybrid Farm Tomatoes", name: "500 g", description: "", unit: "kg", inventory_quantity: "1.000",
    price_paise: 1800, price_version: "v1", available_packs: 6, category: "vegetables", organic: false, grade: "A",
    origin: "Zaheerabad", distance_km: 38, storage_tip: "", image_url: "", mrp_paise: null,
  },
  {
    id: 4, product_id: 12, product_name: "Organic Palak", name: "1 bunch", description: "", unit: "kg", inventory_quantity: "1.000",
    price_paise: 2500, price_version: "v4", available_packs: 6, category: "leafy", organic: true, grade: "",
    origin: "Shamshabad", distance_km: null, storage_tip: "", image_url: "", mrp_paise: null,
  },
];

test.use({ viewport: { width: 1280, height: 900 } });

async function mockShop(page: Page) {
  const favourites = new Set<number>();
  const baskets: object[] = [];
  const tickets: object[] = [];
  const fulfill = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json });
  await page.context().addCookies([{ name: "csrftoken", value: "shop-test-token", url: new URL("/", test.info().project.use.baseURL).origin }]);
  await page.route("**/api/v1/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice("/api/v1/".length);
    const favourite = /^favorites\/(\d+)\/$/.exec(path);
    if (favourite && request.method() === "DELETE") {
      favourites.delete(Number(favourite[1]));
      return route.fulfill({ status: 204 });
    }
    switch (path) {
      case "me/": return fulfill(route, resident);
      case "auth/csrf/": return fulfill(route, {});
      case "campaigns/": return fulfill(route, { campaigns: [] });
      case "catalog/": return fulfill(route, { packs });
      case "communities/": return fulfill(route, { communities: [{ id: 9, name: "My Home Bhooja" }] });
      case "communities/9/delivery-windows/": return fulfill(route, { windows: [windowFixture] });
      case "orders/": return fulfill(route, { orders: [] });
      case "account/": return fulfill(route, {
        username: "ananya", name: "Ananya Reddy", email: "", member_since: "2026-03-01T00:00:00Z", orders: 0, favorites: 0, baskets: 0,
        homes: [{ apartment_id: 9, name: "My Home Bhooja", locality: "Gachibowli", city: "Hyderabad", tower: "B", flat_number: "1204" }],
      });
      case "favorites/":
        if (request.method() === "POST") {
          favourites.add(request.postDataJSON().product_id);
          return fulfill(route, { product_id: request.postDataJSON().product_id }, 201);
        }
        return fulfill(route, { favorites: [...favourites] });
      case "baskets/":
        if (request.method() === "POST") {
          const body = request.postDataJSON();
          const basket = {
            id: baskets.length + 1, name: body.name, active: true, apartment_id: 9, apartment_name: "My Home Bhooja",
            items: body.items.map((item: { pack_id: number; quantity: number }) => {
              const pack = packs.find((entry) => entry.id === item.pack_id)!;
              return { ...item, product_name: pack.product_name, name: pack.name, price_paise: pack.price_paise, available: true };
            }),
            estimated_total_paise: 3600, updated_at: new Date().toISOString(),
          };
          baskets.unshift(basket);
          return fulfill(route, basket, 201);
        }
        return fulfill(route, { baskets });
      case "support/tickets/":
        if (request.method() === "POST") {
          const body = request.postDataJSON();
          const now = new Date().toISOString();
          const ticket = { id: 5, order_id: null, status: "open", response: "", created_at: now, updated_at: now, resolved_at: null, ...body };
          tickets.unshift(ticket);
          return fulfill(route, ticket, 201);
        }
        return fulfill(route, { tickets });
      default: return route.fulfill({ status: 404, json: {} });
    }
  });
}

test("residents keep favourites, refill a weekly basket and raise a support request", async ({ page }) => {
  await mockShop(page);
  await page.goto("/workspaces/resident");
  const nav = page.getByRole("navigation", { name: "Shop sections" });
  const produce = page.getByRole("region", { name: "This week’s fresh produce" });

  // Favourites: the heart toggles and the product shows on the Favourites page.
  await produce.getByRole("button", { name: "Save Organic Palak to favourites" }).click();
  await expect(produce.getByRole("button", { name: "Remove Organic Palak from favourites" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Your favourites" }).getByText("Organic Palak")).toBeVisible();

  // Filters narrow the catalog without touching the category rail.
  await page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Organic" }).click();
  await expect(produce.getByRole("heading", { level: 3 })).toHaveText(["Organic Palak"]);
  await page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Organic" }).click();

  // A cart saved as a weekly basket comes back in one tap after the cart is cleared.
  await page.getByRole("button", { name: "Add 500 g of Hybrid Farm Tomatoes" }).click();
  await page.getByRole("button", { name: "Add 500 g of Hybrid Farm Tomatoes" }).click();
  await nav.getByRole("button", { name: /^Cart/ }).click();
  await page.getByLabel("Save as weekly basket").fill("Saturday essentials");
  await page.getByRole("button", { name: "Save basket" }).click();
  await expect(page.getByText("Saved “Saturday essentials”. Find it under Favourites.")).toBeVisible();
  await page.getByRole("button", { name: "Clear cart" }).click();
  await nav.getByRole("button", { name: "Favourites" }).click();
  const basket = page.getByRole("listitem", { name: "Saturday essentials" });
  await expect(basket.getByText("Hybrid Farm Tomatoes · 500 g × 2")).toBeVisible();
  await basket.getByRole("button", { name: "Add basket to cart" }).click();
  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Items in your cart" }).getByLabel("Quantity 2")).toBeVisible();

  // Categories open the catalog on the chosen category.
  await nav.getByRole("button", { name: "Categories" }).click();
  await page.getByRole("button", { name: "Leafy Greens, 1 product" }).click();
  await expect(produce.getByRole("heading", { level: 3 })).toHaveText(["Organic Palak"]);

  // Help: a quick action prefills the request, which then appears in the list.
  await nav.getByRole("button", { name: "Help" }).click();
  await page.getByRole("group", { name: "Common problems" }).getByRole("button", { name: /Damaged or poor quality/ }).click();
  await expect(page.getByLabel("Subject")).toHaveValue("Damaged or poor quality");
  await page.getByLabel("What happened?").fill("Two tomatoes were bruised.");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText("Request #5 sent. We reply here, usually within a day.")).toBeVisible();
  await expect(page.getByRole("list", { name: "My support requests" }).getByText("Two tomatoes were bruised.")).toBeVisible();

  // Account shows the verified home from the approved join request.
  await nav.getByRole("button", { name: "Account" }).click();
  await expect(page.getByText("Ananya Reddy")).toBeVisible();
  await expect(page.getByText("Tower B · Flat 1204")).toBeVisible();
});
