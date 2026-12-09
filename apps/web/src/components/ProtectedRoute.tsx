import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";

import { Button } from "./ui/Button";
import { Spinner } from "./ui/Spinner";
import { signOut } from "../api/auth";
import { useAuthStore } from "../store/authStore";

interface ProtectedRouteProps {
  children: ReactNode;
}

export const SIGN_OUT_FAILED_MESSAGE = "Sign out failed. You may still be signed in. Please try again.";

// FINTRACK-60-AC2/AC3: the redirect decision must not be made until the
// silent-refresh attempt started in main.tsx has resolved. Before this
// story, a page reload cleared the in-memory access token and this
// component redirected immediately -- which is exactly the bug, since a
// valid refresh cookie may be sitting there unread.
//
// Gating on `bootstrapState` rather than on `accessToken` alone is what
// makes AC3 hold too: React Router keeps the requested location while we
// render the spinner, so a successful refresh lands the user on the route
// they actually asked for, query params intact, and they never see the
// /login screen at all -- not even for one frame.
//
// FINTRACK-88: during and after a sign-out the token is already gone, so
// protected children never render. But the sign-in page is only shown once
// the server has confirmed the logout -- until then the user sees
// "Signing out", and on failure a retry, never a false "you're signed out".
export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const accessToken = useAuthStore((state) => state.accessToken);
  const bootstrapState = useAuthStore((state) => state.bootstrapState);
  const signOutStatus = useAuthStore((state) => state.signOutStatus);

  if (bootstrapState === "pending") {
    return <StatusScreen label="Restoring your session" />;
  }

  if (!accessToken) {
    if (signOutStatus === "pending") {
      return <StatusScreen label="Signing out" />;
    }
    if (signOutStatus === "failed") {
      return <SignOutFailedNotice />;
    }
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

function StatusScreen({ label }: { label: string }) {
  return (
    <div
      className="flex min-h-screen items-center justify-center"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <Spinner />
    </div>
  );
}

// FINTRACK-88-AC4. Local data is already cleared at this point; only the
// server cookie may still be valid, so retrying calls logout again.
function SignOutFailedNotice() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div
        role="alert"
        data-testid="sign-out-failed"
        className="max-w-md space-y-4 rounded-lg border border-rose-200 bg-white p-6 text-center shadow-sm"
      >
        <p className="text-sm text-slate-700">{SIGN_OUT_FAILED_MESSAGE}</p>
        <Button data-testid="sign-out-retry" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
