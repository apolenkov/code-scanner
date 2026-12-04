import { describe, expect, it } from "vitest";

import type { StreamOption, StreamRun } from "../api/types.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import { findMissingStreams } from "./stream-options.js";

const OSS_OPTION: StreamOption = {
  id: "oss",
  label: "oss rules",
  kind: "detector",
  tools: ["gitleaks", "fio"],
  toolPreflight: {
    gitleaks: { ok: true },
    fio: { ok: false, reason: "fio binary missing" },
  },
};
const PI_OPTION: StreamOption = {
  id: "pi",
  label: "pi agent",
  kind: "detector",
};
const AGW_OPTION: StreamOption = {
  id: "agw",
  label: "agw",
  kind: "detector",
};
const EXTCHECK_OPTION: StreamOption = {
  id: "extcheck",
  label: "extcheck",
  kind: "detector",
};
const OPTIONS: readonly StreamOption[] = [
  AGW_OPTION,
  PI_OPTION,
  OSS_OPTION,
  EXTCHECK_OPTION,
];

const idsOf = (options: readonly StreamOption[]): readonly string[] =>
  options.map((option) => option.id);

const baseRun = (status: StreamRun["status"] = "completed"): StreamRun => ({
  runId: 1,
  kind: "scan",
  status,
  startedAt: 10,
  finishedAt: 20,
});

const streamRun = (
  runId: number,
  status: StreamRun["status"],
  key: {
    readonly detectorId: string;
    readonly streamKey?: StreamRun["streamKey"];
  },
): StreamRun => ({
  runId,
  kind: "stream",
  detectorId: key.detectorId,
  ...(key.streamKey === undefined ? {} : { streamKey: key.streamKey }),
  status,
  startedAt: 100 + runId,
  finishedAt: 200 + runId,
});

describe("findMissingStreams", () => {
  it("offers nothing before the scan detail loads", () => {
    expect(findMissingStreams(undefined, OPTIONS)).toEqual([]);
  });

  it("does not offer the deferred Jev option as a stream", () => {
    const scan = makeScanDetail({ streams: [], request: { streams: [] } });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).not.toContain("jev");
  });

  it("hides detectors the initial scan already covered", () => {
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      runs: [baseRun()],
    });
    const ids = idsOf(findMissingStreams(scan, OPTIONS));
    expect(ids).not.toContain("agw");
    expect(ids).toContain("pi");
    expect(ids).toEqual(expect.arrayContaining(["oss:gitleaks", "oss:fio"]));
  });

  it("offers the remaining oss tool after a completed oss:fio add", () => {
    // Bug 1 reproduction: a agw-only request, then a completed oss:fio
    // add marks scans.streams with bare "oss" — the request, not the
    // mark, decides which tools ran initially.
    const scan = makeScanDetail({
      streams: ["agw", "oss"],
      request: { streams: ["agw"] },
      runs: [
        baseRun(),
        streamRun(2, "completed", {
          detectorId: "oss",
          streamKey: "oss:fio",
        }),
      ],
    });
    const missing = findMissingStreams(scan, OPTIONS);
    const ids = idsOf(missing);
    expect(ids).toContain("oss:gitleaks");
    expect(ids).not.toContain("oss:fio");
    const gitleaks = missing.find((option) => option.id === "oss:gitleaks");
    expect(gitleaks).toMatchObject({ tools: ["gitleaks"] });
  });

  it("offers every oss tool when the request ran no oss at all", () => {
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      runs: [baseRun()],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).toEqual(
      expect.arrayContaining(["oss:gitleaks", "oss:fio"]),
    );
  });

  it("reads the initial oss subset from the request", () => {
    const scan = makeScanDetail({
      streams: ["oss"],
      request: { streams: ["oss"], ossTools: ["fio"] },
      runs: [baseRun()],
    });
    const ids = idsOf(findMissingStreams(scan, OPTIONS));
    expect(ids).toContain("oss:gitleaks");
    expect(ids).not.toContain("oss:fio");
  });

  it("treats an initial combined oss request without ossTools as full coverage", () => {
    const scan = makeScanDetail({
      streams: ["agw", "oss"],
      request: { streams: ["agw", "oss"] },
      runs: [baseRun()],
    });
    const ids = idsOf(findMissingStreams(scan, OPTIONS));
    expect(ids).not.toContain("oss:gitleaks");
    expect(ids).not.toContain("oss:fio");
  });

  it("covers the full oss tool set after a completed bare-oss add", () => {
    const scan = makeScanDetail({
      streams: ["agw", "oss"],
      request: { streams: ["agw"] },
      runs: [baseRun(), streamRun(2, "completed", { detectorId: "oss" })],
    });
    const ids = idsOf(findMissingStreams(scan, OPTIONS));
    expect(ids).not.toContain("oss:gitleaks");
    expect(ids).not.toContain("oss:fio");
  });

  it("covers both tools after separate oss:fio and oss:gitleaks adds", () => {
    const scan = makeScanDetail({
      streams: ["agw", "oss"],
      request: { streams: ["agw"] },
      runs: [
        baseRun(),
        streamRun(2, "completed", {
          detectorId: "oss",
          streamKey: "oss:fio",
        }),
        streamRun(3, "completed", {
          detectorId: "oss",
          streamKey: "oss:gitleaks",
        }),
      ],
    });
    const ids = idsOf(findMissingStreams(scan, OPTIONS));
    expect(ids).not.toContain("oss:gitleaks");
    expect(ids).not.toContain("oss:fio");
  });

  it("keeps the legacy bare-oss meaning when the request snapshot is absent", () => {
    const scan = makeScanDetail({
      streams: ["agw", "oss"],
      request: null,
      runs: [],
    });
    const ids = idsOf(findMissingStreams(scan, OPTIONS));
    expect(ids).not.toContain("oss:gitleaks");
    expect(ids).not.toContain("oss:fio");
    expect(ids).not.toContain("agw");
    expect(ids).toContain("pi");
  });

  it("offers an oss tool again when its add-stream run failed", () => {
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      addedStreams: [{ detectorId: "oss", at: 110 }],
      runs: [
        baseRun(),
        streamRun(2, "failed", { detectorId: "oss", streamKey: "oss:fio" }),
      ],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).toEqual(
      expect.arrayContaining(["oss:gitleaks", "oss:fio"]),
    );
  });

  it("offers an oss tool again when its add-stream run was stopped", () => {
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      addedStreams: [{ detectorId: "oss", at: 110 }],
      runs: [
        baseRun(),
        streamRun(2, "stopped-manual", {
          detectorId: "oss",
          streamKey: "oss:fio",
        }),
      ],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).toEqual(
      expect.arrayContaining(["oss:gitleaks", "oss:fio"]),
    );
  });

  it("offers a detector again when its add-stream run failed", () => {
    // Bug 2 reproduction: addedStreams records the attempt, not the
    // outcome — only a completed run marks coverage.
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      addedStreams: [{ detectorId: "pi", at: 110 }],
      runs: [baseRun(), streamRun(2, "failed", { detectorId: "pi" })],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).toContain("pi");
  });

  it("offers a detector again when its add-stream run was stopped", () => {
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      addedStreams: [{ detectorId: "pi", at: 110 }],
      runs: [baseRun(), streamRun(2, "stopped-manual", { detectorId: "pi" })],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).toContain("pi");
  });

  it("hides a detector whose add-stream run completed", () => {
    const scan = makeScanDetail({
      streams: ["agw", "pi"],
      request: { streams: ["agw"] },
      addedStreams: [{ detectorId: "pi", at: 110 }],
      runs: [baseRun(), streamRun(2, "completed", { detectorId: "pi" })],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).not.toContain("pi");
  });

  it("keeps offering a detector whose add-stream run is still running", () => {
    const scan = makeScanDetail({
      streams: ["agw"],
      request: { streams: ["agw"] },
      addedStreams: [{ detectorId: "pi", at: 110 }],
      runs: [
        baseRun(),
        {
          runId: 2,
          kind: "stream",
          detectorId: "pi",
          status: "running",
          startedAt: 102,
        },
      ],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).toContain("pi");
  });

  it("hides a custom detector marked in scan.streams for a legacy run row", () => {
    const scan = makeScanDetail({
      streams: ["agw", "extcheck"],
      request: { streams: ["agw"] },
      runs: [
        baseRun(),
        { runId: 2, kind: "stream", status: "completed", startedAt: 102 },
      ],
    });
    expect(idsOf(findMissingStreams(scan, OPTIONS))).not.toContain("extcheck");
  });
});
