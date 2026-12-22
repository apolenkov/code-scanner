import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../../api/api-context/dashboard-api.js";
import { buildFileTree } from "../../../model/file-adapter/file-tree.js";
import { InspectorPane } from "./inspector-pane.js";

const testCase1 = (): void => {
  render(
    <InspectorPane
      root={root}
      selected="apps/cli/src/ui-run.ts"
      rows={[row]}
      findings={[...findings]}
      onClose={noop}
      onCopied={noop}
    />,
  );
  expect(screen.getByText(/Person name/)).toBeDefined();
  expect(screen.getByText(/12 characters/)).toBeDefined();
};

const testCase2 = (): void => {
  render(
    <InspectorPane
      root={root}
      selected={null}
      rows={[row]}
      findings={[...findings]}
      onClose={noop}
      onCopied={noop}
    />,
  );
  expect(screen.getByText(/Select a file/)).toBeDefined();
};

const stubNarrowViewport = (): void => {
  const matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("matchMedia", matchMedia);
};

const testCase3 = (): void => {
  stubNarrowViewport();
  try {
    const onClose = vi.fn();
    render(
      <InspectorPane
        root={root}
        selected="apps/cli/src/ui-run.ts"
        rows={[row]}
        findings={[...findings]}
        onClose={onClose}
        onCopied={noop}
      />,
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    // The dialog backdrop is translucent: the panel must be opaque and the
    // back button must not shrink below its label.
    const panel = screen.getByTestId("inspector-panel");
    expect(panel.className).toContain("bg-bg");
    expect(panel.className).toContain("w-full");
    const back = screen.getByRole("button", { name: "← Files" });
    expect(back.className).toContain("whitespace-nowrap");
    expect(back.className).toContain("shrink-0");
    back.click();
    expect(onClose).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
};

const contextPaneProps = (api: DashboardApi) => {
  const rows = [
    { ...row, path: "src/a.ts" },
    { ...row, path: "src/b.ts" },
  ];
  const both = [{ ...findings[0], paths: ["src/a.ts", "src/b.ts"] }];
  return {
    root,
    rows,
    findings: [...both],
    onClose: noop,
    onCopied: noop,
    api,
    scanId: "s1",
    contextAvailable: true,
    headSha: "a1b2c3d",
  } as const;
};

const testCase4 = async (): Promise<void> => {
  const context = vi.fn(() =>
    Promise.resolve({
      hit: { start: 12, end: 12 },
      hitLine: 12,
      fileSha: "a".repeat(64),
      lines: [{ n: 12, text: "secret line twelve", truncated: false }],
    }),
  );
  const api = { context } as unknown as DashboardApi;
  const props = contextPaneProps(api);
  const { rerender } = render(<InspectorPane {...props} selected="src/a.ts" />);
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  fireEvent.click(screen.getByRole("button", { name: "Show line" }));
  await waitFor(() => {
    expect(screen.getByText("secret line twelve")).toBeDefined();
  });
  expect(context).toHaveBeenCalledWith("s1", "src/a.ts", { line: 12 });

  rerender(<InspectorPane {...props} selected="src/b.ts" />);
  expect(screen.queryByText("secret line twelve")).toBeNull();
  expect(screen.getByRole("button", { name: "Show in context" })).toBeDefined();
  expect(context).toHaveBeenCalledTimes(1);
  // High severity asks again under the new file.
  fireEvent.click(screen.getByRole("button", { name: "Show in context" }));
  expect(screen.getByText(/may contain a live secret/)).toBeDefined();
  expect(context).toHaveBeenCalledTimes(1);
};

const noop = vi.fn();

const root = buildFileTree([]);

const row = {
  path: "apps/cli/src/ui-run.ts",
  sha256: "abc",
  verdict: "flagged",
  streams: { agw: "checked", pi: "checked" },
} as const;

const findings = [
  {
    id: "f1",
    paths: ["apps/cli/src/ui-run.ts"],
    kind: "person-name",
    detectors: ["pi"],
    severity: "high",
    span: { startLine: 12, endLine: 12 },
    excerpt: "Во…рь [12]",
    confidence: "high",
    detectorVersion: "1.4",
  },
] as const;

describe("InspectorPane", () => {
  it("renders the finding inspector for the selected file", testCase1);

  it("asks for a selection when nothing is selected", testCase2);

  it("opens a dialog with a back button on narrow screens", testCase3);

  it("drops file context when the selection moves to another path", testCase4);
});
