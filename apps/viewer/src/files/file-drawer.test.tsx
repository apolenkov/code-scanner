// Tests for the per-file details drawer.
import type { FileVerdict, Finding } from "@codescan/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ViewerFile } from "../model/model.js";
import { setScrollIntoView } from "../test-utils/stub-scroll.js";
import { FileDrawer } from "./file-drawer.js";

const finding: Finding = {
  id: "f1",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "medium",
  excerpt: "Iv…ov [11]",
  confidence: "medium",
  detectorVersion: "t@1",
};

const file: FileVerdict = {
  path: "src/a.ts",
  verdict: "flagged",
  findingIds: ["f1"],
};

const OUTCOMES = [
  {
    outcome: { verdict: "skipped", reason: "encoding" },
    label: "File encoding is not supported",
  },
  {
    outcome: { verdict: "skipped", reason: "size" },
    label: "File is too large",
  },
  {
    outcome: { verdict: "error", code: "file-read-failed" },
    label: "The scanner hit an internal error — the file could not be read. Rerun the scan.",
  },
  {
    outcome: { verdict: "error", code: "oss-fio-timeout" },
    label: "FIO hung on this file — fio hit the 30 s limit. Skip this file.",
  },
  {
    outcome: { verdict: "error", code: "oss-fio-worker" },
    label: "FIO failed on this file — the name-check worker failed. Retry the scan.",
  },
  {
    outcome: { verdict: "error", code: "oss-gitleaks-exit" },
    label: "Gitleaks failed — gitleaks exited with an error. Install gitleaks and see the log.",
  },
  {
    outcome: { verdict: "error", code: "oss-tmp-inside-tree" },
    label:
      "OSS is misconfigured — its temp dir sits inside the scanned tree. Move the temp dir outside the tree.",
  },
  {
    outcome: { verdict: "error", code: "token=synthetic-secret" },
    label: "Unknown failure reason",
  },
] as const;

const explainsOutcome = ({ outcome, label }: (typeof OUTCOMES)[number]): void => {
  const incomplete: ViewerFile = {
    path: file.path,
    findingIds: [],
    ...outcome,
  };
  render(<FileDrawer file={incomplete} findings={[]} excerptMode="masked" onClose={vi.fn()} />);
  expect(screen.getByText(label)).toBeDefined();
  expect(screen.queryByText("token=synthetic-secret")).toBeNull();
};

const longPathRow = (): void => {
  const path = `src/${"long-directory/".repeat(20)}file.ts`;
  render(
    <FileDrawer
      file={{ ...file, path, piStatus: "technical-skip" }}
      findings={[]}
      excerptMode="masked"
      onClose={vi.fn()}
    />,
  );

  const pathLabel = screen.getByText(path, { selector: "span" });
  expect.soft(pathLabel.parentElement?.classList.contains("flex-wrap")).toBe(true);
  ["min-w-0", "break-all", "max-sm:w-full"].forEach((token) => {
    expect.soft(pathLabel.classList.contains(token)).toBe(true);
  });
  expect(screen.getByText("flagged")).toBeDefined();
  expect(screen.getByText("Pi technical skip")).toBeDefined();
  expect(screen.getByRole("button", { name: "Close" }).classList.contains("shrink-0")).toBe(true);
};

const rendersPathAndFindings = (): void => {
  render(<FileDrawer file={file} findings={[finding]} excerptMode="masked" onClose={vi.fn()} />);
  expect(screen.getByText("src/a.ts", { selector: "span" })).toBeDefined();
  expect(screen.getByText("flagged")).toBeDefined();
  expect(screen.getByText("Iv…ov [11]")).toBeDefined();
};

const callsOnClose = (): void => {
  const onClose = vi.fn();
  render(<FileDrawer file={file} findings={[]} excerptMode="masked" onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(1);
};

const takesFocusAndRestores = (): void => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const scroll = vi.fn();
  setScrollIntoView(scroll);
  const onClose = vi.fn();
  const { unmount } = render(
    <FileDrawer file={file} findings={[]} excerptMode="masked" onClose={onClose} />,
  );
  const drawer = screen.getByRole("complementary");
  expect(document.activeElement).toBe(drawer);
  expect(scroll).toHaveBeenCalled();
  fireEvent.keyDown(drawer, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
  unmount();
  expect(document.activeElement).toBe(opener);
  opener.remove();
};

const keepsOriginalOpener = (): void => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  setScrollIntoView(vi.fn());
  const { rerender, unmount } = render(
    <FileDrawer file={file} findings={[]} excerptMode="masked" onClose={() => undefined} />,
  );
  const drawer = screen.getByRole("complementary");
  expect(document.activeElement).toBe(drawer);

  // A newly selected file re-runs the focus effect while the drawer still
  // holds focus; capturing that as the opener would lose the real trigger
  // and the focus restore on unmount would target a detached element.
  rerender(
    <FileDrawer
      file={{ ...file, path: "src/b.ts" }}
      findings={[]}
      excerptMode="masked"
      onClose={() => undefined}
    />,
  );
  unmount();
  expect(document.activeElement).toBe(opener);
  opener.remove();
};

afterEach(cleanup);

describe("FileDrawer", () => {
  it.each(OUTCOMES)("explains $outcome.verdict without Pi: $label", explainsOutcome);

  it("gives a long path its own mobile row with Pi status and close visible", longPathRow);

  it("renders the file path, verdict and the given findings", rendersPathAndFindings);

  it("calls onClose from the named close button", callsOnClose);

  it("takes focus, closes on Escape and returns focus to its opener", takesFocusAndRestores);

  it("keeps the original opener when the path changes while focus is inside", keepsOriginalOpener);
});

it.each(["agw-auth", "pi-timeout"])("explains safe failure %s", (code) => {
  const view = render(
    <FileDrawer
      file={{ ...file, verdict: "error", code }}
      findings={[]}
      excerptMode="masked"
      onClose={vi.fn()}
    />,
  );
  expect(view.container.textContent).not.toContain("Unknown failure reason");
});

it("shows a byte path in its real directory", () => {
  const path = ".git/[bytes:7372632f636166e92e7473]";
  const view = render(
    <FileDrawer file={{ ...file, path }} findings={[]} excerptMode="masked" onClose={vi.fn()} />,
  );
  expect(view.container.textContent).toContain("src/caf\\xE9.ts");
});
