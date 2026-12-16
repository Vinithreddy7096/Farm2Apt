import { randomUUID } from "node:crypto";
import { devices, expect, test, type Page } from "@playwright/test";

const api = "/api/v1/";

async function signIn(page: Page, username: string) {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD for the synthetic accounts.");
  await page.goto("/?sign-in");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

async function write(page: Page, path: string, data: object, status: number, method = "POST") {
  await page.request.get(api + "auth/csrf/");
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrftoken");
  if (!csrf) throw new Error("Synthetic login did not provide a CSRF cookie.");
  const response = await page.request.fetch(api + path, { method, data, headers: { "X-CSRFToken": csrf.value } });
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

test("real staged checkout survives a lost response and staff cancellation restores stock", async ({ browser, baseURL }) => {
  test.skip(!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname), "Requires local synthetic accounts.");
  test.setTimeout(60_000);
  const usernames = ["farmer-approved", "procurement", "warehouse", "apartment_operator", "resident", "resident2"];
  const contexts = await Promise.all(usernames.map(() => browser.newContext({ ...devices["Pixel 7"], baseURL })));
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  for (const page of pages) page.setDefaultTimeout(10_000);
  const [farmer, buyer, warehouse, operator, resident, outsider] = pages;
  try {
    await Promise.all(pages.map((page, i) => signIn(page, usernames[i])));
    const marker = randomUUID().slice(0, 8);
    const name = "Pilot tomatoes " + marker;
    const apartmentName = "Checkout apartment " + marker;
    const future = new Date(Date.now() + 3 * 86_400_000);
    const tomorrow = new Date(future.valueOf() + 3600_000);
    const offer = await write(farmer, "supplier/offers/", {
      submission_key: randomUUID(), product: name, unit: "kg", quantity: "4", expected_price_paise: 2500,
      harvest_start: future.toISOString().slice(0, 10), harvest_end: tomorrow.toISOString().slice(0, 10),
    }, 201);
    await write(buyer, "staff/supply-offers/" + offer.id + "/review/", { state: "reviewed", reason: "Synthetic checkout" }, 200);
    const terms = { quantity: "4", price_paise: 2500 };
    const purchase = await write(buyer, "staff/purchase-orders/", { offer_id: offer.id, ...terms }, 201);
    await write(buyer, "staff/purchase-orders/" + purchase.id + "/issue/", terms, 200);
    if (process.env.PHASE10_INBOX === "1") {
      await farmer.reload();
      await farmer.getByRole("button", { name: /^Notifications/ }).click();
      const inbox = farmer.getByRole("dialog", { name: "Notifications" });
      const notice = inbox.getByRole("listitem").filter({ hasText: `Review purchase order #${purchase.id} from Farm2Apt.` });
      await expect(notice.getByText("New purchase order")).toBeVisible();
      await notice.getByRole("button", { name: "Mark as read" }).click();
      await expect(notice.getByText("Unread", { exact: true })).toHaveCount(0);
      await inbox.getByRole("button", { name: "Close", exact: true }).click();
    }
    const receipt = await write(warehouse, "staff/purchase-orders/" + purchase.id + "/receipts/", {
      request_key: randomUUID(), unit: "kg", accepted: "4", rejected: "0", quarantined: "0",
    }, 201);

    await buyer.getByRole("button", { name: "Catalog", exact: true }).click();
    await buyer.getByLabel("Product name", { exact: true }).fill(name);
    await buyer.getByRole("button", { name: "Create product" }).click();
    await buyer.getByRole("combobox", { name: /^Received lot/ }).selectOption(String(receipt.lot.id));
    await buyer.getByLabel("Matching company product").selectOption({ label: name + " (kg)" });
    await buyer.getByRole("button", { name: "Map lot" }).click();
    await expect(buyer.getByText("Stock lot mapped to the company product.", { exact: true })).toBeVisible();
    await buyer.getByRole("combobox", { name: /^Company product/ }).selectOption({ label: name + " (kg)" });
    await buyer.getByLabel("Pack name").fill("500 g pack");
    await buyer.getByLabel("Inventory units per pack").fill("0.500");
    await buyer.getByLabel("Price per pack").fill("45.00");
    await buyer.getByLabel("Publish to eligible residents").check();
    const publishing = buyer.waitForResponse((response) => response.url().endsWith("/staff/catalog/packs/") && response.request().method() === "POST");
    await buyer.getByRole("button", { name: "Create pack" }).click();
    const published = await publishing;
    expect(published.status()).toBe(201);
    const pack = await published.json();

    const apartment = await write(operator, "staff/communities/", { name: apartmentName }, 201);
    const apartmentPath = "staff/communities/" + apartment.id + "/";
    await write(operator, apartmentPath + "memberships/", { username: "resident", active: true }, 200);
    await write(operator, apartmentPath, { pilot_approved: true }, 200, "PATCH");
    const window = await write(operator, apartmentPath + "delivery-windows/", {
      starts_at: future.toISOString(), ends_at: tomorrow.toISOString(), delivery_fee_paise: 600, active: true,
    }, 201);

    await resident.reload();
    await resident.getByRole("button", { name: "Add 500 g pack of " + name, exact: true }).click();
    await resident.getByRole("button", { name: "View cart" }).click();
    await resident.getByRole("button", { name: "Proceed to checkout" }).click();
    await resident.getByLabel("Apartment").selectOption(String(apartment.id));
    await resident.getByLabel("Delivery window").selectOption(String(window.id));
    await resident.getByRole("button", { name: "Review order" }).click();
    await expect(resident.getByText("₹51.00", { exact: true })).toBeVisible();

    let attempts = 0;
    let firstBody: unknown;
    let orderId: number;
    await resident.route("**/api/v1/checkout/", async (route) => {
      const response = await route.fetch();
      if (++attempts === 1) {
        expect(response.status()).toBe(201);
        firstBody = route.request().postDataJSON();
        orderId = (await response.json()).id;
        await route.abort("failed");
      } else {
        expect(response.status()).toBe(200);
        expect(route.request().postDataJSON()).toEqual(firstBody);
        expect((await response.json()).id).toBe(orderId);
        await route.fulfill({ response });
      }
    });
    await resident.getByRole("button", { name: "Place staged order" }).click();
    await resident.getByRole("button", { name: "Retry same order" }).click();
    await expect(resident.getByText("Order staged", { exact: true })).toBeVisible();
    expect(attempts).toBe(2);
    const history = await (await resident.request.get(api + "orders/")).json();
    expect(history.orders.filter((order: { apartment_id: number }) => order.apartment_id === apartment.id)).toHaveLength(1);
    expect((await outsider.request.get(api + "orders/" + orderId! + "/")).status()).toBe(404);

    await buyer.getByRole("button", { name: "Resident orders", exact: true }).click();
    const orderCard = buyer.getByRole("article").filter({ hasText: apartmentName });
    await orderCard.getByLabel("Cancellation reason").fill("Synthetic checkout rehearsal complete");
    await orderCard.getByRole("button", { name: "Cancel order and release stock" }).click();
    await expect(orderCard.getByText("Cancelled", { exact: true })).toBeVisible();
    const order = await (await resident.request.get(api + "orders/" + orderId! + "/")).json();
    expect(order).toMatchObject({ status: "cancelled", total_paise: 5100 });
    const catalog = await (await resident.request.get(api + "catalog/")).json();
    expect(catalog.packs.find((record: { id: number }) => record.id === pack.id).available_packs).toBe(8);
  } finally {
    await Promise.allSettled(contexts.map((context) => context.close()));
  }
});
