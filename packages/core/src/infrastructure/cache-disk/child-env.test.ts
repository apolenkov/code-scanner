import { afterEach, describe, expect, it, vi } from "vitest";

import { safeChildEnv } from "./child-env.js";

describe("safeChildEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("forwards only the allowlisted keys", () => {
    vi.stubEnv("PATH", "/bin");
    vi.stubEnv("GIT_DIR", "/elsewhere");
    vi.stubEnv("GITLEAKS_CONFIG", "/elsewhere.toml");
    const env = safeChildEnv();
    expect(env.PATH).toBe("/bin");
    expect(env.GIT_DIR).toBeUndefined();
    expect(env.GITLEAKS_CONFIG).toBeUndefined();
  });
});
