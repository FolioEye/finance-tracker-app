# FINTRACK-88 — Test Plan and Requirements Traceability Matrix

Story: sign out must end the session (revoke refresh token, delete cookie), not only clear the in-memory token. Tier: Mid-market (`docs/security-performance-parameters.md`). Stage: QA_LEAD, 2026-12-09.
Code under test: Tech Lead commit `ff94b97` on `fix/FINTRACK-88-sign-out-ends-session`. ACs: story handover (AC1-AC7) plus Gatekeeper decision of 2026-12-09 (failed logout still clears local state; second protected route; E2E asserts the logout call). Gherkin: `tests/features/FINTRACK-88-sign-out-ends-session.feature` (9 scenarios).
No PM envelope exists for this story (Bug card, no parent); traceability starts at the BA feature file.

## Scope
In: `signOut()` and the refresh-epoch guard in `apps/web/src/api/auth.ts`; `authStore` (`signOutStatus`, `sessionEpoch`); `NavBar` Sign out button; `ProtectedRoute` "Signing out" / failure states; API behaviour of `POST /api/v1/auth/logout` and `/refresh` after logout.
Out (per story): "sign out everywhere"; signing out other open tabs.
Not applicable: load test, DB/pool checks, OpenAPI contract test (no API code changed), FAPI, new user-text inputs (so no new SQLi/XSS surface). Load/contract/accessibility tools are still not chosen in the QA tooling record; this is not a new gap from this story.

## Approach per layer
- Unit (vitest): `auth.signOut.test.ts` (AC1, AC4, AC5, AC6, double-click, ordering, FINTRACK-60 regression), `ProtectedRoute.test.tsx` (pending/failed/retry states).
- Integration (pytest): `tests/integration/test_sign_out_ends_session_api.py` (AC3: captured token rejected; cookie deletion; rotated-token logout).
- E2E (Playwright, CI): `apps/web/e2e/sign-out.spec.ts` (AC2, AC7; asserts the logout network call; two protected routes; failed-logout path).
- Security: AC3 (token replay after logout), AC4 (no data shown after failed logout), AC5 (cache cleared), AC6 (in-flight refresh race). Missing/expired-token auth bypass on logout is covered by the "no bearer token" assertion.

## Entry / exit criteria and risks
Entry: commit `ff94b97`, tests present. Exit: every AC has a passing automated test, CI green, no open blocking defect.
Risks: (1) API integration test and Playwright spec could not be executed in this QA environment (see Results). (2) `npm test` (bare `vitest run`) collects Playwright specs and fails 5 files; CI does not run vitest, so unit tests are local evidence only. Pre-existing: it includes `e2e/transactions.spec.ts` from an earlier story. (3) AC4 failure state is not persisted across a page reload: after a failed logout, reloading restores the session via the still-valid cookie, which is correct but should be known to the product owner.

## Results (what was actually run, 2026-12-09, local, Windows)
| Check | Command | Result |
|---|---|---|
| Web unit, `src/` | `npx vitest run src` | 12 files, 58 tests passed, 0 failed |
| Web unit, whole app dir (regression) | `npx vitest run` | 121 tests passed, 0 failed; 5 files failed to load (Playwright specs collected by vitest, not test failures) |
| Typecheck | `npx tsc --noEmit` | exit 0 |
| API integration | `pytest tests/integration/test_sign_out_ends_session_api.py` | NOT RUN: `pytest_asyncio` is not installed in this environment (conftest import error) |
| Playwright E2E | `npx playwright test e2e/sign-out.spec.ts` | NOT RUN: Chromium is not installed here (browser launch error); 2 tests errored before executing |
| Full Python suite (regression) | not run | same missing dependency |
No coverage percentage was measured. No CI run URL exists yet for this branch.

## RTM
| AC | Requirement | Test cases | Status |
|---|---|---|---|
| AC1 | Sign out calls POST /auth/logout | auth.signOut.test.ts "AC1: calls POST ... no bearer token"; e2e sign-out.spec.ts test 1 | unit pass; E2E pass in CI run 48487353374 |
| AC2 | Protected routes show sign-in after sign out | auth.signOut.test.ts "AC1/AC2"; ProtectedRoute.test.tsx; e2e test 1 (/dashboard and /transactions) | unit pass; E2E pass in CI run 48487353374 |
| AC3 | Captured refresh token rejected after sign out | test_sign_out_ends_session_api.py (3 tests); e2e sign-out.spec.ts test 3 (real cookie, replay -> exactly 401) | pass in CI run 48487353374 (API tests and E2E test 3) |
| AC4 | Failed logout: warn, retry, no false success; local data cleared | auth.signOut.test.ts (500, network+retry); ProtectedRoute.test.tsx (failed, retry); e2e test 2 | unit pass; E2E pass in CI run 48487353374 |
| AC5 | React Query cache cleared | auth.signOut.test.ts "AC5" | pass |
| AC6 | In-flight refresh must not restore session; logout waits for it | auth.signOut.test.ts "AC6" (order-proving, mutation-checked) plus FINTRACK-60 regression test | pass locally (10/10); mutation check re-run independently by the Story Manager |
| AC7 | Browser test, runs in CI, asserts logout call | e2e/sign-out.spec.ts; `.github/workflows/ci-cd.yml` runs `playwright test` | pass in CI run 48487353374 (8/8, no retries) |
| Extra | Double-click sends one logout | auth.signOut.test.ts "double-click" | pass |
| Extra | Expired access token still signs out | "no bearer token" assertion (AC1 test) | pass |

## Mid-market gates
- SAST/SCA triage: not verified by QA in this run (no Tech Lead SAST output was available to read). Recorded as an open item, not a pass.
- OWASP API Top 10: no endpoint changed; the existing `/logout` endpoint (FINTRACK-14) is exercised by the integration tests above once they run.
- WCAG audit: not run (no audit tool chosen). New UI is a status screen with `role="status"` / `role="alert"` and a button; manual keyboard/ARIA audit still owed.
- Tautology spot-check: assertions check network calls, store state and rendered output; none found tautological.
- Defect escape rate: not computed (no post-release defect data for this story).

## Regression check
Shared files touched from earlier stories: `apps/web/src/api/auth.ts` and `authStore.ts` (FINTRACK-60 silent refresh), `ProtectedRoute.tsx` (FINTRACK-52/57/58). The FINTRACK-60 bootstrap regression test and the existing ProtectedRoute tests passed in the vitest run above. The Python suite was not run.

## Rework 2026-12-10 (Monty sent QA back: two MEDIUM test gaps)
Gap 1, AC6 ordering. `auth.signOut.test.ts` "AC6" now holds the refresh response open with a hand-resolved deferred, drains microtasks and timers (5 x `setTimeout(0)`), asserts only `refresh requested` has happened and `/auth/logout` has not been called, then resolves the refresh and asserts the order `refresh requested -> refresh settled -> logout requested` with exactly one logout. Mutation check, actually run: commenting out `await waitForInFlightRefresh()` in `runSignOut` makes the AC6 test fail (`expected ['refresh requested','logout requested'] to equal ['refresh requested']`); restoring the line makes all 10 tests pass. (A second test in that file also failed under the mutation, as a knock-on: the leaked in-flight refresh from the failed test is module state.) `auth.ts` was restored with `git checkout`; no application code changed.
Gap 2, E2E second visitor. Option taken: real login through the API. New E2E test 3 registers a throwaway user, logs in via `POST /api/v1/auth/login`, reads the real `refresh_token` from Set-Cookie, gives it to the browser context, signs out through the UI, then replays the captured token against `POST /api/v1/auth/refresh` with a jar-less request context and expects 401, then a second page and a reload both land on `/login`. Tests 1 and 2 keep the fake-token seed; the file's header comment now says they prove UI wiring only. The API-level proof in `test_sign_out_ends_session_api.py` stays.
Not run locally: the new E2E test 3 (Docker daemon is not running, so no Postgres/Redis/API; it was only listed and typechecked) and the pytest suite. They are left to CI on the PR after the push. Run locally this rework: `npx vitest run src/api/auth.signOut.test.ts` 10/10 passed, `npx tsc --noEmit` exit 0, eslint clean on the two changed files, `npx playwright test --list` shows 3 tests. Bare `npx vitest run` still shows the same 5 Playwright-spec files failing to load, identical with my changes stashed.
CI evidence supplied by Monty for the earlier commit ff94b97 (not a run of this rework): https://github.com/FolioEye/finance-tracker-app/actions/runs/48292502647 passed Test Suite (coverage 91.77%), E2E (Playwright), Security Scan.

## Rework 2026-12-10, second pass (CI failure on E2E test 3)
CI run https://github.com/FolioEye/finance-tracker-app/actions/runs/48483039477 (merge of `983612a`) failed E2E test 3 only. Attempt 1: login straight after a 201 register returned 401. Retries: the token replay to `POST /api/v1/auth/refresh` returned 429, not 401. Cause of the 429: `/auth/register` and `/auth/refresh` are slowapi-limited and keyed on the client IP (`get_remote_address`), and in CI every caller is localhost, so the other specs and retries exhaust one shared bucket before the replay. A 429 means the limiter answered and revocation was never exercised.
Fix (commit `d05399f`, test code only; no application code, limits or workflow changed): test 3's direct API calls (register, login, replay) go to `127.0.0.1` with a unique `X-Forwarded-For` from TEST-NET-3 (203.0.113.0/24, RFC 5737). uvicorn trusts that header only when the TCP peer is `127.0.0.1` (`forwarded_allow_ips` default), so the test gets its own rate-limit bucket. Browser traffic still shares the localhost bucket; its outcome (redirect to `/login`) is the same for 401 or 429. The replay must still be exactly 401; a 429 fails with a message saying the limiter answered. A login 401 straight after register is retried at most 3 times with short pauses, and every status and body goes into the failure message.
Login-after-register 401, cause not confirmed: the leading hypothesis is that the new user is committed in the DB-session dependency teardown, which FastAPI runs after the response is sent, so a fast login can arrive before the commit. If confirmed, that is an application defect outside this story and should get its own bug card.

## CI result for the final branch state
CI run https://github.com/FolioEye/finance-tracker-app/actions/runs/48487353374 on commit `d05399f`: Test Suite passed (727 tests, coverage 91.77% against the 80% gate), E2E (Playwright) 8 passed, 0 failed, no retries (includes test 3), Security Scan passed. Read from the job logs on 2026-12-10.

## Recommendation
Exit criteria met: every AC has a passing automated test and CI is green on `d05399f`. Open, non-blocking: SAST/SCA triage and the WCAG audit (Mid-market gates above). Human approval gate stays on for Release.
