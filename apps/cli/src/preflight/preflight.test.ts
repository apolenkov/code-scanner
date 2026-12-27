import { expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "../pi/provider.fixture.js";
import { createMutableArray, createMutableMap } from "../state/mutable-collections.js";
import { runPreflight } from "./preflight.js";
import {
  customCommandDetector,
  disabledDetectorInput,
  extcheckHttpDetector,
  httpCheckDetector,
  linterCommandDetector,
} from "./preflight-test/preflight-custom-detectors.fixture.js";
import {
  baseDeps,
  baseInput,
  failed,
  notFound,
  ok,
  recordingDeps,
} from "./preflight-test/preflight-input.fixture.js";
import { runRelativeCommandProbe } from "./preflight-test/relative-command.fixture.js";

it("probes a relative command from the config dir, not the target or launch dir", async () => {
  const { issues, marker } = await runRelativeCommandProbe();
  expect(JSON.parse(issues)).toEqual([]);
  expect(marker).toBe("operator\n");
});

it("probes the custom command in the config dir; gitleaks and pi inherit the launch dir", async () => {
  const commandDirectories = createMutableMap<string, string | undefined>();
  await runPreflight(
    baseInput({ streams: ["pi", "oss", "mine"], customDetectors: [customCommandDetector] }),
    baseDeps({
      exec: (cmd, _args, cwd) => {
        commandDirectories.set(cmd, cwd);
        return Promise.resolve(ok);
      },
    }),
  );
  expect(commandDirectories.get("git")).toBe("/repo");
  expect(commandDirectories.get("my-detector")).toBe("/cfg");
  expect(commandDirectories.has("gitleaks")).toBe(true);
  expect(commandDirectories.get("gitleaks")).toBeUndefined();
  expect(commandDirectories.has("pi")).toBe(true);
  expect(commandDirectories.get("pi")).toBeUndefined();
});

it("git repo check runs rev-parse in the target dir", async () => {
  const calls = createMutableArray<(string | undefined)[]>();
  await runPreflight(
    baseInput(),
    baseDeps({
      exec: (cmd, args, cwd) => {
        calls.push([cmd, ...args, cwd ?? "<inherited>"]);
        return Promise.resolve(ok);
      },
    }),
  );
  expect(calls[0]).toEqual([
    "git",
    "-c",
    "core.fsmonitor=false",
    "rev-parse",
    "--is-inside-work-tree",
    "/repo",
  ]);
});

it("missing target dir → names the path, not a missing git", async () => {
  const calls = createMutableArray<string>();
  const report = await runPreflight(
    baseInput(),
    baseDeps({
      exists: (path) => Promise.resolve(path !== "/repo"),
      exec: (cmd) => {
        calls.push(cmd);
        return Promise.resolve(ok);
      },
    }),
  );
  expect(report.issues[0]).toBe('preflight: "/repo" does not exist');
  expect(calls).not.toContain("git");
});

it("not a git repo → actionable issue", async () => {
  const report = await runPreflight(
    baseInput(),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "git" ? failed("not a git repository") : ok),
    }),
  );
  expect(report.issues[0]).toContain("not a readable git repository");
  expect(report.issues[0]).toContain("/repo");
});

it("missing gitleaks → 'install gitleaks (brew install gitleaks)'", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["oss"] }),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "gitleaks" ? notFound("spawn gitleaks ENOENT") : ok),
    }),
  );
  expect(report.issues).toEqual([
    expect.stringContaining("install gitleaks (brew install gitleaks)"),
  ]);
});

it("rejects a gitleaks binary that does not support the dir command", async () => {
  const calls = createMutableArray<string[]>();
  const report = await runPreflight(
    baseInput({ streams: ["oss"] }),
    baseDeps({
      exec: (cmd, args) => {
        calls.push([cmd, ...args]);
        return Promise.resolve(
          cmd === "gitleaks" && args[0] === "dir" ? failed("unknown command dir") : ok,
        );
      },
    }),
  );

  expect(calls).toContainEqual(["gitleaks", "--version"]);
  expect(calls).toContainEqual(["gitleaks", "dir", "--help"]);
  expect(report.issues).toContainEqual(expect.stringContaining("supports gitleaks dir"));
});

it("FIO-only OSS selection does not require gitleaks", async () => {
  const calls = createMutableArray<string>();
  const report = await runPreflight(
    baseInput({ streams: ["oss"], ossTools: ["fio"] }),
    baseDeps({
      exec: (cmd) => {
        calls.push(cmd);
        return Promise.resolve(cmd === "gitleaks" ? notFound("spawn gitleaks ENOENT") : ok);
      },
    }),
  );

  expect(report.issues).toEqual([]);
  expect(calls).toContain("git");
  expect(calls).not.toContain("gitleaks");
});

it.each([
  { tools: [], message: "at least one" },
  { tools: ["gitleaks", "typo"], message: 'unknown OSS tool "typo"' },
])("rejects invalid OSS tool selection $tools", async ({ tools, message }) => {
  const calls = createMutableArray<string>();
  const report = await runPreflight(
    baseInput({ streams: ["oss"], ossTools: tools }),
    baseDeps({
      exec: (cmd) => {
        calls.push(cmd);
        return Promise.resolve(ok);
      },
    }),
  );

  expect(report.issues).toContainEqual(expect.stringContaining(message));
  expect(calls).not.toContain("gitleaks");
});

it("disabled streams are not checked", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["oss"] }),
    baseDeps({
      env: {}, // no AGW/gateway keys — must NOT matter
      exec: () => Promise.resolve(ok),
    }),
  );
  expect(report.issues).toEqual([]);
});

it("OSS preflight does not require external judge credentials", async () => {
  const report = await runPreflight(baseInput({ streams: ["oss"] }), baseDeps({ env: {} }));
  expect(report.issues).toEqual([]);
});

it("missing AGW env vars are named and actionable", async () => {
  const report = await runPreflight(baseInput({ streams: ["agw"] }), baseDeps({ env: {} }));
  expect(report.issues).toContainEqual(expect.stringContaining("export AGW_API_KEY"));
  expect(report.issues).toContainEqual(expect.stringContaining("export AGW_USER_ID"));
});

it("the configured key variable is named for the pi stream", async () => {
  const report = await runPreflight(baseInput({ streams: ["pi"] }), baseDeps({ env: {} }));
  expect(report.issues).toContainEqual(expect.stringContaining("export TEST_PI_API_KEY"));
});

it("missing external-stream keys suggest the local --streams oss run once, outside the issues", async () => {
  const report = await runPreflight(baseInput({ streams: ["agw", "pi"] }), baseDeps({ env: {} }));
  expect(report.hints).toEqual([expect.stringContaining("--streams oss")]);
  expect(report.issues.join("\n")).not.toContain("--streams oss");
});

it("missing pi names its package and ONBOARDING.md, the hint stays separate", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["pi"] }),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "pi" ? notFound("spawn pi ENOENT") : ok),
    }),
  );
  const text = report.issues.join("\n");
  expect(text).toContain("@earendil-works/pi-coding-agent");
  expect(text).toContain("details in ONBOARDING.md");
  expect(text).toContain("npm install -g @earendil-works/pi-coding-agent");
  expect(text).not.toContain("--streams oss");
  expect(report.hints).toHaveLength(1);
});

it("a failed oss stream (missing gitleaks) gets no external-services hint", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["oss"] }),
    baseDeps({
      env: {},
      exec: (cmd) => Promise.resolve(cmd === "gitleaks" ? notFound("spawn gitleaks ENOENT") : ok),
    }),
  );
  expect(report.issues).not.toEqual([]);
  expect(report.hints).toEqual([]);
});

it("AGW health probe failure is an issue", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["agw"] }),
    baseDeps({
      probeUrl: () => Promise.resolve({ ok: false, detail: "ETIMEDOUT" }),
    }),
  );
  expect(report.issues).toContainEqual(expect.stringContaining("AGW health check failed"));
});

it.each([
  ["HTTP 503", "HTTP 503"],
  ["SYNTHETIC_CAUSE https://example.invalid/private-path", "unreachable"],
  [undefined, "unreachable"],
])("reports an AGW origin and only safe probe detail (%s)", async (detail, expected) => {
  const report = await runPreflight(
    baseInput({ streams: ["agw"], agwBaseUrl: "http://127.0.0.1:9/v1" }),
    baseDeps({
      probeUrl: () => Promise.resolve(detail === undefined ? { ok: false } : { ok: false, detail }),
    }),
  );
  expect(report.issues).toHaveLength(1);
  expect(report.issues[0]).toContain(`http://127.0.0.1:9; ${expected}`);
  expect(report.issues[0]).not.toContain("/v1");
  expect(report.issues[0]).not.toContain("SYNTHETIC_CAUSE");
});

it("collects multiple issues at once", async () => {
  const report = await runPreflight(
    baseInput(),
    baseDeps({
      env: {},
      exec: () => Promise.resolve(notFound("ENOENT")),
    }),
  );
  expect(report.issues.length).toBeGreaterThanOrEqual(4);
});

it("notes that unpinned pi results are not reused, without pin values", async () => {
  const report = await runPreflight(baseInput({ piPinned: false }), baseDeps());
  const note = report.notes.find((line) => line.startsWith("pi results"));
  expect(note).toContain("modelRevision");
  expect(note).toContain("routeFingerprint");
  expect(note).toContain("--config");
});

it("stays quiet about pi result reuse when pi is pinned", async () => {
  const report = await runPreflight(baseInput({ piPinned: true }), baseDeps());
  expect(report.notes.some((line) => line.startsWith("pi results"))).toBe(false);
});

it("stays quiet about pi result reuse when pi is off", async () => {
  const report = await runPreflight(baseInput({ piPinned: false, streams: ["oss"] }), baseDeps());
  expect(report.notes.some((line) => line.startsWith("pi results"))).toBe(false);
});

it("stays quiet about pi result reuse when pin state is unspecified", async () => {
  const report = await runPreflight(baseInput(), baseDeps());
  expect(report.notes.some((line) => line.startsWith("pi results"))).toBe(false);
});

it("names every missing pi provider field and runs and probes nothing", async () => {
  const { piProvider, ...noSection } = baseInput({ streams: ["pi"] });
  expect(piProvider).toBeDefined();
  const commands = createMutableArray<string>();
  const urls = createMutableArray<string>();
  const deps = recordingDeps(commands, urls);
  const none = await runPreflight(noSection, deps);
  expect(none.issues).toHaveLength(1);
  expect(none.issues[0]).toContain("providerId, apiKeyEnv, modelId");
  const partial = await runPreflight({ ...noSection, piProvider: { providerId: "p" } }, deps);
  expect(partial.issues).toHaveLength(1);
  expect(partial.issues[0]).toMatch(/missing: apiKeyEnv, modelId, baseUrl$/u);
  expect(commands.filter((cmd) => cmd === "pi")).toEqual([]);
  expect(urls).toEqual([]);
});

it.each(["AGW_API_KEY", "CODESCAN_BASELINE_KEY", "CODESCAN_UI_TOKEN"])(
  "refuses the key variable %s of another stream or of the scanner",
  async (apiKeyEnv) => {
    const report = await runPreflight(
      baseInput({ streams: ["pi"], piProvider: { ...TEST_PI_PROVIDER, apiKeyEnv } }),
      baseDeps({ env: { [apiKeyEnv]: "foreign-secret" } }),
    );
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]).toContain("belongs to another stream");
    expect(report.issues[0]).not.toContain("foreign-secret");
  },
);

it("checks only the executable and profile while the provider is deferred", async () => {
  const { piProvider, ...noSection } = baseInput({ streams: ["pi"] });
  expect(piProvider).toBeDefined();
  const report = await runPreflight(
    { ...noSection, piProviderDeferred: true },
    baseDeps({ env: {} }),
  );
  expect(report.issues).toEqual([]);
});

it("pi slim profile files are checked", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["pi"] }),
    baseDeps({
      exists: (path) => Promise.resolve(!path.endsWith("models.json")),
    }),
  );
  expect(report.issues).toContainEqual(expect.stringContaining("models.json"));
});

it("never probes or requires credentials for disabled custom detectors", async () => {
  const commands = createMutableArray<string>();
  const urls = createMutableArray<string>();
  const report = await runPreflight(
    baseInput({
      streams: ["oss"],
      ossTools: ["fio"],
      ...disabledDetectorInput,
    }),
    recordingDeps(commands, urls, {}),
  );
  expect(report.issues).toEqual([]);
  expect(commands).toEqual(["git"]);
  expect(urls).toEqual([]);
});

it("keeps custom HTTP endpoint credentials and arbitrary transport causes out of issues", async () => {
  const endpoint =
    "https://SYNTHETIC_USER:SYNTHETIC_PASSWORD@example.invalid/check?key=SYNTHETIC_QUERY#SYNTHETIC_FRAGMENT";
  const report = await runPreflight(
    baseInput({
      streams: ["http-check"],
      customDetectors: [httpCheckDetector(endpoint)],
    }),
    baseDeps({
      probeUrl: () => Promise.resolve({ ok: false, detail: `SYNTHETIC_CAUSE ${endpoint}` }),
    }),
  );
  expect(report.issues).toHaveLength(1);
  expect(report.issues[0]).toContain("https://example.invalid");
  expect(JSON.stringify(report)).not.toContain("SYNTHETIC_");
  expect(JSON.stringify(report)).not.toContain("/check");
});

it("custom detector: missing headersEnv var names var + id", async () => {
  const report = await runPreflight(
    baseInput({ streams: ["extcheck"], customDetectors: [extcheckHttpDetector] }),
    baseDeps({ env: {} }),
  );
  expect(report.issues).toContainEqual(expect.stringContaining("EXTCHECK_API_KEY"));
  expect(report.issues).toContainEqual(expect.stringContaining("extcheck"));
});

it("custom command detector: missing binary is an issue", async () => {
  const missing = await runPreflight(
    baseInput({ streams: ["linter"], customDetectors: [linterCommandDetector] }),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "corp-lint" ? notFound("ENOENT") : ok),
    }),
  );
  expect(missing.issues).toContainEqual(expect.stringContaining('"corp-lint" not found'));
});

it("custom command detector: non-zero --version is not an issue", async () => {
  const present = await runPreflight(
    baseInput({ streams: ["linter"], customDetectors: [linterCommandDetector] }),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "corp-lint" ? failed("exit 1") : ok),
    }),
  );
  expect(present.issues).toEqual([]);
});

it("passes cleanly when everything is available", async () => {
  const report = await runPreflight(baseInput(), baseDeps());
  expect(report.issues).toEqual([]);
  expect(report.notes).toEqual(["internal domains: 3 (seed + --domains-file + NO_PROXY)"]);
});

it("rejects a missing Pi address before invoking Pi or probing a model", async () => {
  const commands = createMutableArray<string>();
  const urls = createMutableArray<string>();
  const { providerId, apiKeyEnv, modelId } = TEST_PI_PROVIDER;
  const result = await runPreflight(
    baseInput({ streams: ["pi"], piProvider: { providerId, apiKeyEnv, modelId } }),
    recordingDeps(commands, urls),
  );
  expect(result.issues).toEqual([expect.stringContaining("baseUrl")]);
  expect(commands).not.toContain("pi");
  expect(urls).toEqual([]);
});
