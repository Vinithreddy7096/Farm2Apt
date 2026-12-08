import { expect, test, type Page } from "@playwright/test";

const password = process.env.SEED_PASSWORD;

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("visitors check availability, join a launch waitlist, and request service", async ({ browser, baseURL }) => {
  test.skip(Boolean(process.env.PLAYWRIGHT_BASE_URL) || !password, "Requires the local seeded accounts.");
  const zone = `Koramangala Zone ${1000 + Math.floor(Math.random() * 8999)}`;

  const staff = await browser.newPage({ baseURL });
  try {
    await staff.goto("/workspaces/apartment-operator");
    await signIn(staff, "apartment_operator");
    // A live hub in Whitefield.
    await staff.getByRole("button", { name: /Synthetic Apartment 1/ }).click();
    let details = staff.getByRole("region", { name: "Synthetic Apartment 1" });
    await expect(details.getByRole("heading", { name: "Pilot approval" })).toBeVisible();
    if (await details.getByRole("button", { name: "Approve for pilot" }).isVisible()) {
      await details.getByRole("button", { name: "Approve for pilot" }).click();
    }
    await expect(details.getByRole("button", { name: "Pause pilot access" })).toBeVisible();
    await details.getByLabel("Locality").fill("Whitefield");
    await details.getByLabel("City").fill("Bengaluru");
    await details.getByLabel("PIN code").fill("560048");
    await details.getByRole("button", { name: "Save hub details" }).click();
    await expect(staff.getByText("Hub details saved.")).toBeVisible();
    // A hub that is launching soon in the same postal district.
    await staff.getByLabel("Apartment name").fill(zone);
    await staff.getByRole("button", { name: "Add apartment" }).click();
    details = staff.getByRole("region", { name: zone });
    await details.getByLabel("City").fill("Bengaluru");
    await details.getByLabel("PIN code").fill("560034");
    await details.getByLabel("Show as launching soon on the public availability checker").check();
    await details.getByRole("button", { name: "Save hub details" }).click();
    await expect(staff.getByText("Hub details saved.")).toBeVisible();
  } finally {
    await staff.close();
  }

  const visitor = await browser.newPage({ baseURL });
  try {
    await visitor.goto("/");
    await visitor.getByLabel("Check delivery availability in your apartment community").fill("560048");
    await visitor.getByRole("button", { name: "Check Availability" }).click();
    await expect(visitor).toHaveURL(/\/check-availability\?q=560048$/);
    await expect(visitor.getByRole("heading", { name: "Check Farm2Apartment Service Availability", level: 1 })).toBeVisible();

    const communities = visitor.getByRole("list", { name: "Communities" });
    const live = communities.getByRole("listitem", { name: "Synthetic Apartment 1" });
    await expect(live.getByText("Whitefield, Bengaluru")).toBeVisible();
    await expect(visitor.getByText("Serviceable")).toBeVisible();

    const soon = communities.getByRole("listitem", { name: zone });
    await visitor.getByRole("button", { name: /^Upcoming/ }).click();
    await expect(live).toBeHidden();
    await expect(soon.getByText("0 / 25 Residents")).toBeVisible();
    await soon.getByRole("button", { name: "Notify Me on Launch" }).click();
    await soon.getByLabel(`Mobile number or email for ${zone}`).fill("98450 12345");
    await soon.getByRole("button", { name: "Notify Me" }).click();
    await expect(soon.getByText("Added to Launch Waitlist")).toBeVisible();
    await expect(soon.getByText("1 / 25 Residents")).toBeVisible();

    const request = visitor.getByRole("form", { name: "Request community onboarding" });
    await request.getByLabel("Apartment / Society Name").fill("Purva Fountain Square");
    await expect(request.getByLabel("PIN Code")).toHaveValue("560048");
    await request.getByLabel("PIN Code").fill("560037");
    await request.getByLabel("Your Name").fill("Ravi Kumar");
    await request.getByLabel("Phone or Email").fill("ravi@example.com");
    await request.getByRole("button", { name: "Request Community Onboarding" }).click();
    await expect(request.getByText("Request received for Purva Fountain Square!")).toBeVisible();

    await visitor.getByRole("button", { name: /^All/ }).click();
    await live.getByRole("link", { name: /Join Community/ }).click();
    await expect(visitor).toHaveURL(/\/join-community\?/);
    await expect(visitor.getByRole("region", { name: "Selected community hub" })
      .getByRole("heading", { name: "Synthetic Apartment 1" })).toBeVisible();
  } finally {
    await visitor.close();
  }

  const operator = await browser.newPage({ baseURL });
  try {
    await operator.goto("/workspaces/apartment-operator");
    await signIn(operator, "apartment_operator");
    await operator.getByRole("button", { name: new RegExp(zone) }).click();
    await expect(operator.getByRole("list", { name: "Launch waitlist" }).getByText("+91 9845012345")).toBeVisible();
    const registration = operator.getByRole("listitem", { name: "Purva Fountain Square" }).first();
    await expect(registration.getByText("Availability checker")).toBeVisible();
  } finally {
    await operator.close();
  }
});
