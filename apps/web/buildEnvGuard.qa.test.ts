// FINTRACK-80 QA Lead: edge-case and boundary tests beyond the one-per-scenario
// set in buildEnvGuard.test.ts. Several tests deliberately PIN known limits of
// the deny-list (it is not a reachability check) so a future change to the
// rule is a conscious decision, not a silent one. All values are fake.
import { describe, expect, it } from "vitest";

import {
  BuildConfigError,
  REQUIRED_BUILD_ENV_VARS,
  assertBuildEnv,
  findBuildEnvProblems,
  formatBuildEnvProblems,
  isPlaceholderValue,
} from "./buildEnvGuard";

const REAL_API_URL = "https://api.fintrack.app";
const REAL_CLIENT_ID = "1234567890-abcdefghijklmnop.apps.googleusercontent.com";

describe("FINTRACK-80 QA: normalisation boundaries (AC5)", () => {
  it.each(["\t", "\n", " \t\n ", "\r\n"])("treats whitespace-only %j as a placeholder, not missing", (value) => {
    expect(findBuildEnvProblems({ VITE_API_BASE_URL: REAL_API_URL, VITE_GOOGLE_CLIENT_ID: value })).toEqual([
      { key: "VITE_GOOGLE_CLIENT_ID", reason: "placeholder" },
    ]);
  });

  it.each(["  null  ", "NULL", "Undefined", "\tTODO\n", "XXX"])(
    "rejects a whole-value pattern after trim + lower-case: %j",
    (value) => {
      expect(isPlaceholderValue(value)).toBe(true);
    },
  );

  it.each(["xx", "xxxx", "nul", "to do", "n/a"])("does not reject near-miss whole-value text: %j", (value) => {
    expect(isPlaceholderValue(value)).toBe(false);
  });

  it("does not match a whole-value pattern as a path segment of a longer value", () => {
    expect(isPlaceholderValue("https://api.fintrack.app/undefined")).toBe(false);
  });

  it.each(["EXAMPLE.COM", "https://api.Example.com", "Your-Client-Id", "ChangeMe123"])(
    "rejects substring patterns regardless of case or position: %s",
    (value) => {
      expect(isPlaceholderValue(value)).toBe(true);
    },
  );

  it("does not trim inside the value (internal whitespace is not a pattern)", () => {
    expect(isPlaceholderValue("pl aceholder")).toBe(false);
  });
});

describe("FINTRACK-80 QA: pinned deny-list limits (documented gaps, not endorsements)", () => {
  // Known gap carried from the Tech Lead envelope: .env.example uses "replace-me".
  it.each(["replace-me", "your_client_id", "yourclientid", "change-me", "https://api.test.invalid"])(
    "PINNED: obvious-looking fake outside the deny-list passes: %s",
    (value) => {
      expect(isPlaceholderValue(value)).toBe(false);
    },
  );
});

describe("FINTRACK-80 QA: classification and reporting", () => {
  it("reports both vars missing when env is empty, in REQUIRED_BUILD_ENV_VARS order", () => {
    expect(findBuildEnvProblems({})).toEqual(REQUIRED_BUILD_ENV_VARS.map((key) => ({ key, reason: "missing" })));
  });

  it("treats an explicitly undefined value as missing", () => {
    expect(
      findBuildEnvProblems({ VITE_API_BASE_URL: undefined, VITE_GOOGLE_CLIENT_ID: REAL_CLIENT_ID }),
    ).toEqual([{ key: "VITE_API_BASE_URL", reason: "missing" }]);
  });

  it("ignores variables that are not required (e.g. optional Apple sign-in vars)", () => {
    expect(() =>
      assertBuildEnv({
        VITE_API_BASE_URL: REAL_API_URL,
        VITE_GOOGLE_CLIENT_ID: REAL_CLIENT_ID,
        VITE_APPLE_CLIENT_ID: "your-apple-id",
      }),
    ).not.toThrow();
  });

  it("honours a caller-supplied key list", () => {
    expect(findBuildEnvProblems({ VITE_X: "todo" }, ["VITE_X"])).toEqual([{ key: "VITE_X", reason: "placeholder" }]);
  });

  it("does not mutate the env it is given", () => {
    const env = Object.freeze({ VITE_API_BASE_URL: "  Placeholder ", VITE_GOOGLE_CLIENT_ID: REAL_CLIENT_ID });
    expect(() => findBuildEnvProblems(env)).not.toThrow();
    expect(env.VITE_API_BASE_URL).toBe("  Placeholder ");
  });

  it("is deterministic across repeated calls", () => {
    const env = { VITE_API_BASE_URL: "placeholder", VITE_GOOGLE_CLIENT_ID: "null" };
    expect(findBuildEnvProblems(env)).toEqual(findBuildEnvProblems(env));
  });

  it("scales: a very long value is classified without error", () => {
    const long = "a".repeat(1_000_000);
    expect(isPlaceholderValue(long)).toBe(false);
    expect(isPlaceholderValue(`${long}example`)).toBe(true);
  });
});

describe("FINTRACK-80 QA: security - no value echo (AC2)", () => {
  const SECRET = "SUPERSECRET-FAKE-0000";

  it.each([
    ["placeholder", `https://placeholder.railway.app/?token=${SECRET}`],
    ["whitespace-padded", `   example ${SECRET}   `],
    ["multi-line", `your-id\n${SECRET}`],
  ])("never echoes a rejected %s value in message, problems or stack", (_label, value) => {
    let caught: unknown;
    try {
      assertBuildEnv({ VITE_API_BASE_URL: value, VITE_GOOGLE_CLIENT_ID: REAL_CLIENT_ID });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BuildConfigError);
    const err = caught as BuildConfigError;
    expect(err.message).not.toContain(SECRET);
    expect(JSON.stringify(err.problems)).not.toContain(SECRET);
    expect(String(err.stack)).not.toContain(SECRET);
  });

  it("formats an empty problem list without throwing", () => {
    expect(() => formatBuildEnvProblems([])).not.toThrow();
  });

  it("does not echo a user-controlled value even if it also happens to be a key name", () => {
    const message = formatBuildEnvProblems(findBuildEnvProblems({ VITE_API_BASE_URL: "todo", VITE_GOOGLE_CLIENT_ID: REAL_CLIENT_ID }));
    expect(message).not.toContain("todo");
  });

  it("BuildConfigError is identifiable by name for build tooling", () => {
    const err = new BuildConfigError([{ key: "K", reason: "missing" }]);
    expect(err.name).toBe("BuildConfigError");
    expect(err).toBeInstanceOf(Error);
  });
});
