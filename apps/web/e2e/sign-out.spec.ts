import { expect, request as playwrightRequest, test, type APIRequestContext, type BrowserContext } from "@playwright/test";

import { loginAsTestUser } from "./fixtures";

// FINTRACK-88-AC7: sign out, then open protected routes, in a real browser.
//
// What each test proves (and does not):
//  - Test 1 and 2 seed a FAKE access token with loginAsTestUser and never hold
//    a real refresh_token cookie. They prove the UI wiring: the sign-out
//    button sends POST /api/v1/auth/logout, failure and retry behave, and a
//    fresh page is bounced to /login. They cannot detect a session the server
//    left alive, because there is no real session behind the fake token.
//  - Test 3 logs in through the real API so a real refresh_token cookie
//    exists, signs out through the UI, then proves the captured token is
//    rejected by POST /api/v1/auth/refresh. That is the test that fails if
//    sign-out stops revoking the session server-side.
//
// Why a SECOND page for "open /dashboard without signing in": loginAsTestUser
// seeds the session with addInitScript, which re-runs on every document load
// of the page it was added to -- a page.goto on that same page would sign the
// test user straight back in. A new page in the same context shares the
// browser profile (cookies included) but not the seeded session.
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

const API_URL = process.env.VITE_API_BASE_URL ?? "http://localhost:8000";
const PASSWORD = "StrongPass1";

// Registers a throwaway user and logs in through the real API, returning the
// refresh_token the server issued. Read from the Set-Cookie header rather than
// a cookie jar so the test does not depend on how a jar treats a Secure cookie
// on http://localhost.
async function loginViaApi(request: APIRequestContext): Promise<string> {
  const email = `e2e-signout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const register = await request.post(`${API_URL}/api/v1/auth/register`, {
    data: { email, password: PASSWORD, confirm_password: PASSWORD },
  });
  expect(register.status()).toBe(201);

  const login = await request.post(`${API_URL}/api/v1/auth/login`, {
    data: { email, password: PASSWORD },
  });
  expect(login.status()).toBe(200);

  const setCookie = login
    .headersArray()
    .filter((h) => h.name.toLowerCase() === "set-cookie")
    .map((h) => h.value)
    .find((v) => v.startsWith("refresh_token="));
  expect(setCookie, "login must issue a refresh_token cookie").toBeTruthy();
  const token = setCookie!.split(";")[0].slice("refresh_token=".length);
  expect(token.length).toBeGreaterThan(20);
  return token;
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

  test("sign out revokes the real refresh token: replaying it is rejected and a reload lands on /login", async ({
    page,
    context,
    request,
  }) => {
    await mockFinancialData(context);
    const refreshToken = await loginViaApi(request);

    // Give the browser the real cookie, scoped exactly as the server scopes it,
    // so the UI's own logout call carries it.
    await context.addCookies([
      {
        name: "refresh_token",
        value: refreshToken,
        domain: "localhost",
        path: "/api/v1/auth",
        httpOnly: true,
        secure: true,
        sameSite: "Strict",
      },
    ]);

    await loginAsTestUser(page);
    await page.goto("/dashboard");
    await expect(page.getByText(SECRET_CATEGORY)).toBeVisible();

    const logoutRequest = page.waitForRequest((req) => isLogoutCall(req.url(), req.method()));
    await page.getByTestId("sign-out-button").click();
    const logoutResponse = await (await logoutRequest).response();
    expect(logoutResponse?.ok()).toBe(true);
    await expect(page).toHaveURL(/\/login$/);

    // The token captured before sign-out must now be dead. A fresh request
    // context has no jar, so the only credential is the header we set.
    const attacker = await playwrightRequest.newContext({
      extraHTTPHeaders: { Cookie: `refresh_token=${refreshToken}` },
    });
    try {
      const replay = await attacker.post(`${API_URL}/api/v1/auth/refresh`);
      expect(replay.status()).toBe(401);
      expect(await replay.text()).not.toContain("access_token");
    } finally {
      await attacker.dispose();
    }

    // And the next visitor on this browser profile is sent to /login after a
    // real document load (the silent refresh fails because the token is gone).
    const nextVisitor = await context.newPage();
    await nextVisitor.goto("/dashboard");
    await expect(nextVisitor).toHaveURL(/\/login$/);
    await nextVisitor.reload();
    await expect(nextVisitor).toHaveURL(/\/login$/);
    await expect(nextVisitor.getByText(SECRET_CATEGORY)).toHaveCount(0);
  });
});
