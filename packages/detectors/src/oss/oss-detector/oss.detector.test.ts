import { readFileSync, writeFileSync } from "node:fs";

import type { RawFindingInput } from "@codescan/core";
import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "../corp-toml/corp-toml.js";
import type { OssExecFileFn } from "../gitleaks-tmp-sweep/gitleaks.adapter.js";
import { createOssDetector } from "./oss.detector.js";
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
  scanIdenticalEncoding,
  SQL_MARKER_TEXT,
  stageSqlBytes,
} from "./oss-detector-test/detector-fixtures.fixture.js";

const expectMergedFindings = (findings: readonly RawFindingInput[]): void => {
  const kinds = findings.map((finding) => finding.kind);
  expect(kinds).toContain("internal-domain");
  expect(kinds).toContain("person-name");
  const name = findings.find((finding) => finding.kind === "person-name");
  expect(name?.engine).toBe("fio");
  expect(name?.confidence).toBe("high");
  // Contract change: findings are RAW — normalization/masking is the
  // pipeline's job (masking.service tests cover the mask itself).
  expect(name?.excerpt).toContain("Петров");
  const domain = findings.find((finding) => finding.kind === "internal-domain");
  expect(domain?.engine).toBe("gitleaks");
  expect(domain?.ruleId).toBe("corp-internal-domain");
  expect(domain?.excerpt).toContain("northwind");
};

describe("FIO roster and admitted dense input — roster surname", () => {
  it.each([0, 1])(
    "confirms a hyphenated roster surname with workerCount=%s",
    async (workerCount) => {
      const detector = createOssDetector({
        repoRoot: "/repo",
        trackedPaths: new Set(["a.ts"]),
        tools: ["fio"],
        workerCount,
        roster: ["Салтыков-Щедрин Михаил Евграфович"],
      });
      try {
        const result = await detector.scan(input(item("a.ts", "Салтыков-Щедрин М. Е.")));
        expect(result.status).toBe("ok");
        if (result.status !== "ok") throw new Error("expected FIO result");
        expect(result.findings).toContainEqual(
          expect.objectContaining({
            excerpt: "Салтыков-Щедрин М. Е.",
            confidence: "high",
          }),
        );
      } finally {
        await detector.close();
      }
    },
  );
});

describe("FIO roster and admitted dense input — dense names", () => {
  it("positions every dense name within the default worker deadline", async () => {
    const text = "Иван Смирнов\n".repeat(60_000);
    const detector = createOssDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["dense.ts"]),
      tools: ["fio"],
      workerCount: 1,
      maxFileBytes: 2_097_152,
    });
    try {
      const result = await detector.scan(
        input({
          ...item("dense.ts", text),
          sizeBytes: Buffer.byteLength(text),
        }),
      );
      expect(result.status).toBe("ok");
      if (result.status !== "ok") throw new Error("expected dense FIO result");
      const sameLine = result.findings.filter((finding) => finding.excerpt === "Иван Смирнов");
      expect(sameLine).toHaveLength(60_000);
      expect(sameLine.at(-1)?.span).toEqual({
        startLine: 60_000,
        endLine: 60_000,
      });
    } finally {
      await detector.close();
    }
  }, 60_000);
});

describe("createOssDetector (in-process fio, workerCount=0) — merged findings", () => {
  it("merges gitleaks and FIO findings of the file", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["src/a.ts"]),
      roster: ["Петров Пётр Петрович"],
      workerCount: 0,
      exec: execWithReport([
        {
          RuleID: "corp-internal-domain",
          File: "repo/src/a.ts",
          StartLine: 2,
          EndLine: 2,
          Match: "https://api.northwind.example",
          Secret: "https://api.northwind.example",
        },
      ]),
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(
      input(item("src/a.ts", "const x = 1\n// Петров П. П. написал\n")),
    );
    await detector.close();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expectMergedFindings(result.findings);
  });
});

describe("createOssDetector (in-process fio, workerCount=0) — raw contract", () => {
  it("excerpts reach the pipeline verbatim (raw contract)", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(input(item("a.ts", "Иван Смирнов")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.excerpt).toBe("Иван Смирнов");
  });
});

describe("createOssDetector (in-process fio, workerCount=0) — gitleaks failure", () => {
  it("gitleaks error → DetectorResult.error, not a throw", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: () => Promise.reject(new Error("exit 2")),
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(input(item("a.ts", "text")));
    await detector.close();
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.code).toBe("oss-gitleaks-exit");
    }
  });
});

describe("createOssDetector (in-process fio, workerCount=0) — signal propagation", () => {
  it("passes input.signal through to the gitleaks exec options", async () => {
    const controller = new AbortController();
    const captured = vi.fn<(signal: AbortSignal | undefined) => void>();
    const exec: OssExecFileFn = (_file, args, options) => {
      captured(options.signal);
      const index = args.indexOf("--report-path");
      const path = args[index + 1];
      if (path === undefined) throw new Error("no report path");
      writeFileSync(path, "[]");
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    await detector.close();
    expect(result.status).toBe("ok");
    expect(captured.mock.calls[0]?.[0]).toBe(controller.signal);
  });
});

describe("createOssDetector (in-process fio, workerCount=0) — corp config fallback", () => {
  it("falls back to the core INTERNAL_DOMAIN_SEED for the gitleaks corp config", async () => {
    const configToml = vi.fn<(content: string) => void>();
    const exec: OssExecFileFn = (file, args) => {
      configToml(readFileSync(args[args.indexOf("--config") + 1] ?? "", "utf8"));
      return execWithReport([])(file, args);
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
});

describe("createOssDetector (in-process fio, workerCount=0) — pre-aborted signal", () => {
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
});

describe("createOssDetector (in-process fio, workerCount=0) — abort mid-run", () => {
  it("an abort mid-run unwinds the gitleaks wait instead of hanging", async () => {
    const controller = new AbortController();
    const hanging: OssExecFileFn = (_file, _args, options) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener("abort", () => {
          reject(new Error("killed"));
        });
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
});

describe("createOssDetector (in-process fio, workerCount=0) — worker pool", () => {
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
});

describe("createOssDetector — fio task timeout — hung task", () => {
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
});

describe("createOssDetector — fio task timeout — external abort", () => {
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
});

describe("createOssDetector — fio task timeout — disabled deadline", () => {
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
});

describe("createOssDetector — gitleaks staging encoding", () => {
  it("stages decoded UTF-8 under the cap and raw bytes over it", async () => {
    const source = cp1251(SQL_MARKER_TEXT);
    const underCap = await stageSqlBytes(source, source.byteLength + 1);
    const overCap = await stageSqlBytes(source, source.byteLength - 1);
    expect(underCap?.equals(Buffer.from(SQL_MARKER_TEXT, "utf8"))).toBe(true);
    expect(overCap?.equals(source)).toBe(true);
  });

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
});
