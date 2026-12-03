# Release Plan: FINTRACK-80 — reject placeholder values in the production build config

**Date:** 2026-12-03 | **Tier:** Mid-market | **Status:** PREPARED, NOT DEPLOYED. No merge, deploy or production check has been done by Release Pro.

## Release notes (stakeholder-readable)

- **What changes:** `npm run build` for the web app now fails if a required config value (`VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`) is a recognisable placeholder (contains `placeholder`, `changeme`, `your-`, `example`, or is exactly `undefined`/`null`/`todo`/`xxx`; matched after trimming and lower-casing). The error names the variable and the reason and never prints the value.
- **Why:** on 2026-08-30 a GitHub secret set to `https://placeholder.railway.app` passed the old presence-only check and shipped a bundle pointing at a non-existent API.
- **Who is affected:** whoever sets the production build secrets. A build with a placeholder-looking secret now fails in CI instead of shipping. End users see no change; `npm run dev` and vitest are exempt.
- **No change to:** API, database, migrations, runtime frontend behaviour.
- **Known limits (pinned by tests):** deny-list only, not a reachability check. `replace-me`, `your_client_id`, `yourclientid`, `change-me` and `*.invalid` are NOT rejected. `apps/web/.env.example` still uses `replace-me` (BA bug, carried over, no ticket raised).
- **Build identity (`image_tag`):** the frontend deploys to Hostinger by FTP, so there is no container image. `image_tag` in the audit envelope is the git commit SHA of the PR #75 head at the time of the release envelope, not a registry image. `rollback_tag` is likewise a git commit.
- **Follow-ups:** post-build smoke test that calls the configured API URL (out of scope); 2 pre-existing failing `ProtectedRoute.test.tsx` tests; vitest is not run by CI.

## Release risks to read first

1. **Workflow file changed** (`.github/workflows/ci-cd.yml`, E2E env value + comment only). Monty reviews and merges by hand.
2. **Production secrets are unverified.** `VITE_API_URL` and `VITE_GOOGLE_CLIENT_ID` in GitHub Secrets feed the production `build-frontend` job. If either contains a deny-listed word, the first post-merge production build fails closed (no deploy, nothing broken). Check both secrets before merging.
3. **Branch is behind `main`** (PyJWT bump #74, fork-PR CI change). A local merge-tree check shows a clean merge. Re-run CI on the merged head.
4. **SBOM/provenance not verified** (Mid-market requirement). CI generates a CycloneDX SBOM (`anchore/sbom-action`), but no per-story SBOM artifact is referenced in the Tech Lead envelope and there is no SLSA provenance step. This story changes no dependencies. Recorded as `sbom_verified: false`.
5. **QA was run** (`qa_validation_confirmed: true`): 63 FINTRACK-80 vitest tests passed locally; CI Test Suite, E2E and Security Scan green on PR #75 (run 46107773343). vitest is not run in CI, so the unit evidence is local.

## Environment parity check

- The frontend deploys from `main` via `deploy-frontend-production` (environment `production`, required-reviewer gate). Staging deploys from the `staging` branch.
- Secrets used: `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID` (build); `HOSTINGER_FTP_HOST/USER/PASS` (deploy). Each environment must hold its own value. Not verified by Release Pro in this run (no access to repo secrets).
- Confirm before merge: the production `VITE_API_URL` points at the production API domain and neither value is placeholder-like.

## Deploy plan

1. Monty reviews PR #75 (head is the commit named by `image_tag` in the envelope) and merges `main` into the branch or rebases; CI must be green on the merged head.
2. Monty merges the PR by hand (workflow file change).
3. `main` push runs Security Scan → Test Suite → E2E → Build Frontend. The new guard runs inside `npm run build` with the production secrets.
4. `deploy-frontend-production` pauses for the required reviewer; approve only if Build Frontend succeeded.
5. Railway auto-deploys the API from `main`; this change has no API code, so the API redeploy is a no-op functionally.
6. Progressive rollout (Mid-market): the change is build-time only and adds no runtime behaviour, so a feature flag/canary has no meaning here. The control is the fail-closed build plus the reviewer gate. Decision: no flag. Trade-off: a bad secret is caught at build, not by a gradual rollout.

## Bake-time (24 h, Mid-market)

Watch `/health` and `/health/ready` on the API and the production site's load and Google sign-in. Roll back on: error rate above 1%, p99 above 2 s, a failing health check, or the app calling a wrong API host.

## Rollback plan

- **Trigger:** the conditions above, or a failed `Build Frontend` after merge (nothing was deployed; fix the secret and re-run the job).
- **Rollback target:** `main` at `6c9e072` (head before this merge). Unverified that this is the live production commit (no Railway access in this run).
- **Command:** `git revert -m 1 <merge-sha>` on `main` via a new PR, then the normal pipeline redeploys. API: Railway redeploy of the previous deployment if needed.
- **Migrations:** none; rollback is backward-compatible.
- **Postmortem (Mid-market):** if a rollback occurs, record what happened, root cause and corrective action and link it from the audit trail.

## Metrics

`change_failure`: null (nothing deployed). `mttr_minutes`: null (no incident). `lead_time_hours`: null (not yet merged/deployed).
