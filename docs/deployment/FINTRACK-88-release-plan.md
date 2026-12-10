# Release Plan: FINTRACK-88 — sign out ends the session

**Date:** 2026-12-10 | **Tier:** Mid-market | **Status:** PREPARED, NOT DEPLOYED. Release Pro merged nothing, deployed nothing and ran no production check. PR #77 is open and unmerged.

## Release notes (stakeholder-readable)

- **What changes:** Sign out now ends the session. It calls `POST /api/v1/auth/logout`, which revokes the refresh token and deletes the cookie. Before this, only the in-memory token was cleared, so the next person on the same browser could open `/dashboard` for up to 7 days.
- **Included:** FINTRACK-88 only (PR #77, 5 commits, 11 files). Client-only: `auth.ts`, `authStore.ts`, `NavBar.tsx`, `ProtectedRoute.tsx`, tests, threat model.
- **User-visible behaviour:** after Sign out, protected routes show the sign-in page. If the logout call fails, the user sees "Sign out failed. You may still be signed in. Please try again." with a retry; local data is cleared either way. React Query cache is cleared. A refresh in flight during sign-out cannot restore the session.
- **No change to:** API code, cookie settings, rate limits, database, migrations, dependencies, `.github/workflows/`.
- **Known limits:** other open tabs stay signed in (out of scope); reloading after a failed logout restores the session through the still-valid cookie; the failure state is not persisted across reload.
- **Follow-ups:** SAST/SCA triage and WCAG audit are open Mid-market gates (not done by QA); a possible app defect where login right after register can return 401 (cause unconfirmed, needs its own bug card if confirmed); vitest is not run by CI.

## Release risks to read first

1. **No workflow file changed** (`git diff origin/main...HEAD` shows none), so no hand-merge of workflows is needed.
2. **QA confirmed** (`qa_validation_confirmed: true`). The QA_LEAD envelope's Ed25519 signature verifies against the `QA_LEAD` key in `signing_public_keys.json`. CI run 48489249842 on head `356996c`: Test Suite, E2E (Playwright) and Security Scan succeeded; Build/Deploy jobs are skipped on a PR as designed. Earlier run 48487353374 on `d05399f` reported 727 tests, 91.77% coverage, 8/8 E2E. `356996c` adds only a QA doc.
3. **SBOM/provenance not verified** (Mid-market requirement). CI generates a CycloneDX SBOM per run, but the Tech Lead envelope names no per-story SBOM and there is no SLSA provenance step. This story changes no dependencies. `sbom_verified: false`.
4. **Environment parity not verified by Release Pro** (no access to repo secrets or Railway in this run). Confirm before approving production: `VITE_API_URL` points at the production API; `VITE_GOOGLE_CLIENT_ID` is the real production id; `HOSTINGER_FTP_*` are the production values; production `JWT_SECRET_KEY` is its own value (see FINTRACK-60 note: the production HMAC key is 29 bytes, below the HS256 32-byte minimum; unrelated to this story, not fixed here).
5. **AC3 depends on the live API.** The server-side revocation exists since FINTRACK-14 and is regression-tested; the fix works only if production API runs that logout route (it does at `main` 09016c2).
6. **Not independent of the build chain:** the earlier stages ran in the same pipeline; human review of PR #77 is the independent check.

## Environment parity check

- Frontend: `deploy-frontend-production` (GitHub environment `production`, required reviewer) FTPs `dist/` to Hostinger `/myfintrack/`. Staging deploys only from the `staging` branch; this PR targets `main`.
- API: Railway auto-deploys from `main`. This change has no API code, so the API redeploy is functionally a no-op.
- Secrets expected by the workflow: `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID`, `HOSTINGER_FTP_HOST/USER/PASS`, `TEST_SECRET_KEY`. Each environment must hold its own value. Not verified here.

## Deploy plan

1. Monty reviews PR #77 (head `356996c`) and merges by hand. Nothing here merges or approves it.
2. The `main` push runs Security Scan → Test Suite → E2E → Build Frontend (production secrets) → `deploy-frontend-production`, which pauses for the required reviewer. Approve only if Build Frontend succeeded and E2E is green.
3. Progressive rollout (Mid-market): a feature flag or canary does not fit a static SPA served by FTP; there is no traffic-splitting layer. Decision: no flag. Reason: the change is client-only and reversible by redeploying the previous build. Trade-off: 100% cutover at deploy; the control is the green E2E tier plus the reviewer gate plus the bake window below.
4. Post-deploy smoke (human, 5 min): sign in, click Sign out, open `/dashboard` and `/transactions` → both show the sign-in page. In the API log, `POST /api/v1/auth/logout` returns 200 and a later `/auth/refresh` returns 401.

## Bake-time (24 h, Mid-market)

Watch `/health` and `/health/ready`, the API error rate and p99 latency, and the ratio of `/auth/logout` to `/auth/refresh` 401s. Expect more `/auth/refresh` 401s after sign-outs (correct); a rise in `/auth/logout` 5xx or users unable to sign in is a rollback signal.

## Rollback plan

- **Triggers:** error rate above 1%, p99 above 2 s, failing health check, sign-in broken, or `/auth/logout` failing for most users.
- **Rollback target:** `main` at `09016c2555bf367f532c60f8ad57c694ab28f857` (current production per the FINTRACK-60 record; not re-verified in this run).
- **Command:** `git revert -m 1 <merge-sha>` on `main` through a new PR; the normal pipeline redeploys the previous frontend. Reverting restores the old defect (sign out leaves the session valid), so treat rollback as a last resort and keep the workaround (clear cookies on shared computers) in mind.
- **Migrations:** none; rollback is backward-compatible.
- **Postmortem (Mid-market):** on any rollback, record what happened, root cause and corrective action and link it from the audit trail.

## Metrics

`change_failure`: null (nothing deployed). `mttr_minutes`: null (no incident). `lead_time_hours`: null (not yet merged/deployed).
