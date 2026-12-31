import { resolveRunOutcome } from "@codescan/core";
import { cleanup, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { reconcileProgress } from "../../../../cli/src/ui/export/foreign-run.js";
import {
  matrix,
  matrixServer,
  partialMatrix,
} from "../../../../cli/src/ui/gates/gate-control-test/outcome-matrix.fixture.js";
import { FilesTable } from "../../../../viewer/src/files/files-table.js";
import { App } from "../../../../viewer/src/report/app.js";
import { asScanDetail, asScanListPage } from "../../api/contract/api-guards.js";
import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { finishSkippedLabel, gateLaneOf } from "../../model/progress/gate-lanes.js";
import { created, progress, slotWithProgress } from "../queue/slot-chip.fixture.js";
import { RunningPanel } from "../running-panel/running-panel.js";
import { ToolsPanel } from "../running-panel/tools/tools-panel.js";
import { FileToolChips } from "../tree/rows/tool-chips.js";
import { HistoryBadge } from "./history-badge.js";
import { ScanHeader } from "./scan-header.js";
import { ScanList } from "./scan-list.js";

const noop = () => undefined;
type Row = Awaited<ReturnType<Awaited<ReturnType<typeof matrixServer>>["check"]>>;
const rendered = ({ detail: raw, list, portable }: Row) => {
  const detail = asScanDetail(raw);
  const card = asScanListPage(list).scans[0];
  if (card === undefined) throw new Error("missing scan");
  window.__SCAN_REPORT__ = {
    schemaVersion: 1,
    files: portable.files,
    findings: portable.findings,
    summary: portable.summary,
  };
  const panel = (
    <RunningPanel
      scan={detail}
      api={{} as DashboardApi}
      openStream={() => noop}
      stopRequest={{ stop: noop, sent: false, error: undefined, errorSource: undefined }}
    />
  );
  return [
    <HistoryBadge key="card" scan={card} />,
    <ScanHeader key="header" scan={detail} onResume={noop} onAddStream={noop} onExport={noop} />,
    panel,
    <App key="report" />,
  ].map((node) => renderToStaticMarkup(node).split("</header>")[0]);
};
const assertState = ({ detail }: Row, { left, right, parts, scan }: (typeof matrix)[number]) => {
  const kind = detail.outcome?.kind;
  if (scan?.startsWith("stopped") === true) expect(kind).toBe("stopped");
  if (scan === "failed") expect(kind).toBe("failed");
  if (left === "error" && right === "error") expect(kind).toBe("nothing-checked");
  if ([left, right].some((value) => value === "live" || value === "running"))
    expect(kind).toBe("running");
  assertPart(detail, { left, right, parts });
};
const assertPart = (
  detail: Row["detail"],
  { left, right, parts }: Pick<(typeof matrix)[number], "left" | "right" | "parts">,
) => {
  if (!parts && left === "absent" && right === "completed")
    expect(detail.outcome?.kind).toBe("waiting");
  if (parts && left === "skipped" && right === "completed")
    expect(detail.outcome?.headline).toContain("gitleaks skipped");
};
const assertRendered = (result: Row, success: boolean, label: string) => {
  const assessment = result.detail.outcome;
  const completed =
    assessment?.waiting !== true &&
    ["completed", "completed-with-errors", "skipped", "nothing-checked"].includes(
      assessment?.kind ?? "",
    );
  expect(result.portable.summary.exitReason === "completed", label).toBe(completed);
  rendered(result).forEach((html, index) => {
    if (index === 3) {
      expect(html, label).toContain(assessment?.headline.slice(2).trim());
      expect(html?.includes("✓"), label).toBe(
        success && result.portable.files.every((file) => file.verdict === "clean"),
      );
      return;
    }
    const expected = index === 0 ? result.detail.outcome?.label : result.detail.outcome?.headline;
    expect(html, label).toContain(expected);
    expect(/✓(?: |<\/span>)Completed/u.test(html ?? ""), label).toBe(success);
  });
};
const checkFinish = async (result: Row, label: string) => {
  for (const [stream, gate] of Object.entries(result.detail.gates ?? {})) {
    if (gateLaneOf(stream, gate, result.detail.status).canRetry)
      expect((await result.retry(stream)).status, label).toBe(202);
  }
  if (finishSkippedLabel(result.detail.gates ?? {}) === undefined) return;
  expect((await result.finish()).status, label).toBe(202);
};
const done = new Set(["added", "completed"]);
it("agrees across HTTP, SQLite, list, header, panel, report and exit code", async () => {
  const server = await matrixServer();
  try {
    for (const [index, scenario] of matrix.entries()) {
      const { left, right } = scenario;
      const result = await server.check(scenario, index);
      const success =
        done.has(left) && done.has(right) && (scenario.scan ?? "completed") === "completed";
      const label = JSON.stringify(scenario);
      expect(result.event, label).toEqual(result.detail.outcome);
      expect(result.card?.outcome, label).toEqual(result.detail.outcome);
      expect(result.portable.summary.outcome, label).toEqual(result.detail.outcome);
      expect(result.code === 0, label).toBe(success);
      expect(result.consoleStatus, label).toBe(
        success ? "completed" : result.detail.outcome?.headline,
      );
      await checkFinish(result, label);
      assertState(result, scenario);
      assertRendered(result, success, label);
    }
  } finally {
    delete window.__SCAN_REPORT__;
    await server.close();
  }
}, 60_000);

const cleanFile = { path: "a.ts", verdict: "clean", findingIds: [] } as const;
const omitted = { path: "link", verdict: "skipped", reason: "missing", findingIds: [] } as const;
const flaggedFile = { path: "hit.ts", verdict: "flagged", findingIds: ["hit"] } as const;
it.each([
  {
    files: [cleanFile, { ...cleanFile, path: "b.ts" }, omitted, { ...omitted, path: "gone" }],
    label: "2 of 4 files fully checked",
  },
  {
    files: [cleanFile, omitted, { ...omitted, path: "gone" }],
    label: "1 of 3 files fully checked",
  },
  { files: [], label: "No files checked" },
  { files: [cleanFile, flaggedFile], label: "1 of 2 files flagged" },
  {
    files: [
      cleanFile,
      { path: "bad", verdict: "error", code: "agw-auth", findingIds: [] } as const,
    ],
    label: "1 of 2 files fully checked",
  },
])("separates completed runs from report coverage: $label", ({ files, label }) => {
  window.__SCAN_REPORT__ = {
    schemaVersion: 1,
    files,
    findings: [],
    summary: {
      outcome: {
        kind: "completed",
        glyph: "✓",
        label: "Completed",
        headline: "✓ Completed — scan finished",
      },
    },
  };
  try {
    const header = renderToStaticMarkup(<App />).split("</header>")[0];
    expect(header).not.toContain("✓");
    expect(header).toContain("▲");
    expect(header).toContain(label);
    expect(header).toContain("Completed — scan finished");
  } finally {
    delete window.__SCAN_REPORT__;
  }
});

const slotCounters = (checked: number) => {
  const perStream = {
    agw: { checked: 0, skipped: 0, errors: 0 },
    acme: { checked, skipped: 0, errors: 0 },
  };
  const gates = { agw: { state: "skipped" as const, errors: 0, pendingFiles: 60 } };
  const outcome = resolveRunOutcome({
    status: "running",
    coverage: perStream,
    totalFiles: 60,
    gates,
  });
  return { perStream, gates, outcome };
};
it.each([16, 32, 48])("uses settled file counts for the slot at %i of 60", async (checked) => {
  const { perStream, gates, outcome } = slotCounters(checked);
  try {
    const live = {
      ...progress,
      phase: { name: "scan" as const },
      total: 60,
      files: 60,
      done: 0,
      perStream,
      gates,
      outcome,
    };
    const link = await slotWithProgress(live);
    const percent = `${String(Math.round((100 * checked) / 60))}%`;
    await waitFor(() => {
      expect(link.textContent).toContain(percent);
    });
    await checkPercent(live, percent);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    created.mockClear();
  }
});

it("does not report a zero denominator between chained jobs", () => {
  const state = resolveRunOutcome({ status: "running", totalFiles: 0, coverage: {} });
  expect(state.headline).not.toContain("0 of 0");
});

it("does not infer two successful tools from a legacy OSS mark", () => {
  const html = renderToStaticMarkup(
    <FileToolChips
      node={{ isFile: true, streams: { oss: "checked" } }}
      selectedStreams={["oss"]}
    />,
  );
  expect(html).toContain("GL ?");
  expect(html).toContain("FIO ?");
});

it.each(["completed", "running"] as const)(
  "shows pending gitleaks beside %s fio",
  async (right) => {
    const server = await matrixServer();
    try {
      const result = await server.check(
        { left: "skipped", right, parts: true, scan: undefined },
        0,
      );
      expect.soft(finishSkippedLabel(result.detail.gates ?? {})).toContain("gitleaks");
      if (result.file === undefined) throw new Error("missing file");
      const html = renderToStaticMarkup(
        <FileToolChips node={{ ...result.file, isFile: true }} selectedStreams={["oss"]} />,
      );
      expect.soft(html).toContain("GL …");
      expect.soft(html).toContain(right === "completed" ? "FIO ✓" : "FIO …");
      if (right === "completed") {
        ossSurfaces(result);
        expect.soft(result.file.verdict).toBe("skipped");
        expect.soft(result.portable.summary.coverage.oss).toMatchObject({ checked: 0, skipped: 1 });
        expect.soft(result.portable.files[0]?.verdict).toBe("skipped");
        rendered(result);
        const report = renderToStaticMarkup(<App />);
        expect(report).toMatch(/Incomplete Checks<\/dt><dd[^>]*>1</u);
      }
    } finally {
      delete window.__SCAN_REPORT__;
      await server.close();
    }
  },
);

const runningStreams = ["agw", "acme"];
const runningFields = {
  status: "running" as const,
  progress: { done: 0, total: 60 },
  streams: runningStreams,
  request: { streams: runningStreams },
};
const checkPercent = async (
  live: NonNullable<Row["detail"]["activeJob"]>,
  percent: string,
  listText = percent,
) => {
  const server = await matrixServer();
  try {
    const { detail } = await server.check(
      { left: "completed", right: "completed", parts: false, scan: undefined },
      0,
    );
    const scan = { ...detail, ...live, ...runningFields, activeJob: live };
    const list = renderToStaticMarkup(
      <ScanList scans={[scan]} hasMore={false} onLoadMore={noop} onOpen={noop} />,
    );
    expect.soft(list).toContain(listText);
    const panel = renderToStaticMarkup(
      <RunningPanel
        scan={scan}
        api={{} as DashboardApi}
        openStream={() => noop}
        stopRequest={{ stop: noop, sent: false, error: undefined, errorSource: undefined }}
      />,
    );
    expect(panel).toContain(percent);
  } finally {
    await server.close();
  }
};
const ossSurfaces = (result: Row) => {
  if (result.file === undefined) throw new Error("missing file");
  const panel = renderToStaticMarkup(
    <ToolsPanel
      mode="poll"
      perStream={result.detail.coverage}
      gates={result.detail.gates}
      selected={["oss"]}
      ossTools={["gitleaks"]}
      fileRows={[result.file]}
      now={1}
      sinceAt={0}
      totalFiles={1}
      status="completed"
    />,
  );
  expect.soft(panel).toContain("gitleaks — waiting");
  expect.soft(panel).toContain("fio names — ✓1");
  const table = renderToStaticMarkup(
    <FilesTable files={result.portable.files} onSelect={noop} selectedPath={null} />,
  );
  expect.soft(table).toContain("gitleaks: waiting");
  expect.soft(table).toContain("fio: checked");
};

const checkedFiles = Array.from({ length: 16 }, (_, i) => ({
  path: String(i),
  sha256: "abc",
  skipReason: undefined,
  errorCode: undefined,
  verdict: "clean" as const,
  streams: new Map([["acme", "checked" as const]]),
}));
it("uses sixteen checked rows while the retry lease is still live", () => {
  const { perStream } = reconcileProgress(
    {
      ...progress,
      phase: { name: "scan" },
      done: 0,
      total: 60,
      perStream: { acme: { checked: 0, skipped: 60, errors: 0 } },
    },
    checkedFiles,
  );
  const gates = {
    acme: { state: "retrying" as const, activeRetry: true, pendingFiles: 44, errors: 0 },
  };
  const panel = renderToStaticMarkup(
    <ToolsPanel
      mode="poll"
      perStream={perStream}
      gates={gates}
      selected={["acme"]}
      now={1}
      sinceAt={0}
      totalFiles={60}
      status="running"
    />,
  );
  expect(panel).toContain("✓16 ⊘0");
});

it.each(["resume", "add-stop", "routine-skip", "unknown"] as const)(
  "keeps %s evidence across SSE and exported files",
  async (action) => {
    const server = await matrixServer();
    try {
      const result = await server.check(action, 0);
      const { detail, event, portable, file } = result;
      expect(event).toEqual(detail.outcome);
      expect(portable.summary.outcome).toEqual(detail.outcome);
      const banner = rendered(result).at(-1);
      expect(banner).not.toContain("✓");
      if (action === "unknown") {
        expect(file?.tools).toEqual({ gitleaks: "unknown", fio: "unknown" });
        expect(portable.summary.coverage.oss.checked).toBe(0);
      } else if (action === "routine-skip") {
        expect(event?.kind).toBe("skipped");
        expect(portable.summary.exitReason).toBe("completed");
        expect(result.code).toBe(0);
      } else {
        const waiting = action === "resume" ? "gitleaks" : "pi";
        expect(detail.checkedByAll).toBe(0);
        expect(finishSkippedLabel(detail.gates ?? {})).toContain(waiting);
        expect(banner).toContain(waiting);
        expect((await result.finish()).status).toBe(202);
        expect(portable.summary.exitReason).toBe("aborted");
      }
    } finally {
      delete window.__SCAN_REPORT__;
      await server.close();
    }
  },
);

const totals = (rows: readonly { readonly verdict: string }[]) =>
  ["clean", "skipped", "error"].map((v) => rows.filter((row) => row.verdict === v).length);
it.each(partialMatrix)(
  "matches stored files and actions for $scan $tail $runStatus partial=$partial",
  async (scenario) => {
    const server = await matrixServer();
    try {
      const result = await server.check(scenario, 0);
      expect(result.detail.interrupted === true).toBe(scenario.scan === "interrupted");
      const expected = totals(result.stored);
      assertPanelCounts(result, scenario);
      expect.soft(totals(result.rows)).toEqual(expected);
      expect.soft(totals(result.portable.files)).toEqual(expected);
      expect.soft(result.detail.coverage.oss).toEqual(result.portable.summary.coverage.oss);
      if (scenario.tail === "error" && scenario.partial) expect.soft(expected).toEqual([3, 0, 1]);
      await checkFinish(result, JSON.stringify(scenario));
    } finally {
      await server.close();
    }
  },
);

const assertPanelCounts = (result: Row, scenario: (typeof partialMatrix)[number]) => {
  const { detail, rows } = result;
  const stream = scenario.tail === "addition" ? "pi" : "oss";
  const panel = renderToStaticMarkup(
    <ToolsPanel
      mode="poll"
      perStream={detail.coverage}
      gates={detail.gates}
      selected={[stream]}
      fileRows={rows}
      now={1}
      sinceAt={0}
      totalFiles={4}
      status={detail.status}
    />,
  );
  const checked = scenario.partial ? 3 : 0;
  const errors = scenario.tail === "error" ? 4 - checked : 0;
  assertFileTotals(result, panel, { checked, errors });
  expect.soft(detail.gates?.[stream]?.pendingFiles).toBe(4 - checked);
  if (stream === "oss" && scenario.partial) expect.soft(panel).toContain("gitleaks — ✓3");
};

it("shows recovered progress while a different stream awaits finish", async () => {
  const { perStream } = slotCounters(16);
  const gates = {
    agw: { state: "awaiting-finish" as const, errors: 0, pendingFiles: 60 },
    acme: { state: "retrying" as const, activeRetry: true, pendingFiles: 44, errors: 0 },
  };
  const outcome = resolveRunOutcome({
    status: "running",
    coverage: perStream,
    totalFiles: 60,
    gates,
  });
  await checkPercent(
    {
      ...progress,
      phase: { name: "scan" },
      total: 60,
      files: 60,
      done: 0,
      perStream,
      gates,
      outcome,
    },
    "27%",
    "44 files remaining",
  );
});

const assertFileTotals = (
  result: Row,
  panel: string,
  { checked, errors }: { readonly checked: number; readonly errors: number },
) => {
  expect.soft(totals(result.stored)).toEqual([checked, 4 - checked - errors, errors]);
  expect
    .soft(panel)
    .toContain(
      `Files · ${String(checked)} clean · ${String(4 - checked - errors)} skipped · ${String(errors)} ${errors === 1 ? "error" : "errors"} · 0 flagged`,
    );
  expect
    .soft(panel)
    .toContain(
      `✓${String(checked)} ⊘0 !${String(errors)} · settled ${String(checked + errors)} of 4`,
    );
};

it("counts the waiting file in the exported summary after a stopped retry", async () => {
  const server = await matrixServer();
  try {
    const result = await server.check(
      {
        scan: "completed",
        tail: "skipped",
        partial: true,
        runStatus: "stopped-manual",
      },
      0,
    );
    rendered(result);
    const report = renderToStaticMarkup(<App />);
    expect.soft(report).toMatch(/Incomplete Checks<\/dt><dd[^>]*>1</u);
    expect.soft(report).toContain("skipped 1");
    expect(result.portable.summary.coverage.oss).toEqual({ checked: 3, skipped: 1, errors: 0 });
  } finally {
    delete window.__SCAN_REPORT__;
    await server.close();
  }
});
