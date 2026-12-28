import type { ViewerFinding } from "@codescan/viewer";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import type { ContextResponse } from "../../../api/types.js";
import { FileInspector } from "./file-inspector.js";

const testCase1 = (): void => {
  render(
    <FileInspector
      path="src/a.ts"
      row={{
        path: "src/a.ts",
        sha256: "a".repeat(64),
        verdict: "error",
        errorCode: "agw-auth",
        streams: { agw: "error", oss: "checked" },
      }}
      findings={[]}
      onCopied={noop}
      selectedStreams={["agw", "pi", "oss"]}
    />,
  );
  expect(screen.getByLabelText("Anonymization gateway: couldn't check")).toBeDefined();
  expect(screen.getByLabelText("Pi: waiting")).toBeDefined();
  expect(screen.getByText(/What it means:/)).toBeDefined();
  expect(screen.getByText(/may have been removed/)).toBeDefined();
};

const testCase2 = (): void => {
  render(
    <FileInspector
      path="apps/cli/src/ui-run.ts"
      row={{
        path: "apps/cli/src/ui-run.ts",
        sha256: "abc",
        verdict: "error",
        errorCode: "timeout",
        streams: { agw: "checked", pi: "error" },
      }}
      findings={[]}
      onCopied={noop}
    />,
  );
  expect(screen.getByText(/apps\/cli\/src\/ui-run\.ts/)).toBeDefined();
  expect(screen.getAllByText(/timeout/).length).toBeGreaterThan(0);
};

const testCase3 = (): void => {
  render(
    <FileInspector
      path="apps/cli"
      folder={{
        name: "cli",
        path: "apps/cli",
        findings: 4,
        errors: 0,
        isFile: false,
        children: [],
        bySeverity: { high: 3, medium: 1, low: 0 },
        skipped: 0,
        clean: 0,
        files: 1,
        worst: "high",
        checked: 1,
        streams: {},
      }}
      findings={[]}
      onCopied={noop}
      onExpandProblems={vi.fn()}
    />,
  );
  expect(screen.getByText(/· 1 file$/u)).toBeDefined();
  expect(screen.getByText(/Expand problems here/)).toBeDefined();
};

const testCase4 = (): void => {
  const { container } = render(
    <FileInspector
      path="src/a.ts"
      findings={[
        findingAt("f1", 10),
        findingAt("f2", 20),
        findingAt("f3", 30),
        findingAt("f4", 40),
      ]}
      onCopied={noop}
    />,
  );
  const cards = [...container.querySelectorAll<HTMLDetailsElement>("[data-finding-card]")];
  expect(cards).toHaveLength(4);
  expect(cards[0]?.open).toBe(true);
  expect(cards.slice(1).every((card) => !card.open)).toBe(true);
};

const testCase5 = (): void => {
  const { container } = render(
    <FileInspector
      path="src/a.ts"
      findings={[findingAt("f1", 10), findingAt("f2", 20)]}
      onCopied={noop}
    />,
  );
  const cards = [...container.querySelectorAll<HTMLDetailsElement>("[data-finding-card]")];
  expect(cards.every((card) => card.open)).toBe(true);
};

const testCase6 = (): void => {
  const { container } = render(
    <FileInspector
      path="src/a.ts"
      findings={[findingAt("f1", 10), findingAt("f2", 20)]}
      onCopied={noop}
    />,
  );
  const [first, second] = summaries(container);
  first?.focus();
  fireEvent.keyDown(first ?? document.body, { key: "j" });
  expect(document.activeElement).toBe(second);
  expect(first?.tabIndex).toBe(-1);
  expect(second?.tabIndex).toBe(0);
  fireEvent.keyDown(second ?? document.body, { key: "k" });
  expect(document.activeElement).toBe(first);
};

const testCase7 = (): void => {
  const { api, context } = apiWithLines();
  const { container } = render(
    <FileInspector
      path="src/a.ts"
      findings={[
        findingAt("f1", 10),
        findingAt("f2", 20),
        findingAt("f3", 30),
        findingAt("f4", 40),
      ]}
      onCopied={noop}
      api={api}
      scanId="s1"
      contextAvailable
      headSha="a1b2c3d"
    />,
  );
  const cards = [...container.querySelectorAll<HTMLDetailsElement>("[data-finding-card]")];
  expect(cards[1]?.open).toBe(false);
  const [, second] = summaries(container);
  second?.focus();
  fireEvent.keyDown(second ?? document.body, { key: "c" });
  expect(context).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("line text 20");
};

const renderTwoHighFindings = (api: ReturnType<typeof apiWithLines>["api"]) =>
  render(
    <FileInspector
      path="src/a.ts"
      findings={[
        { ...findingAt("f1", 10), severity: "high" },
        { ...findingAt("f2", 20), severity: "high" },
      ]}
      onCopied={noop}
      api={api}
      scanId="s1"
      contextAvailable
      headSha="a1b2c3d"
    />,
  );

const testCase8 = async (): Promise<void> => {
  const { api, context } = apiWithLines();
  const { container } = renderTwoHighFindings(api);
  const [first] = summaries(container);
  first?.focus();
  fireEvent.keyDown(first ?? document.body, { key: "c", ctrlKey: true });
  expect(context).not.toHaveBeenCalled();
  fireEvent.keyDown(first ?? document.body, { key: "c" });
  await waitFor(() => {
    expect(screen.getByText(/may contain a live secret/)).toBeDefined();
  });
  expect(context).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Show line" }));
  await waitFor(() => {
    expect(context).toHaveBeenCalledTimes(1);
  });
  expect(context).toHaveBeenCalledWith("s1", "src/a.ts", { line: 10 });
  await waitFor(() => {
    expect(screen.getByText("line text 10")).toBeDefined();
    expect(screen.getByText("Context loaded, 1 line")).toBeDefined();
  });
};

const testCase9 = async (): Promise<void> => {
  const { api, context } = apiWithLines();
  render(
    <FileInspector
      path="src/a.ts"
      findings={[{ ...findingAt("f1", 10), severity: "low" }]}
      onCopied={noop}
      api={api}
      scanId="s1"
      contextAvailable
      headSha="a1b2c3d"
    />,
  );
  await waitFor(() => {
    expect(screen.getByText("line text 10")).toBeDefined();
  });
  expect(context).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole("button", { name: "Hide context" }), {
    key: "Escape",
  });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Show in context" })).toBeDefined();
  });
  expect(screen.queryByText("line text 10")).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByText("line text 10")).toBeNull();
  expect(context).toHaveBeenCalledTimes(1);
};

const testCase10 = async (): Promise<void> => {
  const { api } = apiWithLines();
  const { container } = render(
    <FileInspector
      path="src/a.ts"
      findings={[{ ...findingAt("f1", 10), severity: "high" }]}
      onCopied={noop}
      api={api}
      scanId="s1"
      contextAvailable
      headSha="a1b2c3d"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  const confirm = screen.getByRole("button", { name: "Show line" });
  confirm.focus();
  fireEvent.click(confirm);
  await waitFor(() => {
    expect(screen.getByText("line text 10")).toBeDefined();
  });
  const hide = screen.getByRole("button", { name: "Hide context" });
  expect(document.activeElement).toBe(hide);
  fireEvent.keyDown(hide, { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByText("line text 10")).toBeNull();
  });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show in context" }));
  expect(container.querySelector("[data-finding-card]")).toBeDefined();
};

const noop = vi.fn();

const findingAt = (id: string, line: number): ViewerFinding => ({
  id,
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["pi"],
  severity: "medium",
  span: { startLine: line, endLine: line },
  excerpt: "ab…yz [5]",
  confidence: "low",
  detectorVersion: "pi@1",
});

const apiWithLines = () => {
  const context = vi.fn(
    (
      _scan: string,
      _path: string,
      options: { readonly line: number },
    ): Promise<ContextResponse> => {
      const line = options.line;
      return Promise.resolve({
        hit: { start: line, end: line },
        hitLine: line,
        fileSha: "a".repeat(64),
        lines: [{ n: line, text: `line text ${String(line)}`, truncated: false }],
      });
    },
  );
  return { api: { context } as unknown as DashboardApi, context };
};

const summaries = (container: HTMLElement): readonly HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>("summary[data-finding-summary]"),
];

describe("FileInspector", () => {
  it("shows per-tool chips and what an error means", testCase1);

  it("shows stream states and the error code for a file", testCase2);

  it("summarizes a folder with severity counts", testCase3);
});

describe("FileInspector findings keys", () => {
  it("opens the first card and collapses the rest past three findings", testCase4);

  it("opens every card when there are three or fewer findings", testCase5);

  it("moves focus between summaries with j and k", testCase6);

  it("ignores c on a closed card without fetching context", testCase7);

  it("loads the focused card context with c and ignores modified keys", testCase8);

  it("keeps auto-loaded context hidden after Escape", testCase9);

  it("closes loaded context with Escape and keeps focus on the button", testCase10);
});

describe("File inspection without findings", () => {
  it.each(["error", "skipped", "clean"] as const)("explains a %s row", (verdict) => {
    const path = "src/empty.ts";
    const checked = verdict === "clean";
    const status = checked ? "checked" : verdict;
    render(
      <FileInspector
        path={path}
        row={{ path, sha256: "abc", verdict, streams: { oss: status } }}
        findings={[]}
        onCopied={noop}
      />,
    );
    expect(screen.queryByText(/The streams checked it/) !== null).toBe(checked);
    if (!checked) expect(screen.getByText(/not fully checked/i)).toBeDefined();
  });
});

describe("Missing check evidence", () => {
  it("does not infer a check from a missing catalog row", () => {
    render(<FileInspector path="unknown.ts" findings={[]} onCopied={noop} />);
    expect(screen.queryByText(/The streams checked it/)).toBeNull();
    expect(screen.getByText(/check status unavailable/i)).toBeDefined();
  });

  it("does not claim every selected stream checked a partial file", () => {
    const path = "src/partial.ts";
    render(
      <FileInspector
        path={path}
        row={{ path, sha256: "abc", verdict: "clean", streams: { oss: "checked" } }}
        findings={[]}
        selectedStreams={["oss", "agw"]}
        onCopied={noop}
      />,
    );
    expect(screen.queryByText(/The streams checked it/)).toBeNull();
  });
});
