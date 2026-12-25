// Tests for the live-canary skip conditions: a live run holding the keys of one
// stream stays green, a run without the keys or without LIVE=1 stays red.
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { allowedSkips } from "./allowed-skips.ts";
import { judgeRun, type NotRun } from "./reporter.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const file = `${root}packages/e2e/src/live-canary.test.ts`;

const AGW_NAMES = [
  "live canary > agw: submit→poll→mapping finds PERSON in the canary",
  "live canary > agw: the tail of a full chunk of token-dense text is still read",
];
const PI_NAME = "live canary > pi: slim profile returns a completed scan of the canary";

const skipped = (name: string): NotRun => ({ file, name, todo: false });

// A one-key pi setup: the variable names hold synthetic values, no real credential.
const PI_KEYS = {
  LIVE_PI_PROVIDER_ID: "fixture-provider",
  LIVE_PI_MODEL_ID: "fixture-model",
  LIVE_PI_API_KEY_ENV: "FIXTURE_PI_KEY",
  FIXTURE_PI_KEY: "fixture-key",
};

const withEnv = (vars: Readonly<Record<string, string>>): void => {
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("live canary skips", () => {
  it("lists the canary tests whole", () => {
    const names = allowedSkips
      .filter((skip) => skip.file === "packages/e2e/src/live-canary.test.ts")
      .flatMap((skip) => [...skip.names]);
    expect(names).toEqual(expect.arrayContaining([...AGW_NAMES, PI_NAME]));
  });

  it("rejects the canary skips of a run without LIVE=1", () => {
    withEnv({ ...PI_KEYS });
    expect(
      judgeRun({ executed: 1, notRun: [...AGW_NAMES, PI_NAME].map(skipped), minimum: 1 }),
    ).toHaveLength(3);
  });
});

describe("live canary key conditions", () => {
  it("accepts the agw skips in a live run that holds only the pi keys", () => {
    withEnv({ LIVE: "1", ...PI_KEYS });
    expect(judgeRun({ executed: 1, notRun: AGW_NAMES.map(skipped), minimum: 1 })).toEqual([]);
  });

  it("accepts the pi skip in a live run that holds only the agw keys", () => {
    withEnv({ LIVE: "1", AGW_API_KEY: "k", AGW_USER_ID: "u", AGW_BASE_URL: "https://x.invalid" });
    expect(judgeRun({ executed: 1, notRun: [skipped(PI_NAME)], minimum: 1 })).toEqual([]);
  });

  it("keeps a live run of both streams green only through the keys, never through skips", () => {
    withEnv({
      LIVE: "1",
      AGW_API_KEY: "k",
      AGW_USER_ID: "u",
      AGW_BASE_URL: "https://x.invalid",
      ...PI_KEYS,
    });
    expect(judgeRun({ executed: 1, notRun: [skipped(PI_NAME)], minimum: 1 })).toHaveLength(1);
    expect(judgeRun({ executed: 1, notRun: AGW_NAMES.map(skipped), minimum: 1 })).toHaveLength(2);
  });

  it("treats a pi key variable naming an empty key as missing", () => {
    withEnv({ LIVE: "1", LIVE_PI_PROVIDER_ID: "p", LIVE_PI_MODEL_ID: "m", FIXTURE_PI_KEY: "" });
    vi.stubEnv("LIVE_PI_API_KEY_ENV", "FIXTURE_PI_KEY");
    expect(judgeRun({ executed: 1, notRun: [skipped(PI_NAME)], minimum: 1 })).toEqual([]);
  });
});
