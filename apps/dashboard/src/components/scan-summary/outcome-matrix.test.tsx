import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import {
  matrix,
  matrixServer,
} from "../../../../cli/src/ui/gates/gate-control-test/outcome-matrix.fixture.js";
import { App } from "../../../../viewer/src/report/app.js";
import { asScanDetail, asScanListPage } from "../../api/contract/api-guards.js";
import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { RunningPanel } from "../running-panel/running-panel.js";
import { HistoryBadge } from "./history-badge.js";
import { ScanHeader } from "./scan-header.js";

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
  if (parts && left === "skipped" && right === "completed")
    expect(detail.outcome?.headline).toContain("gitleaks skipped");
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
      expect(result.card?.outcome, label).toEqual(result.detail.outcome);
      expect(result.portable.summary.outcome, label).toEqual(result.detail.outcome);
      expect(result.code === 0, label).toBe(success);
      expect(result.consoleStatus, label).toBe(
        success ? "completed" : result.detail.outcome?.headline,
      );
      assertState(result, scenario);
      expect(result.portable.summary.exitReason === "completed", label).toBe(success);
      rendered(result).forEach((html, index) => {
        const expected =
          index === 0 ? result.detail.outcome?.label : result.detail.outcome?.headline;
        expect(html, label).toContain(expected);
        expect(/✓(?: |<\/span>)Completed/u.test(html ?? ""), label).toBe(success);
      });
    }
  } finally {
    delete window.__SCAN_REPORT__;
    await server.close();
  }
}, 60_000);
