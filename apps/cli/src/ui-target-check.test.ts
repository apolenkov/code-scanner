import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ResolvedInput } from "./scan-input.js";
import { assertScanTarget, checkUiPreflight } from "./ui-preflight.js";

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
      config: { streams: ["oss"] },
      customSpecs: [],
      targetDir: dir,
      internalDomains: [],
      roster: [],
    } as unknown as ResolvedInput;
    await expect(
      checkUiPreflight(
        input,
        {
          exec: () =>
            Promise.resolve({ ok: false, reason: "failed", detail: "no repo" }),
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
  });

  it("exposes per-stream issues in details and warns once per issue", async () => {
    const input = {
      config: { streams: ["agw"] },
      customSpecs: [],
      targetDir: dir,
      internalDomains: [],
      roster: [],
    } as unknown as ResolvedInput;
    const warned: string[] = [];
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
  });

  it("keeps raw probe stderr out of the issues returned to the API", async () => {
    const input = {
      config: { streams: ["oss"] },
      customSpecs: [],
      targetDir: dir,
      internalDomains: [],
      roster: [],
    } as unknown as ResolvedInput;
    const error: unknown = await checkUiPreflight(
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
    const issues = (error as { details: { issues: string[] } }).details.issues;
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join("\n")).not.toContain("SECRET-STDERR");
  });

  it("keeps raw probe stderr in the operator terminal but out of the API issues", async () => {
    const input = {
      config: { streams: ["oss"] },
      customSpecs: [],
      targetDir: dir,
      internalDomains: [],
      roster: [],
    } as unknown as ResolvedInput;
    const warned: string[] = [];
    const error: unknown = await checkUiPreflight(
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
      {
        targetDir: dir,
        streams: ["oss"],
        ossTools: ["gitleaks"],
        warn: (line) => warned.push(line),
      },
    ).catch((error_: unknown) => error_);
    const issues = (error as { details: { issues: string[] } }).details.issues;
    expect(issues.join("\n")).not.toContain("SECRET-STDERR");
    expect(issues.join("\n")).toContain("probe failed");
    expect(warned.join("\n")).toContain("SECRET-STDERR");
  });

  it("strips terminal control sequences from the raw diagnostics shown to the operator", async () => {
    const input = {
      config: { streams: ["oss"] },
      customSpecs: [],
      targetDir: dir,
      internalDomains: [],
      roster: [],
    } as unknown as ResolvedInput;
    const warned: string[] = [];
    await checkUiPreflight(
      input,
      {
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
      },
      {
        targetDir: dir,
        streams: ["oss"],
        ossTools: ["gitleaks"],
        warn: (line) => warned.push(line),
      },
    ).catch(() => undefined);
    expect(warned.join("\n")).toContain("SECRET-STDERR");
    expect(warned.join("\n")).not.toContain("\u001B");
  });
});
