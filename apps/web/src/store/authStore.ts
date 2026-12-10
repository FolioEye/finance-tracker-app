import { create } from "zustand";

// Access token lives in memory ONLY -- never localStorage/sessionStorage
// (constraint matrix: JWT access token, 15 min, in-memory). The refresh
// token is never touched by frontend code at all; it's an httpOnly Secure
// cookie the backend sets and reads directly
// (apps/api/presentation/api/v1/auth.py), invisible to any JS running on
// this page -- the whole point of httpOnly.
//
// FINTRACK-60: `bootstrapState` tracks the one-shot silent-refresh attempt
// made on app load. It starts "pending" so ProtectedRoute holds its
// redirect decision until we know whether a valid refresh cookie exists;
// without it, a page reload always looks identical to being logged out.
// It reaches "done" exactly once per page load, on either outcome --
// a failed refresh is a completed bootstrap, not a stuck one.
export type BootstrapState = "pending" | "done";

// FINTRACK-88: where a sign-out is up to. The in-memory token is dropped the
// moment the user clicks "Sign out", but the server-side session only ends
// once POST /api/v1/auth/logout succeeds. ProtectedRoute uses this to show
// "signing out" / "sign out failed" instead of the sign-in page, so the app
// never reports a sign-out it cannot confirm (FINTRACK-88-AC4).
export type SignOutStatus = "idle" | "pending" | "failed";

interface AuthState {
  accessToken: string | null;
  userId: string | null;
  email: string | null;
  bootstrapState: BootstrapState;
  signOutStatus: SignOutStatus;
  // FINTRACK-88-AC6: bumped every time the session is cleared. A refresh
  // started before a sign-out compares the epoch it began under with the
  // current one and discards its token if they differ.
  sessionEpoch: number;
  setSession: (params: { accessToken: string; userId: string; email: string }) => void;
  clearSession: () => void;
  markBootstrapped: () => void;
  setSignOutStatus: (status: SignOutStatus) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  userId: null,
  email: null,
  bootstrapState: "pending",
  signOutStatus: "idle",
  sessionEpoch: 0,
  // A successful refresh or login is itself proof the bootstrap finished,
  // so setSession marks it done too -- that way no call site can leave the
  // app spinning by remembering the token but forgetting the flag. A new
  // session also supersedes any earlier failed sign-out notice.
  setSession: ({ accessToken, userId, email }) =>
    set({ accessToken, userId, email, bootstrapState: "done", signOutStatus: "idle" }),
  // clearSession deliberately does NOT reset bootstrapState to "pending":
  // logging out is a finished bootstrap, and resetting it would send
  // ProtectedRoute back to the spinner instead of to /login.
  clearSession: () =>
    set((state) => ({
      accessToken: null,
      userId: null,
      email: null,
      sessionEpoch: state.sessionEpoch + 1,
    })),
  markBootstrapped: () => set({ bootstrapState: "done" }),
  setSignOutStatus: (signOutStatus) => set({ signOutStatus }),
}));
