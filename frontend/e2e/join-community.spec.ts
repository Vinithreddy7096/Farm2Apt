import { expect, test, type Page } from "@playwright/test";

const password = process.env.SEED_PASSWORD;

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("apartment details appear only after a resident chooses a community", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/v1/me/", (route) => route.fulfill({ status: 403, json: {} }));
  await page.route("**/api/v1/communities/directory/**", (route) => {
    const query = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({ json: { apartments: query === "Hyderabad" ? [{
      id: 1, name: "Test Residency", locality: "Gachibowli", city: "Hyderabad",
      pin_code: "500032", towers: ["Tower A"], active_families: 2, next_window: null,
    }] : [] } });
  });
  await page.goto("/join-community");
  await expect(page.getByLabel("Flat Number")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue to flat details" })).toBeDisabled();
  await page.getByRole("searchbox").fill("Missing society");
  await expect(page.getByText("No participating apartments match your search.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Register your apartment", exact: true }).first()).toHaveAttribute("href", "/register-apartment");
  await page.getByRole("searchbox").fill("Hyderabad");
  await page.getByRole("radio", { name: /Test Residency/ }).check();
  await page.getByRole("button", { name: "Continue to flat details" }).click();
  await expect(page.getByRole("heading", { name: "Enter your flat details" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Sign in or create account" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("a declined request shows how to try again without opening resident access", async ({ page }) => {
  await page.route("**/api/v1/me/", (route) => route.fulfill({
    json: { id: 1, roles: [], scopes: { apartment_ids: [], supplier_ids: [] } },
  }));
  await page.route("**/api/v1/communities/directory/**", (route) => route.fulfill({ json: { apartments: [] } }));
  await page.route("**/api/v1/communities/join-requests/", (route) => route.fulfill({
    json: { requests: [{
      id: 1, apartment_name: "Test Residency", tower: "Tower A", flat_number: "501",
      resident_name: "Ananya Sharma", status: "declined",
    }] },
  }));
  await page.goto("/join-community");
  const requests = page.getByRole("list", { name: "Your join requests" });
  await expect(requests.getByText("Request declined")).toBeVisible();
  await expect(requests.getByRole("link", { name: "contact support" })).toHaveAttribute("href", "/contact");
  await expect(requests.getByRole("link", { name: "Open your resident workspace" })).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toBeEnabled();
});

test("a resident asks to join a hub and Apartment Operations approves the membership", async ({ browser, baseURL, page: resident }) => {
  test.skip(Boolean(process.env.PLAYWRIGHT_BASE_URL) || !password, "Requires the local seeded accounts.");
  const flat = "A-" + (1000 + Math.floor(Math.random() * 8999));

  const staff = await browser.newPage({ baseURL });
  try {
    await staff.goto("/workspaces/apartment-operator");
    await signIn(staff, "apartment_operator");
    await staff.getByRole("button", { name: /Synthetic Apartment 1/ }).click();
    const details = staff.getByRole("region", { name: "Synthetic Apartment 1" });
    await expect(details.getByRole("heading", { name: "Pilot approval" })).toBeVisible();
    if (await details.getByRole("button", { name: "Approve for pilot" }).isVisible()) {
      await details.getByRole("button", { name: "Approve for pilot" }).click();
    }
    await expect(details.getByRole("button", { name: "Pause pilot access" })).toBeVisible();
    await details.getByLabel("Locality").fill("Gachibowli");
    await details.getByLabel("City").fill("Hyderabad");
    await details.getByLabel("PIN code").fill("500032");
    await details.getByLabel("Towers or blocks, one per line").fill("Tower A (Lilac)\nTower B (Orchid)");
    await details.getByRole("button", { name: "Save hub details" }).click();
    await expect(staff.getByText("Hub details saved.")).toBeVisible();
  } finally {
    await staff.close();
  }

  await resident.goto("/");
  await resident.getByRole("link", { name: "Join Your Community" }).first().click();
  await expect(resident).toHaveURL(/\/join-community$/);
  await expect(resident.getByRole("heading", { name: "Join Your Community", level: 1 })).toBeVisible();
  await resident.getByRole("searchbox").fill("500032");
  await resident.getByRole("radio", { name: /Synthetic Apartment 1/ }).check();
  await resident.getByRole("button", { name: "Continue to flat details" }).click();
  await resident.getByRole("link", { name: "Sign in or create account" }).click();
  await signIn(resident, "resident2");
  await expect(resident).toHaveURL(/\/join-community$/);
  await expect(resident.getByRole("region", { name: "Selected community hub" }).getByText("Gachibowli, Hyderabad • PIN 500032")).toBeVisible();
  await resident.getByLabel("Tower / Block").selectOption("Tower B (Orchid)");
  await resident.getByLabel("Flat Number").fill(flat);
  await resident.getByLabel("Resident Full Name").fill("Ananya Sharma");
  await resident.getByLabel("Mobile Number (+91)").fill("98450 12345");
  await resident.getByRole("button", { name: "Request to Join Community" }).click();
  await expect(resident.getByText("Request sent, Ananya Sharma!")).toBeVisible();
  const mine = resident.getByRole("list", { name: "Your join requests" });
  await expect(mine.getByText("Waiting for Apartment Operations")).toBeVisible();
  await expect(mine.getByRole("link", { name: "Open your resident workspace" })).toHaveCount(0);
  await resident.reload();
  await expect(mine.getByText("Waiting for Apartment Operations")).toBeVisible();

  const approver = await browser.newPage({ baseURL });
  try {
    await approver.goto("/workspaces/apartment-operator");
    await signIn(approver, "apartment_operator");
    const requests = approver.getByRole("region", { name: "Join requests" });
    const entry = requests.getByRole("listitem", { name: "Ananya Sharma for Synthetic Apartment 1" });
    await expect(entry.getByText(`Tower B (Orchid), ${flat}`)).toBeVisible();
    await entry.getByRole("button", { name: "Approve Ananya Sharma" }).click();
    await entry.getByLabel("Approval note").fill("Flat verified with the RWA");
    await entry.getByRole("button", { name: "Confirm approval" }).click();
    await expect(approver.getByText("Ananya Sharma can now order for Synthetic Apartment 1.")).toBeVisible();
  } finally {
    await approver.close();
  }

  await resident.getByRole("button", { name: "Check status" }).click();
  await expect(mine.getByText("Membership approved")).toBeVisible();
  await mine.getByRole("link", { name: "Open your resident workspace" }).click();
  await expect(resident).toHaveURL(/\/workspaces\/resident$/);
});
