import type { CustomDetectorSpec } from "@codescan/core";
import { expect, it } from "vitest";

import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { createMutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { runPreflight } from "../preflight.js";
import {
  baseDeps,
  baseInput,
  failed,
  notFound,
  ok,
  splitArray0001,
  splitStep0007,
  splitStep0023,
  splitStep0024,
  splitStep0025,
  splitStep0026,
  splitStep0029,
  splitStep0030,
  splitStep0031,
  splitStep0032,
} from "./helper-1.fixture.js";

function splitStep0008(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0007(report, commands, urls);
}

function splitStep0009(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0008(report, commands, urls);
}

function splitStep0010(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0009(report, commands, urls);
}

function splitStep0011(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0010(report, commands, urls);
}

function splitStep0012(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0011(report, commands, urls);
}

function splitStep0013(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0012(report, commands, urls);
}

function splitStep0014(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0013(report, commands, urls);
}

function splitStep0015(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0014(report, commands, urls);
}

function splitStep0016(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0015(report, commands, urls);
}

function splitStep0017(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0016(report, commands, urls);
}

function splitStep0018(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0017(report, commands, urls);
}

function splitStep0019(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0018(report, commands, urls);
}

export function splitStep0020(
  report: Awaited<ReturnType<typeof import("../preflight.js").runPreflight>>,
  commands: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
  urls: import("../../ui/lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0019(report, commands, urls);
}

async function splitStep0028(): Promise<void> {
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
  expect(calls[0]).toEqual([...splitArray0001()]);
}

function splitStep0033(): void {
  it("AGW health probe failure is an issue", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["agw"] }),
      baseDeps({
        probeUrl: () => Promise.resolve({ ok: false, detail: "ETIMEDOUT" }),
      }),
    );
    expect(report.issues).toContainEqual(expect.stringContaining("AGW health check failed"));
  });
  it("custom detector: missing headersEnv var names var + id", async () => {
    await splitStep0032();
  });
  it("custom command detector: missing binary is an issue, non-zero --version is not", async () => {
    const spec: CustomDetectorSpec = {
      id: "linter",
      kind: "command",
      command: "corp-lint",
      args: [],
    };
    await splitStep0026(spec);
  });
  splitStep0024();
}

function splitStep0034(): void {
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
  it("pi slim profile files are checked", async () => {
    const report = await runPreflight(
      baseInput({ streams: ["pi"] }),
      baseDeps({
        exists: (path) => Promise.resolve(!path.endsWith("models.json")),
      }),
    );
    expect(report.issues).toContainEqual(expect.stringContaining("models.json"));
  });
  splitStep0033();
}

function splitStep0035(): void {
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
  splitStep0034();
}

function splitStep0036(): void {
  it("checks only the executable and profile while the provider is deferred", async () => {
    const { piProvider, ...noSection } = baseInput({
      streams: ["pi"],
    });
    expect(piProvider).toBeDefined();
    const report = await runPreflight(
      { ...noSection, piProviderDeferred: true },
      baseDeps({ env: {} }),
    );
    expect(report.issues).toEqual([]);
  });
  splitStep0035();
}

function splitStep0037(): void {
  it("names every missing pi provider field and runs and probes nothing", async () => {
    const { piProvider, ...noSection } = baseInput({
      streams: ["pi"],
    });
    await splitStep0025(piProvider, noSection);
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
  splitStep0036();
}

function splitStep0038(): void {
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
  it("missing AGW env vars are named and actionable", async () => {
    const report = await runPreflight(baseInput({ streams: ["agw"] }), baseDeps({ env: {} }));
    expect(report.issues).toContainEqual(expect.stringContaining("export AGW_API_KEY"));
    expect(report.issues).toContainEqual(expect.stringContaining("export AGW_USER_ID"));
  });
  it("the configured key variable is named for the pi stream", async () => {
    const report = await runPreflight(baseInput({ streams: ["pi"] }), baseDeps({ env: {} }));
    expect(report.issues).toContainEqual(expect.stringContaining("export TEST_PI_API_KEY"));
  });
  splitStep0037();
}

function splitStep0039(): void {
  it("FIO-only OSS selection does not require gitleaks", async () => {
    await splitStep0030();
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
  splitStep0038();
}

function splitStep0040(): void {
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
    await splitStep0023();
  });
  splitStep0039();
}

function splitStep0041(): void {
  it("git repo check runs rev-parse in the target dir", async () => {
    await splitStep0028();
  });
  it("missing target dir → names the path, not a missing git", async () => {
    await splitStep0029();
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
  splitStep0040();
}

export function splitStep0042(): void {
  it("stays quiet about pins when pi is pinned, off, or unspecified", async () => {
    await forEachSequential(
      [{ piPinned: true }, { piPinned: false, streams: ["oss"] }, {}],
      async (over) => {
        const report = await runPreflight(baseInput(over), baseDeps());
        expect(report.notes.some((line) => line.startsWith("pi results"))).toBe(false);
      },
    );
  });
  it("probes the custom command in the config dir; gitleaks and pi inherit the launch dir", async () => {
    const spec: CustomDetectorSpec = {
      id: "mine",
      kind: "command",
      command: "my-detector",
      args: [],
    };
    await splitStep0031(spec);
  });
  splitStep0041();
}
