import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { PreflightDeps } from "../../preflight/preflight.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { assertScanTarget, checkUiPreflight } from "../lifecycle/preflight.js";

type PreflightProbeDeps = Pick<PreflightDeps, "exec" | "env" | "probeUrl" | "exists">;

const fixtureDir = mkdtempSync(join(tmpdir(), "cs-target-"));
const fixtureFile = join(fixtureDir, "f.txt");
writeFileSync(fixtureFile, "x");

const resolvedInput = (streams: readonly string[]): ResolvedInput =>
  ({
    config: { streams },
    customSpecs: [],
    targetDir: fixtureDir,
    internalDomains: [],
    roster: [],
  }) as unknown as ResolvedInput;

const probeDeps = (exec: PreflightDeps["exec"]): PreflightProbeDeps => ({
  exec,
  env: {},
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
});

const failingGitleaks = (detail: string): PreflightProbeDeps =>
  probeDeps((cmd) =>
    Promise.resolve(cmd === "gitleaks" ? { ok: false, reason: "failed", detail } : { ok: true }),
  );

const failureIssues = (error: unknown): string[] =>
  (error as { details: { issues: string[] } }).details.issues;

describe("assertScanTarget", () => {
  it("names a missing path and the field", async () => {
    await expect(assertScanTarget(join(fixtureDir, "nope"))).rejects.toMatchObject({
      message: expect.stringMatching(/does not exist/) as unknown,
      details: { reason: "target-missing", field: "targetDir" },
    });
  });

  it("names a file that is not a directory", async () => {
    await expect(assertScanTarget(fixtureFile)).rejects.toMatchObject({
      message: expect.stringMatching(/not a directory/) as unknown,
      details: { reason: "target-not-directory", field: "targetDir" },
    });
  });

  it("accepts a directory", async () => {
    await expect(assertScanTarget(fixtureDir)).resolves.toBeUndefined();
  });
});

describe("checkUiPreflight repository check", () => {
  it("names a directory that is not a git repository", async () => {
    await expect(
      checkUiPreflight(
        resolvedInput(["oss"]),
        probeDeps(() => Promise.resolve({ ok: false, reason: "failed", detail: "no repo" })),
        { targetDir: fixtureDir, streams: ["oss"] },
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/not a git repository/) as unknown,
      details: { reason: "target-not-git", field: "targetDir" },
    });
  });
});

describe("checkUiPreflight issue details", () => {
  it("exposes per-stream issues in details and warns once per issue", async () => {
    const warned = createMutableArray<string>();
    const error: unknown = await checkUiPreflight(
      resolvedInput(["agw"]),
      probeDeps(() => Promise.resolve({ ok: true })),
      {
        targetDir: fixtureDir,
        streams: ["agw"],
        warn: (line) => warned.push(line),
      },
    ).catch((error_: unknown) => error_);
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
    const issues = failureIssues(error);
    expect(warned).toEqual(issues);
  });
});

describe("checkUiPreflight probe diagnostics", () => {
  it("keeps raw probe stderr out of the issues returned to the API", async () => {
    const error: unknown = await checkUiPreflight(
      resolvedInput(["oss"]),
      failingGitleaks("boom at /home/developer/repo/private SECRET-STDERR"),
      { targetDir: fixtureDir, streams: ["oss"], ossTools: ["gitleaks"] },
    ).catch((error_: unknown) => error_);
    const issues = failureIssues(error);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join("\n")).not.toContain("SECRET-STDERR");
  });

  it("strips terminal control sequences from the raw diagnostics shown to the operator", async () => {
    const warned = createMutableArray<string>();
    await checkUiPreflight(resolvedInput(["oss"]), failingGitleaks("\u001B[31mSECRET-STDERR"), {
      targetDir: fixtureDir,
      streams: ["oss"],
      ossTools: ["gitleaks"],
      warn: (line) => warned.push(line),
    }).catch(() => undefined);
    expect(warned.join("\n")).toContain("SECRET-STDERR");
    expect(warned.join("\n")).not.toContain("\u001B");
  });
});

describe("checkUiPreflight operator warning", () => {
  it("keeps raw probe stderr in the operator terminal but out of the API issues", async () => {
    const warned = createMutableArray<string>();
    const error: unknown = await checkUiPreflight(
      resolvedInput(["oss"]),
      failingGitleaks("boom at /home/developer/repo/private SECRET-STDERR"),
      {
        targetDir: fixtureDir,
        streams: ["oss"],
        ossTools: ["gitleaks"],
        warn: (line) => warned.push(line),
      },
    ).catch((error_: unknown) => error_);
    const issues = failureIssues(error);
    expect(issues.join("\n")).not.toContain("SECRET-STDERR");
    expect(issues.join("\n")).toContain("probe failed");
    expect(warned.join("\n")).toContain("SECRET-STDERR");
  });
});
