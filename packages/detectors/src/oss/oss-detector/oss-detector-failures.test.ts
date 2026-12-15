import type { DetectorInput, FileItem, RawFindingInput } from "@codescan/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { runGitleaksScan } from "../gitleaks-tmp-sweep/gitleaks.adapter.js";
import { createOssDetector } from "./oss.detector.js";
import type * as OssFindings from "./oss-findings.js";
import { mergeFindings } from "./oss-findings.js";

vi.mock("../corp-toml/gitleaks-binary.js", () => ({
  resolveGitleaksBinary: () => ({ path: "/fake/gitleaks", sha256: "x" }),
}));

vi.mock("../gitleaks-tmp-sweep/gitleaks.adapter.js", () => ({
  runGitleaksScan: vi.fn(),
}));

vi.mock("./oss-findings.js", async (importOriginal) => {
  const actual = await importOriginal<typeof OssFindings>();
  return { ...actual, mergeFindings: vi.fn() };
});

const finding = {
  kind: "secret",
  excerpt: "secret",
} as unknown as RawFindingInput;

const findingsOf = (values: readonly RawFindingInput[]): ReturnType<typeof mergeFindings> =>
  values as unknown as ReturnType<typeof mergeFindings>;

const runMock = vi.mocked(runGitleaksScan);
const mergeMock = vi.mocked(mergeFindings);

const input = (
  path: string,
  text: string,
  signal: AbortSignal = new AbortController().signal,
): DetectorInput => {
  const item: FileItem = {
    path,
    absPath: `/repo/${path}`,
    sha256: "0".repeat(64),
    sizeBytes: text.length,
    text,
  };
  return { item, signal };
};

const detectorOf = () =>
  createOssDetector({
    repoRoot: "/repo",
    trackedPaths: new Set(["a.zip", "lib.jar", "bundle.tgz", "b.txt"]),
    tools: ["gitleaks"],
  });

beforeEach(() => {
  vi.clearAllMocks();
  mergeMock.mockReturnValue(findingsOf([finding]));
});

const fallbackResult = {
  ok: true,
  byFile: new Map(),
  archiveFallback: true,
  diagnostics: [
    {
      code: "oss-gitleaks-incomplete",
      message: "archive scan failed; archives were not opened",
    },
  ],
} as const;

const abortingSignal = (): AbortSignal => {
  const reads = vi.fn();
  return {
    get aborted() {
      reads();
      return reads.mock.calls.length > 1;
    },
  } as unknown as AbortSignal;
};

const archiveFallbackTest = (): void => {
  it.each(["a.zip", "lib.jar", "bundle.tgz"])(
    "marks %s when the archive run fell back",
    async (name) => {
      runMock.mockResolvedValue(fallbackResult);
      const detector = detectorOf();

      const archive = await detector.scan(input(name, ""));
      const plain = await detector.scan(input("b.txt", ""));

      expect(archive.status).toBe("error");
      if (archive.status !== "error") return;
      expect(archive.code).toBe("oss-gitleaks-incomplete");
      expect(archive.findings).toEqual([finding]);
      expect(archive.diagnostics?.map((entry) => entry.code)).toContain("oss-gitleaks-incomplete");
      expect(plain.status).toBe("ok");
    },
  );
};

const archiveFallbackNameTest = (): void => {
  it.each(["bundle.br.bak", "app.browser.js"])(
    "after a fallback marks %s even when its bytes decode as text",
    async (name) => {
      runMock.mockResolvedValue({
        ok: true,
        byFile: new Map(),
        archiveFallback: true,
      });

      const result = await detectorOf().scan(input(name, "x"));

      expect(result.status).toBe("error");
    },
  );
};

const abortFindingsTest = (): void => {
  it("keeps the working engine's findings when the scan is aborted", async () => {
    runMock.mockResolvedValue({ ok: false, code: "oss-gitleaks-exit" });
    const signal = abortingSignal();

    const result = await detectorOf().scan(input("a.txt", "x", signal));

    expect(result).toEqual({
      status: "error",
      code: "oss-scan-aborted",
      findings: [finding],
    });
  });
};

const abortSkippedTest = (): void => {
  it("stays skipped on abort when nothing was found", async () => {
    runMock.mockResolvedValue({ ok: false, code: "oss-gitleaks-exit" });
    mergeMock.mockReturnValue(findingsOf([]));
    const signal = abortingSignal();

    const result = await detectorOf().scan(input("a.txt", "x", signal));

    expect(result).toEqual({ status: "skipped", reason: "oss-scan-aborted" });
  });
};

describe("createOssDetector failure results", () => {
  archiveFallbackTest();
  archiveFallbackNameTest();
  abortFindingsTest();
  abortSkippedTest();
});
