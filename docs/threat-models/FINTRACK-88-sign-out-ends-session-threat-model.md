# Threat model — FINTRACK-88 sign out ends the session

**Tier:** Mid-market (required for any story touching auth, payments or PII)
**Date:** 2026-12-09 · **Story:** FINTRACK-88 (Bug, High, security) · **Related:** FINTRACK-14 (logout endpoint), FINTRACK-60 / ADR-017 (silent refresh), ADR-009, [FINTRACK-60 threat model](FINTRACK-60-session-persistence-threat-model.md)

## The defect

The **Sign out** button only cleared the in-memory access token. Nothing in `apps/web` called `POST /api/v1/auth/logout`, so the 7-day `refresh_token` cookie stayed valid. Since FINTRACK-60 the app silently refreshes on every page load, so the next person on the same browser profile could open `/dashboard` and see the previous user's finances. Each visit rotated the cookie, which restarted the 7 days.

No server change was needed: logout already revokes the token's `jti` (FINTRACK-14) and `/refresh` already rejects revoked tokens (FINTRACK-60). The fix is in the client.

## Trust boundaries

| # | Boundary | Relevance here |
|---|---|---|
| B1 | Browser ↔ API | The logout call crosses this boundary. Its success decides whether the session is really over. |
| B3 | JS context ↔ cookie jar | JS cannot delete the httpOnly cookie. Only the server's deleting `Set-Cookie` can, so a client-only sign-out can never end the session. |
| B5 | User A ↔ User B on the same browser profile | **New for this story.** The attacker is the next person at the keyboard: no network position, no XSS, only the same browser. |

## Data classification

| Data | Class | Control in this story |
|---|---|---|
| refresh_token cookie | Credential | Revoked server-side (denylist) and deleted by `Set-Cookie` on logout |
| access_token | Credential | Dropped from memory as soon as the user clicks Sign out, before the network call |
| React Query cache (insights, transactions, budgets, alerts, recommendations) | Financial-sensitive | Cancelled and cleared as soon as the user clicks Sign out |
| Logout error detail | Internal | Not shown and not logged. The UI shows a fixed message. |

## Attacker capabilities assumed

The next user of a shared computer, in the same browser profile or tab, possibly opening a tab the first user left open. **Not assumed:** an attacker who copied the cookie *and* uses it before sign-out (that is FINTRACK-60's T1), or one who has OS-level access to the cookie store.

## Threats and controls (STRIDE)

| ID | Threat | STRIDE | Control | Residual |
|---|---|---|---|---|
| S1 | Next user opens a protected route after sign-out and the cookie restores the session | Spoofing | `signOut()` calls `POST /api/v1/auth/logout`; jti revoked, cookie deleted (AC1–AC3) | Low |
| S2 | Next user sees cached financial data in the same tab | Info disclosure | `queryClient.cancelQueries()` + `clear()` before the logout call (AC5) | Low |
| S3 | A refresh in flight at sign-out rotates the cookie *after* logout revoked the old one, leaving a valid new cookie | Spoofing | `signOut()` waits for the in-flight refresh before calling logout, so logout revokes the newest token. The session epoch makes `bootstrapSession` discard the token that refresh returns (AC6). | Low. A refresh started *after* the logout call is sent cannot happen: the only refresh caller is the page-load bootstrap. |
| S4 | Logout fails (5xx, offline) but the UI says "signed out", so the user walks away from a live session | Repudiation / Spoofing | Only a 2xx counts as signed out. On failure: local token and cache are still cleared, a fixed warning is shown, and a retry calls logout again (AC4, Gatekeeper decision 2026-12-09). | **Medium, accepted.** If the user ignores the warning and leaves, the cookie stays valid and a reload restores the session. Mitigation is the warning text plus the documented workaround (clear site cookies). |
| S5 | Double-click sends two logouts; the second sees no cookie and shows a false error | DoS (self-inflicted) | One in-flight sign-out per document; button disabled while pending | Low. A second logout with no cookie returns 200 anyway (FINTRACK-14 idempotency). |
| S6 | Other tabs already open keep their in-memory access token | Elevation | **None in this story:** "signing out other tabs" is explicitly out of scope | **Medium, accepted.** That tab's access token stays usable for at most 15 minutes, and its next silent refresh fails because the cookie is gone. Follow-up candidate: a `BroadcastChannel` sign-out. |
| S7 | Logout endpoint used to force-sign-out a victim cross-site | CSRF / DoS | SameSite=Strict, so a cross-site request carries no cookie | Low. The worst case is a sign-out, which is safe. |

## Not changed

No API, schema, cookie attribute, token lifetime or dependency changes. CI already generates the CycloneDX SBOM for every build, and it is unchanged by this story.
