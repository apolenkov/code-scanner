import { execFileSync } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { CustomDetectorSpec } from "@codescan/core";
import { expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { createMutableArray, createMutableMap } from "../../ui/lifecycle/mutable-collections.js";
import type { ExecProbe, PreflightDeps, PreflightInput } from "../preflight.js";
import { runPreflight } from "../preflight.js";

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

async function splitStep0001(code: string, target: string, marker: string): Promise<void> {
  const issues = execFileSync(
    process.execPath,
    // tsx maps preflight.ts's ./loopback-url.js import to its .ts source;
    // the source condition avoids needing a built @codescan/core.
    [
      "--import",
      import.meta.resolve("tsx"),
      "--conditions=source",
      "--input-type=module",
      "-e",
      code,
    ],
    { cwd: target, encoding: "utf8", timeout: 15_000 },
  );
  expect(JSON.parse(issues)).toEqual([]);
  expect(await readFile(marker, "utf8")).toBe("operator\n");
}

function splitStep0002(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  expect(report.issues).toEqual([]);
  expect(commands).toEqual(["git"]);
  expect(urls).toEqual([]);
}

async function splitStep0003(target: string, operator: string, marker: string): Promise<void> {
  const code = `
        import { runPreflight } from ${JSON.stringify(new URL("../preflight.ts", import.meta.url).href)};
        import { execProbe } from ${JSON.stringify(new URL("../../stream-activity/tool-probe.ts", import.meta.url).href)};
        const report = await runPreflight(${JSON.stringify(baseInput({ targetDir: target, configDir: operator, streams: ["checker"], customDetectors: [{ id: "checker", kind: "command", command: "./checker", args: [] }] }))}, {
          exec: execProbe({ PATH: ${JSON.stringify(process.env.PATH)} }), env: {},
          probeUrl: async () => ({ ok: true }), exists: async (path) => path === ${JSON.stringify(target)},
        });
        process.stdout.write(JSON.stringify(report.issues));
      `;
  await splitStep0001(code, target, marker);
}

function splitStep0004(
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  cmd: string,
): Promise<ExecProbe> {
  commands.push(cmd);
  return Promise.resolve(ok);
}

function splitStep0005(
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  url: string,
): Promise<{ ok: true }> {
  urls.push(url);
  return Promise.resolve({ ok: true });
}

function splitStep0006(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0002(report, commands, urls);
}

export function splitStep0007(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0006(report, commands, urls);
}

type SplitObject0001Type = Pick<
  NonNullable<Partial<PreflightInput> | undefined>,
  "customDetectors"
>;

export function splitObject0001(): SplitObject0001Type {
  return {
    customDetectors: [
      {
        id: "disabled-command",
        kind: "command",
        command: "synthetic-checker",
        args: [],
        headersEnv: { Authorization: "SYNTHETIC_MISSING_KEY" },
      },
      {
        id: "disabled-http",
        kind: "http",
        endpoint: "https://disabled.invalid/check",
        headersEnv: { Authorization: "SYNTHETIC_MISSING_KEY" },
        kindMap: {},
      },
    ],
  };
}

type SplitObject0002Type = Pick<
  NonNullable<Partial<PreflightDeps> | undefined>,
  "exec" | "probeUrl"
>;

function splitObject0002(
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): SplitObject0002Type {
  return {
    exec: (cmd) => {
      commands.push(cmd);
      return Promise.resolve(ok);
    },
    probeUrl: (url) => {
      urls.push(url);
      return Promise.resolve({ ok: true });
    },
  };
}

type SplitObject0003Type = Pick<
  NonNullable<Partial<PreflightDeps> | undefined>,
  "env" | "exec" | "probeUrl"
>;

export function splitObject0003(
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): SplitObject0003Type {
  return {
    env: {},
    exec: (cmd) => {
      return splitStep0004(commands, cmd);
    },
    probeUrl: (url) => {
      return splitStep0005(urls, url);
    },
  };
}

type SplitArray0001Type = string[];

export function splitArray0001(): SplitArray0001Type {
  return ["git", "-c", "core.fsmonitor=false", "rev-parse", "--is-inside-work-tree", "/repo"];
}

export async function splitStep0021(
  operator: string,
  target: string,
  marker: string,
): Promise<void> {
  await forEachSequential(
    [
      [operator, "operator"],
      [target, "target"],
    ] as const,
    async ([directory, name]) => {
      const checker = join(directory, "checker");
      const markerLine = `${name}\n`;
      await writeFile(
        checker,
        `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(markerLine)});\n`,
      );
      await chmod(checker, 0o700);
    },
  );
  await splitStep0003(target, operator, marker);
}

export async function splitStep0022(): Promise<void> {
  const endpoint =
    "https://SYNTHETIC_USER:SYNTHETIC_PASSWORD@example.invalid/check?key=SYNTHETIC_QUERY#SYNTHETIC_FRAGMENT";
  const report = await runPreflight(
    baseInput({
      streams: ["http-check"],
      customDetectors: [{ id: "http-check", kind: "http", endpoint, kindMap: {} }],
    }),
    baseDeps({
      probeUrl: () => Promise.resolve({ ok: false, detail: `SYNTHETIC_CAUSE ${endpoint}` }),
    }),
  );
  expect(report.issues).toHaveLength(1);
  expect(report.issues[0]).toContain("https://example.invalid");
  expect(JSON.stringify(report)).not.toContain("SYNTHETIC_");
  expect(JSON.stringify(report)).not.toContain("/check");
}

export async function splitStep0023(): Promise<void> {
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
}

export function splitStep0024(): void {
  it("OSS preflight does not require external judge credentials", async () => {
    const report = await runPreflight(baseInput({ streams: ["oss"] }), baseDeps({ env: {} }));
    expect(report.issues).toEqual([]);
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
}

export async function splitStep0025(
  piProvider: Partial<import("@codescan/core").PiProviderConfig> | undefined,
  noSection: {
    targetDir: string;
    configDir: string;
    streams: readonly string[];
    ossTools?: readonly string[];
    customDetectors: readonly CustomDetectorSpec[];
    internalDomainCount: number;
    agwBaseUrl: string | undefined;
    piProfileDir: string;
    piPinned?: boolean;
    piProviderDeferred?: boolean;
  },
): Promise<void> {
  expect(piProvider).toBeDefined();
  const commands = createMutableArray<string>();
  const urls = createMutableArray<string>();
  const deps = baseDeps({
    ...splitObject0002(commands, urls),
  });
  const none = await runPreflight(noSection, deps);
  expect(none.issues).toHaveLength(1);
  expect(none.issues[0]).toContain("providerId, apiKeyEnv, modelId");
  const partial = await runPreflight({ ...noSection, piProvider: { providerId: "p" } }, deps);
  expect(partial.issues).toHaveLength(1);
  expect(partial.issues[0]).toMatch(/missing: apiKeyEnv, modelId$/u);
  expect(commands.filter((cmd) => cmd === "pi")).toEqual([]);
  expect(urls).toEqual([]);
}

export async function splitStep0026(
  spec: import("@codescan/core").CustomCommandSpec,
): Promise<void> {
  const missing = await runPreflight(
    baseInput({ streams: ["linter"], customDetectors: [spec] }),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "corp-lint" ? notFound("ENOENT") : ok),
    }),
  );
  expect(missing.issues).toContainEqual(expect.stringContaining('"corp-lint" not found'));
  const present = await runPreflight(
    baseInput({ streams: ["linter"], customDetectors: [spec] }),
    baseDeps({
      exec: (cmd) => Promise.resolve(cmd === "corp-lint" ? failed("exit 1") : ok),
    }),
  );
  expect(present.issues).toEqual([]);
}

export async function splitStep0029(): Promise<void> {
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
}

export async function splitStep0030(): Promise<void> {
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
}

export async function splitStep0031(
  spec: import("@codescan/core").CustomCommandSpec,
): Promise<void> {
  const cwds = createMutableMap<string, string | undefined>();
  await runPreflight(
    baseInput({ streams: ["pi", "oss", "mine"], customDetectors: [spec] }),
    baseDeps({
      exec: (cmd, _args, cwd) => {
        cwds.set(cmd, cwd);
        return Promise.resolve(ok);
      },
    }),
  );
  expect(cwds.get("git")).toBe("/repo");
  expect(cwds.get("my-detector")).toBe("/cfg");
  ["gitleaks", "pi"].forEach((tool) => {
    {
      expect(cwds.has(tool)).toBe(true);
      expect(cwds.get(tool)).toBeUndefined();
    }
  });
}

export async function splitStep0032(): Promise<void> {
  const spec: CustomDetectorSpec = {
    id: "extcheck",
    kind: "http",
    endpoint: "https://extcheck.example/check",
    headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
    kindMap: { "*": "agw-entity" },
  };
  const report = await runPreflight(
    baseInput({ streams: ["extcheck"], customDetectors: [spec] }),
    baseDeps({ env: {} }),
  );
  expect(report.issues).toContainEqual(expect.stringContaining("EXTCHECK_API_KEY"));
  expect(report.issues).toContainEqual(expect.stringContaining("extcheck"));
}
