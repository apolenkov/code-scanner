import { execFileSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CustomDetectorSpec } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "./pi/provider.fixture.js";
import type { ExecProbe, PreflightDeps, PreflightInput } from "./preflight.js";
import { runPreflight } from "./preflight.js";

const ok: ExecProbe = { ok: true };
const notFound = (detail: string): ExecProbe => ({
  ok: false,
  reason: "not-found",
  detail,
});
const failed = (detail: string): ExecProbe => ({
  ok: false,
  reason: "failed",
  detail,
});

const baseInput = (over: Partial<PreflightInput> = {}): PreflightInput => ({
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

const baseDeps = (over: Partial<PreflightDeps> = {}): PreflightDeps => ({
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

describe("runPreflight", () => {
  it("probes a relative command from the config dir, not the target or launch dir", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-preflight-"));
    try {
      const operator = join(root, "operator");
      const target = join(root, "target");
      await mkdir(operator);
      await mkdir(target);
      execFileSync("/usr/bin/git", ["init", "--quiet", target]);
      const marker = join(root, "marker");
      for (const [directory, name] of [
        [operator, "operator"],
        [target, "target"],
      ] as const) {
        const checker = join(directory, "checker");
        const markerLine = `${name}\n`;
        await writeFile(
          checker,
          `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(markerLine)});\n`,
        );
        await chmod(checker, 0o700);
      }
      const code = `
        import { runPreflight } from ${JSON.stringify(new URL("./preflight.ts", import.meta.url).href)};
        import { execProbe } from ${JSON.stringify(new URL("./tool-probe.ts", import.meta.url).href)};
        const report = await runPreflight(${JSON.stringify(baseInput({ targetDir: target, configDir: operator, streams: ["checker"], customDetectors: [{ id: "checker", kind: "command", command: "./checker", args: [] }] }))}, {
          exec: execProbe({ PATH: ${JSON.stringify(process.env.PATH)} }), env: {},
          probeUrl: async () => ({ ok: true }), exists: async (path) => path === ${JSON.stringify(target)},
        });
        process.stdout.write(JSON.stringify(report.issues));
      `;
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
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("never probes or requires credentials for disabled custom detectors", async () => {
    const commands: string[] = [];
    const urls: string[] = [];
    const report = await runPreflight(
      baseInput({
        streams: ["oss"],
        ossTools: ["fio"],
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
      }),
      baseDeps({
        env: {},
        exec: (cmd) => {
          commands.push(cmd);
          return Promise.resolve(ok);
        },
        probeUrl: (url) => {
          urls.push(url);
          return Promise.resolve({ ok: true });
        },
      }),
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
        customDetectors: [
          { id: "http-check", kind: "http", endpoint, kindMap: {} },
        ],
      }),
      baseDeps({
        probeUrl: () =>
          Promise.resolve({ ok: false, detail: `SYNTHETIC_CAUSE ${endpoint}` }),
      }),
    );
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]).toContain("https://example.invalid");
    expect(JSON.stringify(report)).not.toContain("SYNTHETIC_");
    expect(JSON.stringify(report)).not.toContain("/check");
  });

  it("passes cleanly when everything is available", async () => {
    const report = await runPreflight(baseInput(), baseDeps());
    expect(report.issues).toEqual([]);
    expect(report.notes).toEqual([
      "internal domains: 3 (seed + --domains-file + NO_PROXY)",
    ]);
  });

  it("notes that unpinned pi results are not reused, without pin values", async () => {
    const report = await runPreflight(
      baseInput({ piPinned: false }),
      baseDeps(),
    );
    const note = report.notes.find((line) => line.startsWith("pi results"));
    expect(note).toContain("modelRevision");
    expect(note).toContain("routeFingerprint");
    expect(note).toContain("--config");
  });

  it("stays quiet about pins when pi is pinned, off, or unspecified", async () => {
    for (const over of [
      { piPinned: true },
      { piPinned: false, streams: ["oss"] },
      {},
    ]) {
      const report = await runPreflight(baseInput(over), baseDeps());
      expect(report.notes.some((line) => line.startsWith("pi results"))).toBe(
        false,
      );
    }
  });

  it("probes the custom command in the config dir; gitleaks and pi inherit the launch dir", async () => {
    const spec: CustomDetectorSpec = {
      id: "mine",
      kind: "command",
      command: "my-detector",
      args: [],
    };
    const cwds = new Map<string, string | undefined>();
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
    for (const tool of ["gitleaks", "pi"]) {
      expect(cwds.has(tool)).toBe(true);
      expect(cwds.get(tool)).toBeUndefined();
    }
  });

  it("git repo check runs rev-parse in the target dir", async () => {
    const calls: (string | undefined)[][] = [];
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
    const calls: string[] = [];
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
        exec: (cmd) =>
          Promise.resolve(cmd === "git" ? failed("not a git repository") : ok),
      }),
    );
    expect(report.issues[0]).toContain("not a readable git repository");
    expect(report.issues[0]).toContain("/repo");
  });

  it("missing gitleaks → 'install gitleaks (brew install gitleaks)'", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["oss"] }),
      baseDeps({
        exec: (cmd) =>
          Promise.resolve(
            cmd === "gitleaks" ? notFound("spawn gitleaks ENOENT") : ok,
          ),
      }),
    );
    expect(report.issues).toEqual([
      expect.stringContaining("install gitleaks (brew install gitleaks)"),
    ]);
  });

  it("rejects a gitleaks binary that does not support the dir command", async () => {
    const calls: string[][] = [];
    const report = await runPreflight(
      baseInput({ streams: ["oss"] }),
      baseDeps({
        exec: (cmd, args) => {
          calls.push([cmd, ...args]);
          return Promise.resolve(
            cmd === "gitleaks" && args[0] === "dir"
              ? failed("unknown command dir")
              : ok,
          );
        },
      }),
    );

    expect(calls).toContainEqual(["gitleaks", "--version"]);
    expect(calls).toContainEqual(["gitleaks", "dir", "--help"]);
    expect(report.issues).toContainEqual(
      expect.stringContaining("supports gitleaks dir"),
    );
  });

  it("FIO-only OSS selection does not require gitleaks", async () => {
    const calls: string[] = [];
    const report = await runPreflight(
      baseInput({ streams: ["oss"], ossTools: ["fio"] }),
      baseDeps({
        exec: (cmd) => {
          calls.push(cmd);
          return Promise.resolve(
            cmd === "gitleaks" ? notFound("spawn gitleaks ENOENT") : ok,
          );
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
  ])(
    "rejects invalid OSS tool selection $tools",
    async ({ tools, message }) => {
      const calls: string[] = [];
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
    },
  );

  it("disabled streams are not checked", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["oss"] }),
      baseDeps({
        env: {}, // no AGW/шлюз keys — must NOT matter
        exec: () => Promise.resolve(ok),
      }),
    );
    expect(report.issues).toEqual([]);
  });

  it("missing AGW env vars are named and actionable", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["agw"] }),
      baseDeps({ env: {} }),
    );
    expect(report.issues).toContainEqual(
      expect.stringContaining("export AGW_API_KEY"),
    );
    expect(report.issues).toContainEqual(
      expect.stringContaining("export AGW_USER_ID"),
    );
  });

  it("the configured key variable is named for the pi stream", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["pi"] }),
      baseDeps({ env: {} }),
    );
    expect(report.issues).toContainEqual(
      expect.stringContaining("export TEST_PI_API_KEY"),
    );
  });

  it("names every missing pi provider field and runs and probes nothing", async () => {
    const { piProvider: _omitted, ...noSection } = baseInput({
      streams: ["pi"],
    });
    const commands: string[] = [];
    const urls: string[] = [];
    const deps = baseDeps({
      exec: (cmd) => {
        commands.push(cmd);
        return Promise.resolve(ok);
      },
      probeUrl: (url) => {
        urls.push(url);
        return Promise.resolve({ ok: true });
      },
    });
    const none = await runPreflight(noSection, deps);
    expect(none.issues).toHaveLength(1);
    expect(none.issues[0]).toContain("providerId, apiKeyEnv, modelId");
    const partial = await runPreflight(
      { ...noSection, piProvider: { providerId: "p" } },
      deps,
    );
    expect(partial.issues).toHaveLength(1);
    expect(partial.issues[0]).toMatch(/missing: apiKeyEnv, modelId$/u);
    expect(commands.filter((cmd) => cmd === "pi")).toEqual([]);
    expect(urls).toEqual([]);
  });

  it("refuses a key variable that belongs to another stream", async () => {
    const report = await runPreflight(
      baseInput({
        streams: ["pi"],
        piProvider: { ...TEST_PI_PROVIDER, apiKeyEnv: "AGW_API_KEY" },
      }),
      baseDeps({ env: { AGW_API_KEY: "agw-secret" } }),
    );
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]).toContain("belongs to another stream");
    expect(report.issues[0]).not.toContain("agw-secret");
  });

  it("checks only the executable and profile while the provider is deferred", async () => {
    const { piProvider: _omitted, ...noSection } = baseInput({
      streams: ["pi"],
    });
    const report = await runPreflight(
      { ...noSection, piProviderDeferred: true },
      baseDeps({ env: {} }),
    );
    expect(report.issues).toEqual([]);
  });

  it("missing external-stream keys suggest the local --streams oss run once, outside the issues", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["agw", "pi"] }),
      baseDeps({ env: {} }),
    );
    expect(report.hints).toEqual([expect.stringContaining("--streams oss")]);
    expect(report.issues.join("\n")).not.toContain("--streams oss");
  });

  it("missing pi names its package and ONBOARDING.md, the hint stays separate", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["pi"] }),
      baseDeps({
        exec: (cmd) =>
          Promise.resolve(cmd === "pi" ? notFound("spawn pi ENOENT") : ok),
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
        exec: (cmd) =>
          Promise.resolve(
            cmd === "gitleaks" ? notFound("spawn gitleaks ENOENT") : ok,
          ),
      }),
    );
    expect(report.issues).not.toEqual([]);
    expect(report.hints).toEqual([]);
  });

  it("pi slim profile files are checked", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["pi"] }),
      baseDeps({
        exists: (path) => Promise.resolve(!path.endsWith("models.json")),
      }),
    );
    expect(report.issues).toContainEqual(
      expect.stringContaining("models.json"),
    );
  });

  it("AGW health probe failure is an issue", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["agw"] }),
      baseDeps({
        probeUrl: () => Promise.resolve({ ok: false, detail: "ETIMEDOUT" }),
      }),
    );
    expect(report.issues).toContainEqual(
      expect.stringContaining("AGW health check failed"),
    );
  });

  it("custom detector: missing headersEnv var names var + id", async () => {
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
    expect(report.issues).toContainEqual(
      expect.stringContaining("EXTCHECK_API_KEY"),
    );
    expect(report.issues).toContainEqual(expect.stringContaining("extcheck"));
  });

  it("custom command detector: missing binary is an issue, non-zero --version is not", async () => {
    const spec: CustomDetectorSpec = {
      id: "linter",
      kind: "command",
      command: "corp-lint",
      args: [],
    };
    const missing = await runPreflight(
      baseInput({ streams: ["linter"], customDetectors: [spec] }),
      baseDeps({
        exec: (cmd) =>
          Promise.resolve(cmd === "corp-lint" ? notFound("ENOENT") : ok),
      }),
    );
    expect(missing.issues).toContainEqual(
      expect.stringContaining('"corp-lint" not found'),
    );
    const present = await runPreflight(
      baseInput({ streams: ["linter"], customDetectors: [spec] }),
      baseDeps({
        exec: (cmd) =>
          Promise.resolve(cmd === "corp-lint" ? failed("exit 1") : ok),
      }),
    );
    expect(present.issues).toEqual([]);
  });

  it("OSS preflight does not require external judge credentials", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["oss"] }),
      baseDeps({ env: {} }),
    );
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

  it("rejects a gate address that carries userinfo, query or fragment", async () => {
    for (const piGateUrl of [
      "http://user:secret@127.0.0.1:8009/v1",
      "https://gate.example/v1?token=T",
      "http://127.0.0.1:8009/v1#secret",
    ]) {
      const report = await runPreflight(
        baseInput({ streams: ["oss"], piGateUrl }),
        baseDeps(),
      );
      const text = report.issues.join("\n");
      expect(text, piGateUrl).toContain("userinfo, query or fragment");
      expect(text).not.toContain("secret");
      expect(text).not.toContain("token=T");
    }
    const ok = await runPreflight(
      baseInput({ streams: ["oss"], piGateUrl: "http://127.0.0.1:8009/v1" }),
      baseDeps(),
    );
    expect(ok.issues.join("\n")).not.toContain("piGate.url");
  });

  it("names only the origin of a rejected classifier gate address", async () => {
    const urls = [
      "http://user:secret@gate.example/v1?token=T#frag",
      "ftp://user:secret@gate.example/v1?token=T",
      "http://user:secret@[::1?token=T",
    ];
    for (const piGateUrl of urls) {
      const report = await runPreflight(
        baseInput({ streams: ["oss"], piGateUrl }),
        baseDeps(),
      );
      const text = report.issues.join("\n");
      expect(text).toContain("piGate.url");
      expect(text).not.toContain("secret");
      expect(text).not.toContain("token=T");
    }
  });
});
