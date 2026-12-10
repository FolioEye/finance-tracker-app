import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bootstrapSession, signOut } from "./auth";
import { useAuthStore } from "../store/authStore";

// FINTRACK-88 unit tier. fetch is stubbed at the global boundary so the real
// apiRequest (URL, method, credentials: "include") is exercised, not mocked.

const SIGNED_IN = { accessToken: "token-a", userId: "user-a", email: "a@example.com" };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function logoutCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/v1/auth/logout"));
}

function seededQueryClient(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(["insights"], { current_month_total: "500.00" });
  client.setQueryData(["transactions"], { items: [{ id: "t1" }] });
  client.setQueryData(["alerts", false], { items: [{ id: "a1" }] });
  return client;
}

describe("signOut (FINTRACK-88)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let queryClient: QueryClient;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    queryClient = seededQueryClient();
    useAuthStore.setState({ ...SIGNED_IN, bootstrapState: "done", signOutStatus: "idle" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.setState({
      accessToken: null,
      userId: null,
      email: null,
      bootstrapState: "pending",
      signOutStatus: "idle",
    });
  });

  // Only the QueryClient is injected; the real logout request runs against
  // the stubbed fetch.
  const deps = () => ({ queryClient });

  it("AC1: calls POST /api/v1/auth/logout with the cookie credential and no bearer token", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { message: "Logged out" }));

    const result = await signOut(deps());

    expect(result).toBe("signed_out");
    const calls = logoutCalls(fetchMock);
    expect(calls).toHaveLength(1);
    const init = calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("AC1/AC2: clears the in-memory session and reports idle once logout succeeds", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { message: "Logged out" }));

    await signOut(deps());

    const state = useAuthStore.getState();
    expect(state.accessToken).toBeNull();
    expect(state.userId).toBeNull();
    expect(state.email).toBeNull();
    expect(state.signOutStatus).toBe("idle");
  });

  it("AC5: removes every cached query so the next user of the tab sees nothing", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));

    await signOut(deps());

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(queryClient.getQueryData(["insights"])).toBeUndefined();
  });

  it("drops the token and cache before the logout response arrives", async () => {
    const pending = deferred<Response>();
    fetchMock.mockReturnValue(pending.promise);

    const result = signOut(deps());
    await vi.waitFor(() => expect(logoutCalls(fetchMock)).toHaveLength(1));

    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().signOutStatus).toBe("pending");
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);

    pending.resolve(jsonResponse(200, {}));
    await expect(result).resolves.toBe("signed_out");
  });

  it("AC4: a 500 from logout reports failure, but local data is still cleared", async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { detail: "boom" }));

    const result = await signOut(deps());

    expect(result).toBe("failed");
    expect(useAuthStore.getState().signOutStatus).toBe("failed");
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("AC4: a network failure reports failure, and a retry calls logout again and succeeds", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(signOut(deps())).resolves.toBe("failed");

    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));
    await expect(signOut(deps())).resolves.toBe("signed_out");

    expect(logoutCalls(fetchMock)).toHaveLength(2);
    expect(useAuthStore.getState().signOutStatus).toBe("idle");
  });

  it("double-click: two concurrent calls send exactly one logout and neither fails", async () => {
    const pending = deferred<Response>();
    fetchMock.mockReturnValue(pending.promise);

    const first = signOut(deps());
    const second = signOut(deps());
    pending.resolve(jsonResponse(200, {}));

    await expect(Promise.all([first, second])).resolves.toEqual(["signed_out", "signed_out"]);
    expect(logoutCalls(fetchMock)).toHaveLength(1);
  });

  it("AC6: a refresh in flight at sign-out is discarded and logout waits for it", async () => {
    // Every fetch is recorded in call order, and the refresh response is a
    // promise only this test can settle. That makes the order observable:
    // "logout" can only appear in the log after "refresh settled" if
    // signOut() really waited for the in-flight refresh.
    const events: string[] = [];
    const refreshResponse = deferred<Response>();
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/api/v1/auth/refresh")) {
        events.push("refresh requested");
        return refreshResponse.promise;
      }
      if (url.endsWith("/api/v1/auth/logout")) events.push("logout requested");
      return Promise.resolve(jsonResponse(200, {}));
    });

    const bootstrap = bootstrapSession();
    const result = signOut(deps());

    // Drain every pending microtask and timer several times over. A single
    // `await Promise.resolve()` would return while signOut() is still parked
    // on cancelQueries(), so it would pass even with the wait removed.
    for (let i = 0; i < 5; i += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    // The refresh really is held open, and logout has not gone out behind it.
    expect(events).toEqual(["refresh requested"]);
    expect(logoutCalls(fetchMock)).toHaveLength(0);

    // Let the refresh finish. Only now may logout be sent.
    events.push("refresh settled");
    refreshResponse.resolve(
      jsonResponse(200, {
        user_id: "user-a",
        access_token: "token-from-stale-refresh",
        token_type: "bearer",
        expires_in: 900,
      }),
    );
    await bootstrap;
    await expect(result).resolves.toBe("signed_out");

    expect(events).toEqual(["refresh requested", "refresh settled", "logout requested"]);
    expect(logoutCalls(fetchMock)).toHaveLength(1);
    // The token the stale refresh brought back was discarded, not applied.
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("a later login clears a failed sign-out notice", async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, {}));
    await signOut(deps());

    useAuthStore.getState().setSession(SIGNED_IN);

    expect(useAuthStore.getState().signOutStatus).toBe("idle");
  });
});

describe("bootstrapSession without a sign-out (FINTRACK-60 regression)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.setState({ accessToken: null, userId: null, email: null, bootstrapState: "pending" });
  });

  it("still applies the refreshed session when nothing cleared it meanwhile", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          user_id: "user-a",
          access_token: "fresh-token",
          token_type: "bearer",
          expires_in: 900,
        }),
      ),
    );

    await bootstrapSession();

    expect(useAuthStore.getState().accessToken).toBe("fresh-token");
    expect(useAuthStore.getState().bootstrapState).toBe("done");
  });
});
