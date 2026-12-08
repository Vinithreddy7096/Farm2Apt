import { expect, test } from "@playwright/test";

const password = process.env.SEED_PASSWORD;

test("a society registers and Apartment Operations records the follow-up", async ({ browser, baseURL }) => {
  test.skip(Boolean(process.env.PLAYWRIGHT_BASE_URL) || !password, "Requires the local seeded operator account.");
  const society = "Lakeside Habitat " + Date.now().toString(36);
  const visitor = await browser.newPage({ baseURL });
  try {
    await visitor.goto("/");
    await visitor.getByRole("link", { name: "Register Your Apartment" }).first().click();
    await expect(visitor).toHaveURL(/\/register-apartment$/);
    await expect(visitor.getByRole("heading", { name: "Register Your Apartment" })).toBeVisible();

    await visitor.getByRole("button", { name: "Submit Registration" }).click();
    await expect(visitor.getByText("Enter your apartment or society name.")).toBeVisible();

    await visitor.getByLabel("Apartment / Society Name").fill(society);
    await visitor.getByLabel("City").selectOption("Bengaluru");
    await visitor.getByLabel("PIN Code").fill("560066");
    await visitor.getByLabel("Total Flats").fill("350");
    await visitor.getByLabel("RWA Contact Name").fill("Rajesh Kulkarni");
    await visitor.getByLabel("Indian Mobile Number").fill("98765 43210");
    await visitor.getByLabel("Email Address").fill("rwa@lakeside.example");
    await visitor.getByRole("checkbox", { name: "Mon" }).check();
    await visitor.getByRole("button", { name: "Submit Registration" }).click();
    await expect(visitor.getByRole("heading", { name: "Registration Received" })).toBeVisible();
    await expect(visitor.getByText(society)).toBeVisible();
  } finally {
    await visitor.close();
  }

  const staff = await browser.newPage({ baseURL });
  try {
    await staff.goto("/workspaces/apartment-operator");
    await staff.getByLabel("Username").fill("apartment_operator");
    await staff.getByLabel("Password").fill(password!);
    await staff.getByRole("button", { name: "Sign in", exact: true }).click();
    const requests = staff.getByRole("region", { name: "Registration requests" });
    const entry = requests.getByRole("listitem", { name: society });
    await expect(entry).toBeVisible();
    await expect(entry.getByText("Mon, Tue, Fri")).toBeVisible();
    await entry.getByRole("button", { name: `Record follow-up for ${society}` }).click();
    await entry.getByLabel("Follow-up note").fill("Walkthrough booked for Saturday");
    await entry.getByRole("button", { name: "Save follow-up" }).click();
    await requests.getByLabel("Show").selectOption("contacted");
    await expect(requests.getByRole("listitem", { name: society }).getByText("Walkthrough booked for Saturday")).toBeVisible();
  } finally {
    await staff.close();
  }
});
