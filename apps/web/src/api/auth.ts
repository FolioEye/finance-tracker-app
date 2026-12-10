import { type QueryClient, useMutation } from "@tanstack/react-query";

import { apiRequest } from "./client";
import { queryClient as appQueryClient } from "../lib/queryClient";
import { useAuthStore } from "../store/authStore";

export interface OAuthLoginResponse {
  user_id: string;
  email: string;
  access_token: string;
  token_type: string;
  expires_in: number;
  is_new_user: boolean;
}

export interface RefreshResponse {
  user_id: string;
  access_token: string;
  token_type: string;
  expires_in: number;
}

async function oauthLogin(
  provider: "google" | "apple",
  idToken: string,
): Promise<OAuthLoginResponse> {
  return apiRequest<OAuthLoginResponse>(`/api/v1/auth/oauth/${provider}`, {
    method: "POST",
    body: { provider, id_token: idToken },
  });
}

export function useOAuthLoginMutation(provider: "google" | "apple") {
  return useMutation({
    mutationFn: (idToken: string) => oauthLogin(provider, idToken),
  });
}

// FINTRACK-60-AC1. No body and no Authorization header: the only credential
// is the httpOnly refresh_token cookie, which apiRequest sends because of
// its `credentials: "include"`. The response carries a new access token;
// the rotated refresh token comes back as a Set-Cookie the browser handles
// for us and JS never sees (F-02 policy -- no refresh token in any body).
async function refreshSession(): Promise<RefreshResponse> {
  return apiRequest<RefreshResponse>("/api/v1/auth/refresh", { method: "POST" });
}

// One shared in-flight promise per document.
//
// The backend rotates strictly: presenting an already-rotated token is
// treated as a replay and rejected (AC5). Without this guard, two
// simultaneous callers in the same tab -- say ProtectedRoute mounting
// while an interceptor also reacts to a 401 -- would both send the same
// cookie, and the second would be correctly rejected, logging the user
// out for doing nothing wrong. Collapsing them onto one promise means one
// rotation per page load no matter how many callers ask.
//
// Note this is per-document only. Two separate tabs restored at the same
// instant can still race; ADR-017 accepts that rather than adding a
// replay-tolerant grace window, which would defeat the point of rotation.
let inFlight: Promise<RefreshResponse> | null = null;

export function refreshSessionOnce(): Promise<RefreshResponse> {
  if (!inFlight) {
    inFlight = refreshSession().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

// FINTRACK-60-AC2. Called once at app start, before React renders the
// routes. Resolves either way -- a rejected refresh is a normal outcome
// for a first-time visitor with no cookie (AC4 / the no-cookie edge case),
// not an error to surface. What matters is that bootstrapState always
// reaches "done", so ProtectedRoute can never be left spinning.
export async function bootstrapSession(): Promise<void> {
  const { setSession, markBootstrapped } = useAuthStore.getState();
  // FINTRACK-88-AC6: remember which session this refresh belongs to. If the
  // user signs out while it is in flight, clearSession() bumps the epoch and
  // the token this refresh brings back must be thrown away, not applied.
  const startedInEpoch = useAuthStore.getState().sessionEpoch;
  try {
    const result = await refreshSessionOnce();
    if (useAuthStore.getState().sessionEpoch !== startedInEpoch) {
      markBootstrapped();
      return;
    }
    setSession({
      accessToken: result.access_token,
      userId: result.user_id,
      // The refresh endpoint deliberately does not return an email --
      // it is PII the session-restore path has no need to handle. Pages
      // that display it fetch it from their own authenticated endpoints.
      email: "",
    });
  } catch {
    markBootstrapped();
  }
}

// ---------------------------------------------------------------------------
// FINTRACK-88: sign out must end the session, not just forget the token.
// ---------------------------------------------------------------------------

export type SignOutResult = "signed_out" | "failed";

export interface SignOutDeps {
  queryClient: QueryClient;
  logout: () => Promise<void>;
}

// FINTRACK-14's endpoint. Like /refresh, the only credential is the httpOnly
// refresh_token cookie (sent via apiRequest's credentials: "include"); the
// server revokes that token's jti and answers with a deleting Set-Cookie.
// No Authorization header on purpose: an expired access token must not stop
// a sign-out (FINTRACK-88 "access token has already expired" scenario).
async function logoutRequest(): Promise<void> {
  await apiRequest<unknown>("/api/v1/auth/logout", { method: "POST" });
}

const defaultSignOutDeps: SignOutDeps = { queryClient: appQueryClient, logout: logoutRequest };

// One sign-out at a time per document, so a double-click sends exactly one
// logout call and the second click cannot report a false failure
// (FINTRACK-88 double-click scenario). Same pattern as refreshSessionOnce.
let signOutInFlight: Promise<SignOutResult> | null = null;

export function signOut(deps: Partial<SignOutDeps> = {}): Promise<SignOutResult> {
  if (!signOutInFlight) {
    signOutInFlight = runSignOut({ ...defaultSignOutDeps, ...deps }).finally(() => {
      signOutInFlight = null;
    });
  }
  return signOutInFlight;
}

// Order matters and is fail-safe:
//  1. Drop local state first (token + cached financial data), whatever the
//     server later says. On a shared computer the safer default is that
//     nothing private stays on screen (Gatekeeper decision, 2026-12-09).
//  2. Let any refresh already in flight settle BEFORE calling logout. That
//     refresh rotates the cookie server-side; if logout went first it would
//     revoke the old token and the rotated one would land in the browser
//     still valid (FINTRACK-88-AC6). The epoch bump in step 1 already makes
//     bootstrapSession discard the token it brings back.
//  3. Only a successful logout counts as signed out (FINTRACK-88-AC4).
async function runSignOut({ queryClient, logout }: SignOutDeps): Promise<SignOutResult> {
  const store = useAuthStore.getState();
  store.setSignOutStatus("pending");
  store.clearSession();
  await queryClient.cancelQueries();
  queryClient.clear();

  await waitForInFlightRefresh();

  try {
    await logout();
  } catch {
    // Deliberately no detail surfaced or logged: the UI message is fixed
    // and an ApiError's text is server-controlled.
    useAuthStore.getState().setSignOutStatus("failed");
    return "failed";
  }
  useAuthStore.getState().setSignOutStatus("idle");
  return "signed_out";
}

async function waitForInFlightRefresh(): Promise<void> {
  if (inFlight) {
    // Outcome is irrelevant here; we only need the cookie rotation finished.
    await inFlight.catch(() => undefined);
  }
}
