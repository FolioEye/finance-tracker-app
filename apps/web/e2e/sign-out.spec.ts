import { expect, test, type BrowserContext } from "@playwright/test";

import { loginAsTestUser } from "./fixtures";

// FINTRACK-88-AC7: sign out, then open protected routes, in a real browser.
//
// Why a SECOND page for "open /dashboard without signing in": loginAsTestUser
// seeds the session with addInitScript, which re-runs on every document load
// of the page it was added to -- a page.goto on that same page would sign the
// test user straight back in. A new page in the same context shares the
// browser profile (cookies included) but not the seeded session, which is
// exactly the "next person on the same computer" this bug is about. If the
// app ever stopped ending the session, that page's silent refresh would be
// the thing that let them in.
//
// The financial data is mocked at CONTEXT level so the second page would
// render it too if the session were wrongly restored.

const SECRET_CATEGORY = "FINTRACK-88 previous user's groceries";

async function mockFinancialData(context: BrowserContext) {
  await context.route("**/api/v1/insights/dashboard*", (route) =>
    route.fulfill({
      json: {
        current_month_total: "1234.56",
        by_category: [{ category: SECRET_CATEGORY, total: "1234.56" }],
        monthly_trend: [],
      },
    }),
  );
  await context.route("**/api/v1/budgets*", (route) => route.fulfill({ json: { items: [] } }));
  await context.route("**/api/v1/alerts*", (route) => route.fulfill({ json: { items: [] } }));
}

const isLogoutCall = (url: string, method: string) =>
  method === "POST" && url.endsWith("/api/v1/auth/logout");

test.describe("Sign out ends the session (FINTRACK-88)", () => {
  test("sign out calls logout, and /dashboard and /transactions then require sign-in", async ({
    page,
    context,
  }) => {
    await mockFinancialData(context);
    await loginAsTestUser(page);
    await page.goto("/dashboard");
    await expect(page.getByText(SECRET_CATEGORY)).toBeVisible();

    // AC7: the test fails if the app stops calling POST /api/v1/auth/logout.
    const logoutRequest = page.waitForRequest((req) => isLogoutCall(req.url(), req.method()));
    await page.getByTestId("sign-out-button").click();
    const logoutResponse = await (await logoutRequest).response();
    expect(logoutResponse?.ok()).toBe(true);

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText("Sign in to FinTrack")).toBeVisible();

    const nextVisitor = await context.newPage();
    for (const route of ["/dashboard", "/transactions"]) {
      await nextVisitor.goto(route);
      await expect(nextVisitor).toHaveURL(/\/login$/);
      await expect(nextVisitor.getByText("Sign in to FinTrack")).toBeVisible();
      await expect(nextVisitor.getByText(SECRET_CATEGORY)).toHaveCount(0);
    }
  });

  test("a failed logout warns the user, hides their data, and retry calls logout again", async ({
    page,
    context,
  }) => {
    await mockFinancialData(context);
    let logoutAttempts = 0;
    await context.route("**/api/v1/auth/logout", async (route) => {
      logoutAttempts += 1;
      if (logoutAttempts === 1) {
        await route.fulfill({ status: 500, json: { detail: "Internal Server Error" } });
        return;
      }
      await route.continue();
    });

    await loginAsTestUser(page);
    await page.goto("/dashboard");
    await expect(page.getByText(SECRET_CATEGORY)).toBeVisible();

    await page.getByTestId("sign-out-button").click();

    await expect(page.getByTestId("sign-out-failed")).toHaveText(
      /Sign out failed\. You may still be signed in\. Please try again\./,
    );
    await expect(page.getByText(SECRET_CATEGORY)).toHaveCount(0);
    await expect(page.getByText("Sign in to FinTrack")).toHaveCount(0);

    const retryRequest = page.waitForRequest((req) => isLogoutCall(req.url(), req.method()));
    await page.getByTestId("sign-out-retry").click();
    await retryRequest;

    await expect(page).toHaveURL(/\/login$/);
    expect(logoutAttempts).toBe(2);
  });
});
