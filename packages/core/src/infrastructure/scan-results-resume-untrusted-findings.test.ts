import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { CacheStore } from "../application/cache.port.js";
import type {
  DetectorResult,
  RawFindingInput,
  StoredDetectorResult,
} from "../application/detector.port.js";
import type { GroupCompleted } from "../application/scan-orchestrator.js";
import { runScan } from "../application/scan-orchestrator.js";
import { sha256Hex } from "../domain/sha256.js";
import { createFileCacheStore } from "./cache.adapter.js";
import {
  BASE_CONFIG,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
} from "./scan-results-resume.fixture.js";

describe("untrusted finding fields", () => {
  it("all invalid detector findings are an error, not cached clean evidence", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const invalid = {
      ...rawFinding("internal-domain", 1, "oss@test"),
      confidence: "ultra",
    } as unknown as RawFindingInput;
    let calls = 0;
    const oss = detectorStub("oss", () => {
      calls += 1;
      return calls === 1 ? okResult([invalid]) : okResult([]);
    });
    const entries = new Map<string, StoredDetectorResult>();
    const writes: string[] = [];
    const cache: CacheStore = {
      get: (key) => entries.get(key),
      set: (key, value) => {
        writes.push(key);
        entries.set(key, value);
      },
      flush: () => Promise.resolve(),
    };
    const firstEvents: GroupCompleted[] = [];
    const first = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss], cache),
        onGroupCompleted: (group) => firstEvents.push(group),
      },
    );

    expect(first.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
    expect(first.diagnostics).toEqual([
      expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
    ]);
    expect(first.files[0]).toMatchObject({
      verdict: "error",
      code: "finding-invalid",
    });
    expect(firstEvents.flatMap((group) => group.resumeKeys)).toEqual([]);
    expect(writes).toEqual([]);

    const retry = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss], cache),
        resume: {
          completed: new Map(
            firstEvents.flatMap((group) =>
              group.resumeKeys.map(
                (key) => [key, { findings: group.scan.findings }] as const,
              ),
            ),
          ),
        },
      },
    );

    expect(oss.calls).toEqual(["a.ts", "a.ts"]);
    expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
    expect(retry.files[0]).toMatchObject({ verdict: "clean" });
  });

  it.each([
    ["null findings container", null, 0],
    ["non-array findings container", {}, 0],
    [
      "null element beside a valid finding",
      [null, rawFinding("internal-domain", 2, "oss@test")],
      1,
    ],
  ])(
    "turns a runtime-invalid %s into a stream error and retries it",
    async (_label, findings, expectedValid) => {
      const files = new Map([["a.ts", { text: "a" }]]);
      const malformed = { status: "ok", findings } as unknown as DetectorResult;
      let calls = 0;
      const oss = detectorStub("oss", () => {
        calls += 1;
        return calls === 1 ? malformed : okResult([]);
      });
      const events: GroupCompleted[] = [];
      const out = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss]),
          onGroupCompleted: (group) => events.push(group),
        },
      );

      expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
      expect(out.diagnostics).toEqual([
        expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
      ]);
      expect(out.findings).toHaveLength(expectedValid);
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code: "finding-invalid",
      });
      expect(events.flatMap((group) => group.resumeKeys)).toEqual([]);

      const retry = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss]),
          resume: { completed: new Map() },
        },
      );
      expect(oss.calls).toEqual(["a.ts", "a.ts"]);
      expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
      expect(retry.files[0]).toMatchObject({ verdict: "clean" });
    },
  );

  it("ignores a pre-normalization cache file and reports the fresh invalid result", async () => {
    const fileSha = sha256Hex("a");
    const files = new Map([["a.ts", { text: "a", sha: fileSha }]]);
    const detectorVersion = "oss@test";
    const previousKey = sha256Hex(
      JSON.stringify([fileSha, detectorVersion, BASE_CONFIG.configHash]),
    );
    const cacheDir = mkdtempSync(
      join(tmpdir(), "code-scanner-cache-v1-resume-"),
    );
    writeFileSync(
      join(cacheDir, `${previousKey}.json`),
      JSON.stringify({ schemaVersion: 1, findings: [] }),
      "utf8",
    );
    const invalid = {
      ...rawFinding("internal-domain", 1, detectorVersion),
      confidence: "ultra",
    } as unknown as RawFindingInput;
    const oss = detectorStub("oss", () => okResult([invalid]));

    try {
      const out = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], createFileCacheStore(cacheDir)),
        },
      );

      expect(oss.calls).toEqual(["a.ts"]);
      expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code: "finding-invalid",
      });
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["unknown kind", { kind: "made-up-kind" }],
    ["unknown confidence", { confidence: "ultra" }],
    ["inverted span", { span: { startLine: 9, endLine: 2 } }],
    ["zero startLine", { span: { startLine: 0, endLine: 4 } }],
    ["fractional span", { span: { startLine: 1.5, endLine: 2 } }],
    ["non-string excerpt", { excerpt: 42 }],
  ])(
    "a raw finding with %s is dropped with a finding-invalid diagnostic",
    async (_label, patch) => {
      const files = new Map([["a.ts", { text: "a" }]]);
      const bad = { ...rawFinding("internal-domain", 1, "oss@test"), ...patch };
      let calls = 0;
      const oss = detectorStub("oss", () => {
        calls += 1;
        return calls === 1
          ? {
              status: "ok",
              findings: [
                bad as RawFindingInput,
                rawFinding("internal-domain", 3, "oss@test"),
              ],
            }
          : okResult([]);
      });
      const entries = new Map<string, StoredDetectorResult>();
      const writes: string[] = [];
      const cache: CacheStore = {
        get: (key) => entries.get(key),
        set: (key, value) => {
          writes.push(key);
          entries.set(key, value);
        },
        flush: () => Promise.resolve(),
      };
      const firstEvents: GroupCompleted[] = [];
      const out = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], cache),
          onGroupCompleted: (group) => firstEvents.push(group),
        },
      );
      // A valid sibling survives to fusion/history, but the invalid sibling
      // makes this detector response incomplete and uncacheable.
      expect(out.findings).toHaveLength(1);
      expect(out.diagnostics).toEqual([
        expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
      ]);
      expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code: "finding-invalid",
      });
      expect(firstEvents.flatMap((group) => group.resumeKeys)).toEqual([]);
      expect(firstEvents[0]?.scan.findings).toHaveLength(1);
      expect(writes).toEqual([]);

      const retry = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], cache),
          resume: {
            completed: new Map(
              firstEvents.flatMap((group) =>
                group.resumeKeys.map(
                  (key) => [key, { findings: group.scan.findings }] as const,
                ),
              ),
            ),
          },
        },
      );
      expect(oss.calls).toEqual(["a.ts", "a.ts"]);
      expect(retry.coverage.oss).toEqual({
        checked: 1,
        skipped: 0,
        errors: 0,
      });
      expect(retry.files[0]).toMatchObject({ verdict: "clean" });
    },
  );

  it("a hostile detectorVersion collapses to a safe 'unknown'", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const hostile = `v1\ninjected ${"x".repeat(500)}`;
    const oss = detectorStub("oss", () =>
      okResult([{ ...rawFinding("internal-domain", 1, hostile) }]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss]),
    );
    expect(out.findings[0]?.detectorVersion).toBe("unknown");
  });
});
