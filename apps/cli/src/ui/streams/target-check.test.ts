import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { assertScanTarget, checkUiPreflight } from "../lifecycle/preflight.js";

describe("assertScanTarget", () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-target-"));
  const file = join(dir, "f.txt");
  writeFileSync(file, "x");

  it("names a missing path and the field", async () => {
    await expect(assertScanTarget(join(dir, "nope"))).rejects.toMatchObject({
      message: expect.stringMatching(/does not exist/) as unknown,
      details: { reason: "target-missing", field: "targetDir" },
    });
  });

  it("names a file that is not a directory", async () => {
    await expect(assertScanTarget(file)).rejects.toMatchObject({
      message: expect.stringMatching(/not a directory/) as unknown,
      details: { reason: "target-not-directory", field: "targetDir" },
    });
  });

  it("accepts a directory", async () => {
    await expect(assertScanTarget(dir)).resolves.toBeUndefined();
  });

  it("names a directory that is not a git repository", async () => {
    const input = {
      ...splitObject0003(dir),
    } as unknown as ResolvedInput;
    await splitStep0039(input, dir);
  });

  splitStep0043(dir);
});

function caseSetup0004(dir: string): ResolvedInput {
  return {
    config: { streams: ["oss"] },
    customSpecs: [],
    targetDir: dir,
    internalDomains: [],
    roster: [],
  } as unknown as ResolvedInput;
}

async function caseSetup0005(input: ResolvedInput, dir: string): Promise<unknown> {
  return await checkUiPreflight(
    input,
    {
      exec: (cmd) =>
        Promise.resolve(
          cmd === "gitleaks"
            ? {
                ok: false,
                reason: "failed",
                detail: "boom at /home/developer/repo/private SECRET-STDERR",
              }
            : { ok: true },
        ),
      env: {},
      probeUrl: () => Promise.resolve({ ok: true }),
      exists: () => Promise.resolve(true),
    },
    { targetDir: dir, streams: ["oss"], ossTools: ["gitleaks"] },
  ).catch((error_: unknown) => error_);
}

function caseStep0006(issues: string[]): void {
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.join("\n")).not.toContain("SECRET-STDERR");
}

function splitStep0001(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  expect(error).toMatchObject({
    code: "preflight-failed",
    details: {
      reason: "preflight-failed",
      issues: expect.arrayContaining([
        expect.stringContaining("AGW_API_KEY"),
        expect.stringContaining("AGW_USER_ID"),
      ]) as unknown,
    },
  });
  const issues = (error as { details: { issues: string[] } }).details.issues;
  expect(warned).toEqual(issues);
}

function splitStep0002(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  const issues = (error as { details: { issues: string[] } }).details.issues;
  expect(issues.join("\n")).not.toContain("SECRET-STDERR");
  expect(issues.join("\n")).toContain("probe failed");
  expect(warned.join("\n")).toContain("SECRET-STDERR");
}

function splitStep0003(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  expect(warned.join("\n")).toContain("SECRET-STDERR");
  expect(warned.join("\n")).not.toContain("\u001B");
}

function splitStep0004(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0002(error, warned);
}

function splitStep0005(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0003(warned);
}

function splitStep0006(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0004(error, warned);
}

function splitStep0007(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0005(warned);
}

function splitStep0008(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0006(error, warned);
}

function splitStep0009(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0007(warned);
}

function splitStep0010(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0008(error, warned);
}

function splitStep0011(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0009(warned);
}

function splitStep0012(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0010(error, warned);
}

function splitStep0013(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0011(warned);
}

function splitStep0014(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0012(error, warned);
}

function splitStep0015(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0013(warned);
}

function splitStep0016(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0014(error, warned);
}

function splitStep0017(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0015(warned);
}

function splitStep0018(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0016(error, warned);
}

function splitStep0019(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0017(warned);
}

function splitStep0020(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0018(error, warned);
}

function splitStep0021(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0019(warned);
}

function splitStep0022(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0020(error, warned);
}

function splitStep0023(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0021(warned);
}

function splitStep0024(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0022(error, warned);
}

function splitStep0025(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0023(warned);
}

function splitStep0026(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0024(error, warned);
}

function splitStep0027(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0025(warned);
}

function splitStep0028(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0026(error, warned);
}

function splitStep0029(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0027(warned);
}

function splitStep0030(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0028(error, warned);
}

function splitStep0031(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0029(warned);
}

function splitStep0032(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0030(error, warned);
}

function splitStep0033(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0031(warned);
}

function splitStep0034(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0032(error, warned);
}

function splitStep0035(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0033(warned);
}

function splitStep0036(
  error: unknown,
  warned: import("../lifecycle/mutable-array.js").MutableArray<string>,
): void {
  splitStep0034(error, warned);
}

function splitStep0037(warned: import("../lifecycle/mutable-array.js").MutableArray<string>): void {
  splitStep0035(warned);
}

type SplitObject0001Type = Pick<
  import("../../preflight/preflight.js").PreflightDeps,
  "exec" | "env" | "probeUrl" | "exists"
>;
function splitObject0001(): SplitObject0001Type {
  return {
    exec: (cmd) =>
      Promise.resolve(
        cmd === "gitleaks"
          ? {
              ok: false,
              reason: "failed",
              detail: "boom at /home/developer/repo/private SECRET-STDERR",
            }
          : { ok: true },
      ),
    env: {},
    probeUrl: () => Promise.resolve({ ok: true }),
    exists: () => Promise.resolve(true),
  };
}

type SplitObject0002Type = Pick<
  import("../../preflight/preflight.js").PreflightDeps,
  "exec" | "env" | "probeUrl" | "exists"
>;
function splitObject0002(): SplitObject0002Type {
  return {
    exec: (cmd) =>
      Promise.resolve(
        cmd === "gitleaks"
          ? {
              ok: false,
              reason: "failed",
              detail: "\u001B[31mSECRET-STDERR",
            }
          : { ok: true },
      ),
    env: {},
    probeUrl: () => Promise.resolve({ ok: true }),
    exists: () => Promise.resolve(true),
  };
}

function splitObject0003(dir: string) {
  return {
    config: { streams: ["oss"] },
    customSpecs: [],
    targetDir: dir,
    internalDomains: [],
    roster: [],
  };
}

function splitObject0004(dir: string) {
  return {
    config: { streams: ["agw"] },
    customSpecs: [],
    targetDir: dir,
    internalDomains: [],
    roster: [],
  };
}

function splitObject0005(dir: string) {
  return {
    config: { streams: ["oss"] },
    customSpecs: [],
    targetDir: dir,
    internalDomains: [],
    roster: [],
  };
}

async function splitStep0038(input: ResolvedInput, dir: string): Promise<void> {
  const warned = createMutableArray<string>();
  const error: unknown = await checkUiPreflight(
    input,
    {
      exec: () => Promise.resolve({ ok: true }),
      env: {},
      probeUrl: () => Promise.resolve({ ok: true }),
      exists: () => Promise.resolve(true),
    },
    {
      targetDir: dir,
      streams: ["agw"],
      warn: (line) => warned.push(line),
    },
  ).catch((error_: unknown) => error_);
  splitStep0001(error, warned);
}

async function splitStep0039(input: ResolvedInput, dir: string): Promise<void> {
  await expect(
    checkUiPreflight(
      input,
      {
        exec: () => Promise.resolve({ ok: false, reason: "failed", detail: "no repo" }),
        env: {},
        probeUrl: () => Promise.resolve({ ok: true }),
        exists: () => Promise.resolve(true),
      },
      { targetDir: dir, streams: ["oss"] },
    ),
  ).rejects.toMatchObject({
    message: expect.stringMatching(/not a git repository/) as unknown,
    details: { reason: "target-not-git", field: "targetDir" },
  });
}

async function splitStep0040(input: ResolvedInput, dir: string): Promise<void> {
  const warned = createMutableArray<string>();
  const error: unknown = await checkUiPreflight(
    input,
    {
      ...splitObject0001(),
    },
    {
      targetDir: dir,
      streams: ["oss"],
      ossTools: ["gitleaks"],
      warn: (line) => warned.push(line),
    },
  ).catch((error_: unknown) => error_);
  splitStep0036(error, warned);
}

async function splitStep0041(input: ResolvedInput, dir: string): Promise<void> {
  const warned = createMutableArray<string>();
  await checkUiPreflight(
    input,
    {
      ...splitObject0002(),
    },
    {
      targetDir: dir,
      streams: ["oss"],
      ossTools: ["gitleaks"],
      warn: (line) => warned.push(line),
    },
  ).catch(() => undefined);
  splitStep0037(warned);
}

function splitStep0042(dir: string): void {
  it("keeps raw probe stderr in the operator terminal but out of the API issues", async () => {
    const input = {
      ...splitObject0005(dir),
    } as unknown as ResolvedInput;
    await splitStep0040(input, dir);
  });
  it("strips terminal control sequences from the raw diagnostics shown to the operator", async () => {
    const input = {
      config: { streams: ["oss"] },
      customSpecs: [],
      targetDir: dir,
      internalDomains: [],
      roster: [],
    } as unknown as ResolvedInput;
    await splitStep0041(input, dir);
  });
}

function splitStep0043(dir: string): void {
  it("exposes per-stream issues in details and warns once per issue", async () => {
    const input = {
      ...splitObject0004(dir),
    } as unknown as ResolvedInput;
    await splitStep0038(input, dir);
  });
  it("keeps raw probe stderr out of the issues returned to the API", async () => {
    const input = caseSetup0004(dir);
    const error = await caseSetup0005(input, dir);
    const issues = (error as { details: { issues: string[] } }).details.issues;
    caseStep0006(issues);
  });
  splitStep0042(dir);
}
