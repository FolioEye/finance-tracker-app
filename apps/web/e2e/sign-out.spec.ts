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

// Rate-limit isolation for the DIRECT API calls in Test 3 (register, login,
// replay). Read from the code, not assumed:
//  - /auth/register and /auth/refresh are slowapi-limited (5 per 15 min) and
//    keyed on get_remote_address(request), i.e. request.client.host. In CI every
//    caller is localhost, so the other specs' silent refreshes, Test 3's own
//    page loads and Playwright retries share ONE bucket. Once it is spent the
//    replay is answered 429 by the limiter, which proves nothing about
//    revocation. The limit is not touched; this test just stops sharing the bucket.
//  - CI starts `uvicorn apps.api.main:app --host localhost` with no proxy flags.
//    uvicorn 0.32 (requirements.lock.txt) defaults to proxy_headers=True and
//    forwarded_allow_ips="127.0.0.1" (env FORWARDED_ALLOW_IPS unset), so it
//    rewrites client.host from X-Forwarded-For ONLY when the TCP peer is
//    127.0.0.1. "localhost" can resolve to ::1, which is not trusted, so these
//    calls target 127.0.0.1 explicitly.
//  - Browser traffic (UI logout, silent refresh) cannot carry the header and
//    keeps using the shared bucket; its outcome here is a redirect to /login
//    whether it gets 401 or 429, so the budget it burns does not matter.
// A fresh, unique address per test run (and per retry) keeps buckets disjoint
// from every other spec. TEST-NET-3 (203.0.113.0/24, RFC 5737) is reserved for
// documentation and never routable.
const DIRECT_API_URL = API_URL.replace("//localhost", "//127.0.0.1");

function uniqueClientIp(): string {
  const n = Math.floor(Math.random() * 254) + 1;
  return `203.0.113.${n}`;
}

// Registers a throwaway user and logs in through the real API, returning the
// refresh_token the server issued. Read from the Set-Cookie header rather than
// a cookie jar so the test does not depend on how a jar treats a Secure cookie
// on http://localhost.
async function loginViaApi(request: APIRequestContext, clientIp: string): Promise<string> {
  const headers = { "X-Forwarded-For": clientIp };
  const email = `e2e-signout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const register = await request.post(`${DIRECT_API_URL}/api/v1/auth/register`, {
    data: { email, password: PASSWORD, confirm_password: PASSWORD },
    headers,
  });
  expect(register.status(), `register: ${register.status()} ${await register.text()}`).toBe(201);

  // CI attempt 1 (run 48483039477) got 401 here straight after a 201 register.
  // Cause NOT confirmed. Leading hypothesis: the user insert is committed in the
  // get_db_session dependency teardown (session.py get_session -> commit), and
  // FastAPI 0.139 runs yield-dependency exit AFTER the response is sent, so a
  // fast login can beat the commit. A lockout is ruled out (the login limiter is
  // 5 per email+IP, this email is brand new). So: retry ONLY a 401, a few times
  // with a short pause (well inside the 5-attempt budget), and put every status
  // and body in the failure message so a real credential bug is not hidden.
  const attempts: string[] = [];
  let login = await request.post(`${DIRECT_API_URL}/api/v1/auth/login`, {
    data: { email, password: PASSWORD },
    headers,
  });
  for (let i = 0; i < 3 && login.status() === 401; i++) {
    attempts.push(`${login.status()} ${await login.text()}`);
    await new Promise((resolve) => setTimeout(resolve, 250 * (i + 1)));
    login = await request.post(`${DIRECT_API_URL}/api/v1/auth/login`, {
      data: { email, password: PASSWORD },
      headers,
    });
  }
  expect(
    login.status(),
    `login: ${login.status()} ${await login.text()}; earlier 401s: ${JSON.stringify(attempts)}`,
  ).toBe(200);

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
    const clientIp = uniqueClientIp();
    const refreshToken = await loginViaApi(request, clientIp);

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
      extraHTTPHeaders: {
        Cookie: `refresh_token=${refreshToken}`,
        "X-Forwarded-For": clientIp,
      },
    });
    try {
      const replay = await attacker.post(`${DIRECT_API_URL}/api/v1/auth/refresh`);
      const replayBody = await replay.text();
      // Exactly 401. A 429 means the limiter answered and revocation was never
      // exercised, so it must FAIL (with the body below to say so), not pass.
      expect(
        replay.status(),
        `replay refresh: ${replay.status()} ${replayBody} (429 = rate limiter answered, ` +
          `X-Forwarded-For not honoured; revocation untested)`,
      ).toBe(401);
      expect(replayBody).not.toContain("access_token");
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
