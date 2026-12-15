import { readFileSync } from "node:fs";

import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { expect, it, vi } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "../../corp-toml/corp-toml.js";
import type { OssExecFileFn } from "../../gitleaks-tmp-sweep/gitleaks.adapter.js";
import {
  cp1251,
  createTestDetector,
  emptyExec,
  execWithReport,
  hangingPool,
  IDENTICAL_ENCODING_PATHS,
  IDENTICAL_ENCODING_TEXT,
  IDENTICAL_MARKER_LINE,
  input,
  item,
  makeTmp,
  MARKER_TEXT,
  scanIdenticalEncoding,
  stagedBytesUnderCap,
} from "./helper-1.fixture.js";

export const in_process_fio_t5 = (): void => {
  it("falls back to the core INTERNAL_DOMAIN_SEED for the gitleaks corp config", async () => {
    const configToml = vi.fn<(content: string) => void>();
    const exec: OssExecFileFn = (file, args, options) => {
      configToml(readFileSync(args[args.indexOf("--config") + 1] ?? "", "utf8"));
      return execWithReport([])(file, args, options);
    };
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec,
      tmpDir: makeTmp(),
    });
    await detector.scan(input(item("a.ts", "x")));
    await detector.close();
    expect(configToml.mock.calls[0]?.[0]).toBe(
      buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
    );
  });
};

export const in_process_fio_t6 = (): void => {
  it("a pre-aborted signal skips the file — no gitleaks spawn, no pool dispatch", async () => {
    const controller = new AbortController();
    controller.abort();
    const execCalled = vi.fn();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: () => {
        execCalled();
        return Promise.reject(new Error("must not run"));
      },
      tmpDir: makeTmp(),
    });
    const result = await detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    await detector.close();
    expect(result.status).toBe("skipped");
    expect(execCalled).not.toHaveBeenCalled();
  });
};

export const in_process_fio_t7 = (): void => {
  it("an abort mid-run unwinds the gitleaks wait instead of hanging", async () => {
    const controller = new AbortController();
    const hanging: OssExecFileFn = (_file, _args, options) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener("abort", () => reject(new Error("killed")));
      });
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: hanging,
      tmpDir: makeTmp(),
    });
    const pending = detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    controller.abort();
    const result = await pending;
    await detector.close();
    // A stopped run does not produce error verdicts: the group was not
    // checked — skipped, so resume re-checks it.
    expect(result.status).toBe("skipped");
  });
};

export const in_process_fio_t8 = (): void => {
  it("FIO findings are detected via the worker pool (workerCount>0)", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 2,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(input(item("a.ts", "Олег Кузнецов")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings.some((f) => f.kind === "person-name")).toBe(true);
  });
};

export const createossdetector___fio_task_timeout_t1 = (): void => {
  it("a hung task past fioTaskTimeoutMs errors out as oss-fio-timeout", async () => {
    const { pool, signals } = hangingPool();
    const controller = new AbortController();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 1,
      fioTaskTimeoutMs: 30,
      createPool: () => pool,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan({
      item: item("a.ts", "текст без имён"),
      signal: controller.signal,
    });
    await detector.close();
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.code).toBe("oss-fio-timeout");
    }
    // The pool saw a composed signal: aborted by the task deadline while
    // the caller's signal stayed alive.
    const seen = signals.mock.calls[0]?.[0];
    expect(seen).not.toBe(controller.signal);
    expect(seen?.aborted).toBe(true);
    expect(controller.signal.aborted).toBe(false);
  });
};

export const createossdetector___fio_task_timeout_t2 = (): void => {
  it("an external abort mid-task yields skipped, not an error", async () => {
    const { pool } = hangingPool();
    const controller = new AbortController();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 1,
      fioTaskTimeoutMs: 60_000,
      createPool: () => pool,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const pending = detector.scan({
      item: item("a.ts", "текст без имён"),
      signal: controller.signal,
    });
    controller.abort();
    const result = await pending;
    await detector.close();
    expect(result.status).toBe("skipped");
  });
};

export const createossdetector___fio_task_timeout_t3 = (): void => {
  it("fioTaskTimeoutMs 0 disables composition — the pool gets the caller's signal", async () => {
    const { pool, signals } = hangingPool();
    const controller = new AbortController();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 1,
      fioTaskTimeoutMs: 0,
      createPool: () => pool,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const pending = detector.scan({
      item: item("a.ts", "текст без имён"),
      signal: controller.signal,
    });
    controller.abort();
    await pending;
    await detector.close();
    expect(signals.mock.calls[0]?.[0]).toBe(controller.signal);
  });
};

export const createossdetector___gitleaks_staging_encoding_t1 = (): void => {
  it("stages decoded UTF-8 under the cap and raw bytes over it", async () => {
    const source = cp1251(MARKER_TEXT);
    const underCap = await stagedBytesUnderCap(source, source.byteLength + 1);
    const overCap = await stagedBytesUnderCap(source, source.byteLength - 1);
    expect(underCap?.equals(Buffer.from(MARKER_TEXT, "utf8"))).toBe(true);
    expect(overCap?.equals(source)).toBe(true);
  });
};

export const createossdetector___gitleaks_staging_encoding_t2 = (): void => {
  it("identical text in cp1251 and UTF-8 stages identical bytes, so the marker finding does not depend on the group's first path", async () => {
    const { results, staged } = await scanIdenticalEncoding();
    const bytesOf = (path: string): Buffer | undefined =>
      staged.mock.calls.find(([seen]) => seen === path)?.[1];
    expect(
      bytesOf(IDENTICAL_ENCODING_PATHS[0])?.equals(
        bytesOf(IDENTICAL_ENCODING_PATHS[1]) ?? Buffer.alloc(0),
      ),
    ).toBe(true);
    expect(
      bytesOf(IDENTICAL_ENCODING_PATHS[1])?.equals(Buffer.from(IDENTICAL_ENCODING_TEXT, "utf8")),
    ).toBe(true);
    results.forEach((result) => {
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      const marker = result.findings.find((finding) => finding.kind === "confidentiality-marker");
      expect(marker?.engine).toBe("gitleaks");
      expect(marker?.span?.startLine).toBe(IDENTICAL_MARKER_LINE);
    });
  });
};
