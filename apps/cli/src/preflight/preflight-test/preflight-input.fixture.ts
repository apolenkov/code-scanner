import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import type { MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import type { ExecProbe, PreflightDeps, PreflightInput } from "../preflight.js";

export const ok: ExecProbe = { ok: true };

export const notFound = (detail: string): ExecProbe => ({
  ok: false,
  reason: "not-found",
  detail,
});

export const failed = (detail: string): ExecProbe => ({
  ok: false,
  reason: "failed",
  detail,
});

export const baseInput = (over: Partial<PreflightInput> = {}): PreflightInput => ({
  targetDir: "/repo",
  configDir: "/cfg",
  streams: ["agw", "pi", "oss"],
  customDetectors: [],
  internalDomainCount: 3,
  agwBaseUrl: "https://agw.example/v1",
  piProfileDir: "/pkg/pi-profile",
  piProvider: TEST_PI_PROVIDER,
  ...over,
});

export const baseDeps = (over: Partial<PreflightDeps> = {}): PreflightDeps => ({
  exec: () => Promise.resolve(ok),
  env: {
    AGW_API_KEY: "k",
    AGW_USER_ID: "u",
    TEST_PI_API_KEY: "d",
  },
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
  ...over,
});

export const recordingExec =
  (commands: MutableArray<string>): PreflightDeps["exec"] =>
  (cmd) => {
    commands.push(cmd);
    return Promise.resolve(ok);
  };

export const recordingProbe =
  (urls: MutableArray<string>): PreflightDeps["probeUrl"] =>
  (url) => {
    urls.push(url);
    return Promise.resolve({ ok: true });
  };

export const recordingDeps = (
  commands: MutableArray<string>,
  urls: MutableArray<string>,
  env?: PreflightDeps["env"],
): PreflightDeps =>
  baseDeps({
    ...(env === undefined ? {} : { env }),
    exec: recordingExec(commands),
    probeUrl: recordingProbe(urls),
  });
