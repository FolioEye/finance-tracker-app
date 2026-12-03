# FINTRACK-80 — Test Plan and Requirements Traceability Matrix

Story: reject placeholder values in required production build config. Tier: Mid-market (per `finance-app_workflow.json`).
Code under test: Tech Lead commit `7a90113` on `feature/FINTRACK-80-reject-placeholder-build-env` (PR #75). Source of ACs: BA feature file `tests/features/FINTRACK-80-reject-placeholder-build-env.feature` (stable ids AC1-AC5).

## Scope
In: `apps/web/buildEnvGuard.ts` rule (AC5), its wiring in `apps/web/vite.config.ts` (build-only), error content (AC2), CI fixtures that must clear the guard.
Out (per BA): post-build smoke test, reachability checks, Apple sign-in vars, secret rotation.
Not applicable at this story (no API, no UI, no DB, no new endpoint): load test, WCAG audit, OpenAPI contract test, OWASP API Top 10 checklist, SQLi/XSS/IDOR/auth-bypass suites, FAPI. Tooling for these is not established in the QA record and is not needed here.

## Approach per layer
- Unit (vitest): pure-function rule and error formatting. `buildEnvGuard.test.ts` (Tech Lead, one test per Gherkin scenario) plus `buildEnvGuard.qa.test.ts` (QA: normalisation boundaries, near-misses, reporting, no-echo security, pinned limits).
- Wiring (vitest, node env): `viteConfigBuildGuard.test.ts` — guard fires for `vite build`, not for `serve`/test.
- Integration (pytest, CI ubuntu): `tests/integration/test_frontend_build.py` runs the real `npm run build` with non-placeholder fixtures.
- E2E (Playwright, CI): real build with the E2E workflow's dummy client id.
- Security: the control is itself a leak-prevention control; tests assert the rejected value never appears in message, problems or stack.

## Entry / exit criteria and risks
Entry: PR head `7a90113`, CI Test Suite + E2E green. Exit: every AC has a passing automated test; no open defect that blocks release; known gaps recorded.
Risks: (1) deny-list is not a reachability check; (2) `.env.example` `replace-me` passes the guard (BA bug, carried over); (3) vitest is not run by CI, so these tests are local-evidence only; (4) the Windows dev box cannot run `test_frontend_build.py` (npm.cmd).

## RTM
| AC | Requirement | Test cases | Status |
|---|---|---|---|
| FINTRACK-80-AC1 | Build fails on deny-listed value | buildEnvGuard.test.ts (API placeholder; substring x5; whole-value x4; spaces); viteConfigBuildGuard.test.ts "fails vite build" | pass (local vitest) |
| FINTRACK-80-AC2 | Names var + reason, reports all, never echoes value | buildEnvGuard.test.ts (all offenders; missing vs placeholder; no leak); qa: no-echo x3 incl. stack, empty list, key-name echo | pass (local vitest) |
| FINTRACK-80-AC3 | Real value still builds | buildEnvGuard.test.ts (happy path; whole-value inside longer x4); qa: near-misses, path-segment "undefined"; integration test_frontend_build.py; E2E build | pass (vitest local; Test Suite + E2E green in CI run 46107773343) |
| FINTRACK-80-AC4 | Dev server and vitest exempt | viteConfigBuildGuard.test.ts (serve/development, serve/test) | pass (local vitest) |
| FINTRACK-80-AC5 | Fixed per-pattern matching, trim + lower-case | buildEnvGuard.test.ts (case/whitespace); qa: tab/newline whitespace, case variants, near-misses, internal whitespace, 1MB value | pass (local vitest) |

## Findings
- No defect found in the guard.
- Pinned limits (qa test "PINNED"): `replace-me`, `your_client_id`, `yourclientid`, `change-me`, `*.invalid` are NOT rejected. Intentional per BA rule; if the rule is widened, those tests must change deliberately.
- Pre-existing, unrelated: 2 failing `ProtectedRoute.test.tsx` tests and `e2e/*.spec.ts` wrongly collected by vitest (same on origin/main per Tech Lead).
- Workflow file touched (`.github/workflows/ci-cd.yml`, E2E env only): Monty merges by hand. PR #75 description first line is stale (Tech Lead flagged).
