import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAuthStore } from "../store/authStore";
import { ProtectedRoute, SIGN_OUT_FAILED_MESSAGE } from "./ProtectedRoute";

function TestApp() {
  return (
    <MemoryRouter initialEntries={["/dashboard"]}>
      <Routes>
        <Route path="/login" element={<div data-testid="login-page">Login</div>} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <div data-testid="dashboard-content">Secret dashboard content</div>
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

describe("ProtectedRoute (security scenario shared by FINTRACK-52/57/58)", () => {
  // bootstrapState "done": these cases are about the post-bootstrap decision.
  // Since FINTRACK-60 the store starts "pending" (spinner), so without this
  // the first two tests below failed on main before FINTRACK-88 touched them.
  beforeEach(() => {
    useAuthStore.setState({
      accessToken: null,
      userId: null,
      email: null,
      bootstrapState: "done",
      signOutStatus: "idle",
    });
  });

  afterEach(() => {
    useAuthStore.setState({ accessToken: null, userId: null, email: null, signOutStatus: "idle" });
  });

  it("redirects to /login when unauthenticated, with no protected content ever rendered", () => {
    render(<TestApp />);

    expect(screen.getByTestId("login-page")).toBeInTheDocument();
    // Not just "eventually removed" -- it must never mount at all, since
    // ProtectedRoute returns <Navigate> synchronously instead of rendering
    // children first and redirecting after (no content flash).
    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument();
  });

  it("FINTRACK-88: shows 'Signing out', not the sign-in page, while logout is unconfirmed", () => {
    useAuthStore.setState({ signOutStatus: "pending", bootstrapState: "done" });

    render(<TestApp />);

    expect(screen.getByRole("status", { name: "Signing out" })).toBeInTheDocument();
    expect(screen.queryByTestId("login-page")).not.toBeInTheDocument();
    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument();
  });

  it("FINTRACK-88-AC4: a failed logout shows the warning and a retry, never protected data", () => {
    useAuthStore.setState({ signOutStatus: "failed", bootstrapState: "done" });

    render(<TestApp />);

    expect(screen.getByRole("alert")).toHaveTextContent(SIGN_OUT_FAILED_MESSAGE);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(screen.queryByTestId("login-page")).not.toBeInTheDocument();
    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument();
  });

  it("FINTRACK-88-AC4: retry calls logout again and lands on the sign-in page when it succeeds", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    useAuthStore.setState({ signOutStatus: "failed", bootstrapState: "done" });

    render(<TestApp />);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByTestId("login-page")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/v1\/auth\/logout$/),
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
    vi.unstubAllGlobals();
  });

  it("renders the protected content when an access token is present", () => {
    useAuthStore.setState({ accessToken: "valid-token", userId: "u1", email: "user@example.com" });

    render(<TestApp />);

    expect(screen.getByTestId("dashboard-content")).toBeInTheDocument();
    expect(screen.queryByTestId("login-page")).not.toBeInTheDocument();
  });
});
