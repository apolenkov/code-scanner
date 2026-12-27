// Root component of the portable report viewer.
import { resolveRunOutcome } from "@codescan/core";
import { useMemo, useState } from "react";

import { FilesPane } from "../files/files-pane.js";
import { findingCountLabel } from "../findings/finding/finding-labels.js";
import { FindingsPane } from "../findings/panes.js";
import type { ViewerFile } from "../model/model.js";
import { checkedVerdict, loadReport } from "../model/model.js";
import { readHash, useHashState } from "./hash-state.js";

type Tab = "findings" | "files";

const TABS: readonly { value: Tab; label: string }[] = [
  { value: "findings", label: "Findings" },
  { value: "files", label: "Files" },
];

const repoNameOf = (target: string | undefined): string => {
  const name = target
    ?.split(/[\\/]/)
    .filter((part) => part !== "")
    .pop();
  return name === undefined || name === "" ? "Scan Report" : name;
};

const formatGeneratedAt = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(navigator.languages as string[], {
        dateStyle: "medium",
        timeStyle: "short",
      });
};

const NEXT_STEP =
  "Next: open each flagged file at the reported line to verify it, then fix and re-run the scan.";

const flaggedHeadline = (files: readonly ViewerFile[], flagged: number): string => {
  if (flagged === 0) return "No files flagged";
  const noun = files.length === 1 ? "file" : "files";
  return `${String(flagged)} of ${String(files.length)} ${noun} flagged`;
};

interface SummaryLineProps {
  readonly report: ReturnType<typeof loadReport>;
}

// File coverage is independent of the run headline.
const coverageNotice = ({ files, summary, piCoverage }: SummaryLineProps["report"]) => {
  const checked = files.filter(checkedVerdict).length;
  if (checked === 0)
    return files.some((file) => file.verdict === "skipped")
      ? "No files fully checked"
      : "No files checked";
  if (checked < files.length)
    return `${String(checked)} of ${String(files.length)} files fully checked`;
  const gap = files.some((file) => file.piStatus === "technical-skip" || file.piStatus === "error");
  const errors = (piCoverage?.errors ?? 0) + (piCoverage?.technicalSkipped ?? 0) + Number(gap);
  const coverage = summary?.coverage ?? {};
  const verdict = resolveRunOutcome({
    status: "completed",
    totalFiles: files.length,
    coverage: { ...coverage, files: { checked, errors, skipped: 0 } },
  });
  return verdict.kind === "completed" ? "" : "Incomplete coverage";
};

const ReportStatus = ({ report, flagged }: SummaryLineProps & { readonly flagged: number }) => {
  const { summary, findings } = report;
  const outcome = summary?.outcome;
  const words = outcome?.headline.replace(/^\S+ /u, "");
  const notice =
    flagged > 0 && outcome?.waiting === true ? "Incomplete coverage" : coverageNotice(report);
  const clean =
    (outcome === undefined || outcome.kind === "completed") &&
    notice === "" &&
    flagged === 0 &&
    findings.length === 0;
  return (
    <>
      <span className={clean ? "text-ok" : "text-sev-high"}>{clean ? "✓" : "▲"}</span>{" "}
      {words !== undefined && <span>{words} · </span>}
      {notice !== "" && `${notice} · `}
    </>
  );
};

// Keep the existing single service row. On a narrow screen the revision and
// dirty marker stay visible, while the complete timestamp is still accessible.
const BuildServiceLine = (): React.JSX.Element => {
  const label =
    typeof import.meta.env.VITE_BUILD_LABEL === "string"
      ? import.meta.env.VITE_BUILD_LABEL
      : "Build unknown";
  const short = label.split(" · ")[0] ?? label;
  const compact = label.endsWith(" dirty") ? `${short} dirty` : short;
  return (
    <p className="truncate font-mono text-xs text-zinc-400" title={label}>
      <span className="max-lg:sr-only">code-scanner report</span>
      <span className="max-lg:sr-only" aria-hidden="true">
        {" "}
        ·{" "}
      </span>
      <span className="max-lg:sr-only">{label}</span>
      <span className="lg:hidden" aria-hidden="true">
        {compact}
      </span>
    </p>
  );
};

const SummaryLine = ({ report }: SummaryLineProps): React.JSX.Element => {
  const { files, findings, summary } = report;
  const flagged = files.filter((f) => f.verdict === "flagged").length;
  const headline = flaggedHeadline(files, flagged);
  return (
    <header className="border-b border-zinc-800 px-4 py-3 wrap-anywhere">
      <BuildServiceLine />
      <h1 className="text-xl font-semibold text-zinc-100">{repoNameOf(summary?.target)}</h1>
      <p className="mt-1 text-base text-zinc-100">
        <ReportStatus report={report} flagged={flagged} />
        {headline} · {findingCountLabel(findings.length)}
      </p>
      <p className="mt-1 font-mono text-xs text-zinc-400">
        {summary?.target !== undefined && <span className="break-all">{summary.target}</span>}
        {summary?.generatedAt !== undefined && (
          <>
            {summary.target !== undefined && " · "}
            <time dateTime={summary.generatedAt}>{formatGeneratedAt(summary.generatedAt)}</time>
          </>
        )}
      </p>
      {flagged > 0 && <p className="mt-1 text-xs text-zinc-400">{NEXT_STEP}</p>}
    </header>
  );
};

const isTab = (value: string | undefined): value is Tab =>
  value === "findings" || value === "files";

const initialTab = (): Tab => {
  const { tab } = readHash();
  return isTab(tab) ? tab : "findings";
};

/** APG tabs, manual activation: arrows/Home/End only move focus; Enter or
 * Space (native button click) selects. */
const moveTabFocus = (event: React.KeyboardEvent, index: number): void => {
  const last = TABS.length - 1;
  const targets: Readonly<Record<string, number>> = {
    ArrowRight: (index + 1) % TABS.length,
    ArrowLeft: (index + last) % TABS.length,
    Home: 0,
    End: last,
  };
  const item = TABS[targets[event.key] ?? -1];
  if (item === undefined) return;
  event.preventDefault();
  document.getElementById(`tab-${item.value}`)?.focus();
};

const SELECTED_TAB =
  "bg-zinc-800 font-semibold text-zinc-100 underline decoration-2 underline-offset-4";
const OTHER_TAB = "text-zinc-400 hover:bg-zinc-900";

const TabBar = ({ tab, onTab }: { readonly tab: Tab; readonly onTab: (tab: Tab) => void }) => (
  <div
    role="tablist"
    aria-label="Report sections"
    className="flex flex-wrap gap-2 border-b border-zinc-800 px-4 py-2"
  >
    {TABS.map((item, index) => (
      <button
        key={item.value}
        id={`tab-${item.value}`}
        type="button"
        role="tab"
        aria-selected={tab === item.value}
        aria-controls="tabpanel"
        tabIndex={tab === item.value ? 0 : -1}
        onClick={() => {
          onTab(item.value);
        }}
        onKeyDown={(event) => {
          moveTabFocus(event, index);
        }}
        className={`min-h-8 rounded px-3 py-1 text-sm ${tab === item.value ? SELECTED_TAB : OTHER_TAB}`}
      >
        {item.label}
      </button>
    ))}
  </div>
);

const skipToResults = (event: React.MouseEvent<HTMLAnchorElement>): void => {
  event.preventDefault();
  const main = document.getElementById("main");
  main?.focus();
  if (main !== null && "scrollIntoView" in main) {
    main.scrollIntoView({ block: "start" });
  }
};

export const App = (): React.JSX.Element => {
  const report = useMemo(() => loadReport(), []);
  const [tab, setTab] = useState<Tab>(initialTab);
  useHashState({ tab: tab === "findings" ? "" : tab });
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-200">
      <a href="#main" onClick={skipToResults} className="skip-link">
        Skip to Results
      </a>
      <SummaryLine report={report} />
      <main id="main" tabIndex={-1}>
        <TabBar tab={tab} onTab={setTab} />
        <div id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === "findings" ? <FindingsPane report={report} /> : <FilesPane report={report} />}
        </div>
      </main>
    </div>
  );
};
