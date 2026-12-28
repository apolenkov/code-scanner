import { describe, expect, it } from "vitest";

import type { Finding } from "../../domain/finding/finding.js";
import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { GroupScan } from "../scan-result/scan-types.js";
import { mergeGroupScan } from "./scan-retry-merge.js";

const group = {
  canonical: { path: "a.ts" },
  members: [],
  paths: ["a.ts"],
} as unknown as GroupScan["group"];

const finding = {
  id: "f1",
  detectors: ["agw"],
} as unknown as Finding;

const diagnostic = {
  path: "a.ts",
  detector: "agw",
  code: "agw-server-error",
  message: "agw-server-error",
} as const;

const scanOf = (overrides: Partial<GroupScan>): GroupScan => ({
  group,
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map(),
  ...overrides,
});

const retried = new Set<DetectorId>(["agw"]);

describe("mergeGroupScan skipped retry", () => {
  it("keeps the earlier findings and error", () => {
    const base = scanOf({
      findings: [finding],
      errorCode: "agw-server-error",
      diagnostics: [diagnostic],
      perStream: new Map([["agw", "error"]]),
    });
    const retry = scanOf({
      perStream: new Map([["agw", "skipped"]]),
    });

    const merged = mergeGroupScan(base, retry, retried);

    expect(merged.findings).toEqual([finding]);
    expect(merged.diagnostics).toEqual([diagnostic]);
    expect(merged.errorCode).toBe("agw-server-error");
    expect(merged.perStream.get("agw")).toBe("error");
  });
});

describe("mergeGroupScan skipped retry (part 2)", () => {
  it("keeps the earlier error even without findings", () => {
    const base = scanOf({
      errorCode: "agw-server-error",
      diagnostics: [diagnostic],
      perStream: new Map([["agw", "error"]]),
    });
    const retry = scanOf({
      perStream: new Map([["agw", "skipped"]]),
    });

    const merged = mergeGroupScan(base, retry, retried);

    expect(merged.findings).toEqual([]);
    expect(merged.errorCode).toBe("agw-server-error");
    expect(merged.perStream.get("agw")).toBe("error");
  });
});

it("retains only interruption ids whose final stream remains skipped", () => {
  const base = scanOf({
    perStream: new Map([
      ["oss", "skipped"],
      ["agw", "error"],
    ]),
    interruptedStreams: ["oss"],
  });
  const stopped = scanOf({
    perStream: new Map([["agw", "skipped"]]),
    interruptedStreams: ["agw"],
  });
  const merged = mergeGroupScan(base, stopped, retried);
  expect(merged.perStream.get("agw")).toBe("error");
  expect(merged.interruptedStreams).toEqual(["oss"]);
  const checked = scanOf({ perStream: new Map([["oss", "checked"]]) });
  const finished = mergeGroupScan(merged, checked, new Set(["oss"]));
  expect(finished.interruptedStreams).toBeUndefined();
  expect(finished.perStream.get("oss")).toBe("checked");
});

it("keeps findings across an errored retry until that stream actually checks", () => {
  const base = scanOf({ findings: [finding], perStream: new Map([["agw", "error"]]) });
  const failed = scanOf({
    errorCode: diagnostic.code,
    diagnostics: [diagnostic],
    perStream: new Map([["agw", "error"]]),
  });
  const merged = mergeGroupScan(base, failed, retried);
  expect(merged.findings).toEqual([finding]);
  expect(merged.perStream.get("agw")).toBe("error");
  expect(merged.errorCode).toBe(diagnostic.code);
  const checked = scanOf({ perStream: new Map([["agw", "checked"]]) });
  const finished = mergeGroupScan(merged, checked, retried);
  expect(finished.findings).toEqual([]);
  expect(finished.perStream.get("agw")).toBe("checked");
});
