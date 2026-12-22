// Tests for demo mode parsing and credential planning.
import { describe, expect, it } from "vitest";

import { parseDemoMode, planDemoRun } from "./demo-config.js";

const COMPLETE_ENV = {
  AGW_API_KEY: "agw-key",
  AGW_USER_ID: "agw-user",
  DEMO_CONFIG_PATH: "/synthetic/pi.config.json",
  AGW_BASE_URL: "https://agw.example.invalid/v1",
};

describe("planDemoRun", () => {
  it("plans the main command as three-stream full Pi", () => {
    expect(planDemoRun("full", COMPLETE_ENV)).toEqual({
      mode: "full",
      streams: ["agw", "oss", "pi"],
      missingCredentials: [],
      credentialEnv: COMPLETE_ENV,
    });
  });

  it("rejects the removed triage mode", () => {
    expect(() => parseDemoMode("triage")).toThrow("unknown demo mode: triage");
    expect(parseDemoMode(undefined)).toBe("full");
  });

  it("keeps local mode explicitly OSS-only without external-stream credentials", () => {
    expect(planDemoRun("local", {})).toEqual({
      mode: "local",
      streams: ["oss"],
      missingCredentials: [],
      credentialEnv: {},
    });
  });
});

describe("demo credential planning", () => {
  it("keeps the three-stream route and refuses a partial credential set", () => {
    const plan = planDemoRun("full", { AGW_API_KEY: "agw-key" });
    expect(plan.streams).toEqual(["agw", "oss", "pi"]);
    expect(plan.missingCredentials).toEqual(["AGW_USER_ID", "DEMO_CONFIG_PATH", "AGW_BASE_URL"]);
    expect(plan.credentialEnv).toEqual({});
  });

  it("treats blank credentials as missing without rendering their values", () => {
    const plan = planDemoRun("full", { ...COMPLETE_ENV, AGW_API_KEY: "  " });
    expect(plan.missingCredentials).toEqual(["AGW_API_KEY"]);
    expect(plan.credentialEnv).toEqual({});
  });
});
