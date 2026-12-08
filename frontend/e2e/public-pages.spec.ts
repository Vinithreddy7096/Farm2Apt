import { expect, test } from "@playwright/test";

const pages = [
  ["Become a Farmer Partner", "/farmer-partner", "Sell Your Harvest Directly to Urban Apartments"],
  ["Availability Checker", "/check-availability", "Check Farm2Apartment Service Availability"],
  ["Pricing & Savings", "/pricing", "How Direct Farm Sourcing Keeps Costs Clear"],
  ["FAQs", "/faq", "Frequently Asked Questions"],
  ["Contact & Support", "/contact", "Contact and Customer Support"],
  ["Privacy Policy", "/privacy-policy", "Privacy Policy"],
  ["Terms & Conditions", "/terms-and-conditions", "Terms and Conditions"],
  ["Refund & Cancellation Policy", "/refund-and-cancellation-policy", "Refund & Cancellation Policy"],
];

test("the public location defaults point to Hyderabad, Telangana", async ({ page }) => {
  const queries: string[] = [];
  await page.route("**/api/v1/communities/availability/**", (route) => {
    queries.push(new URL(route.request().url()).searchParams.get("q") ?? "");
    return route.fulfill({ json: { active: [], upcoming: [] } });
  });
  await page.goto("/check-availability");
  await expect(page.getByRole("searchbox")).toHaveValue("Hyderabad");
  await expect.poll(() => queries[0]).toBe("Hyderabad");
  await expect(page.getByRole("button", { name: "Gachibowli" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Delivery hub coverage" })).toContainText("Hyderabad, Telangana");
  await expect(page.getByRole("complementary", { name: "Delivery hub coverage" }).locator("img")).toHaveCount(0);
  await page.getByRole("button", { name: "Gachibowli" }).click();
  await expect.poll(() => queries.at(-1)).toBe("500032");
  await page.goto("/register-apartment");
  await expect(page.getByLabel("City", { exact: false })).toHaveValue("Hyderabad");
  await page.goto("/join-community");
  await expect(page.getByRole("searchbox")).toHaveValue("Hyderabad");
});

test("public footer pages load directly and retain the home navigation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/v1/communities/availability/**", (route) =>
    route.fulfill({ json: { active: [], upcoming: [] } }),
  );
  await page.goto("/");
  for (const [label, path, title] of pages) {
    await expect(page.getByRole("contentinfo").getByRole("link", { name: label, exact: true })).toHaveAttribute("href", path);
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title, level: 1, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      await page.evaluate(() => window.innerWidth),
    );
  }
  await page.getByRole("banner").getByRole("link", { name: "Farm2Apartment", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("FAQ search, pricing categories and support email drafts work", async ({ page }) => {
  await page.goto("/faq");
  await page.getByRole("searchbox").fill("missing");
  await expect(page.getByText("What if items are missing or damaged?", { exact: true })).toBeVisible();
  await page.getByRole("searchbox").fill("zzzz");
  await expect(page.getByText("No matching questions found")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByText("How do I check if my apartment is covered?", { exact: true })).toBeVisible();

  await page.goto("/pricing");
  await page.getByRole("button", { name: "Vegetables", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Farm Tomatoes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Alphonso Mangoes" })).toHaveCount(0);

  await page.goto("/contact");
  await page.getByLabel("Name", { exact: true }).fill("Synthetic Resident");
  await page.getByLabel("Message", { exact: true }).fill("Question about order 42");
  await expect(page.getByRole("link", { name: "Open email draft" })).toHaveAttribute(
    "href", /mailto:support@farm2apartment\.in\?subject=.*Question%20about%20order%2042/,
  );
});

test("a farmer can prepare an onboarding email from their harvest details", async ({ page }) => {
  await page.goto("/farmer-partner");
  await page.getByRole("link", { name: "Apply to partner" }).click();
  await page.getByLabel("Farmer name").fill("Sample Grower");
  await page.getByLabel("Mobile number").fill("9876543210");
  await page.getByLabel("Village or taluk").fill("Sample Village");
  await page.getByLabel("District").fill("Hyderabad");
  await page.getByLabel("PIN code").fill("500032");
  await page.getByLabel("Primary crops").fill("Tomatoes");
  await page.getByLabel("Farm acreage").fill("2.5");
  await page.getByRole("button", { name: "Prepare email draft" }).click();
  await expect(page.getByRole("link", { name: "Open application email draft" })).toHaveAttribute(
    "href", /mailto:support@farm2apartment\.in\?subject=Farmer%20partnership&body=.*Tomatoes/,
  );
});
